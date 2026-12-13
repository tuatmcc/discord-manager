import { REGISTER_EXECUTE_ACTION_ID } from '../domain/apply';
import { z } from 'zod';
import type { APIGuildMember } from 'discord-api-types/v10';
import { defineAction } from './registry';
import { logError } from '../discord/errors';
import { container, separator, text, truncate, MAX_TEXT_LENGTH } from '../discord/components';
import type { ActionContext, Reply } from './types';
import type { Member } from '../domain/types';
import { describeRoleDrift, diffGradeRoles } from '../domain/role-sync';
import { storedGradeLabel } from '../domain/grade';
import { assignableGradeInput } from './grade-input';

const snowflake = z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID の形式が正しくありません');

const PROFILE_LABELS: Record<string, string> = {
	full_name: '本名',
	furigana: 'ふりがな',
	gender: '性別',
	department: '学科',
	student_id: '学籍番号',
	email: 'メール',
	emergency_phone: '緊急連絡先',
	insurance: '保険',
	note: 'その他',
};

/** 空欄は「未入力」として扱う。モーダルの任意項目は空文字で返る。 */
function blankToUndefined(value: unknown): unknown {
	return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

const optionalText = (max: number) => z.preprocess(blankToUndefined, z.string().trim().min(1).max(max).optional());
const optionalGrade = z.preprocess(blankToUndefined, assignableGradeInput.optional());

const registrationFields = {
	username: z.string().optional(),
	display_name: z.string().trim().min(1).max(100),
	// コマンド / モーダルの項目名（Discord は小文字のみ許可）に合わせる
	grade: optionalGrade,
	full_name: optionalText(100),
	student_id: optionalText(50),
	profile: z.record(z.string().min(1).max(50), z.string().max(500)).optional(),
};

const registerExecuteInput = z.object({ user: snowflake, ...registrationFields, activate: z.boolean().optional() });

type Registration = {
	user: string;
	username?: string;
	display_name: string;
	grade?: number;
	full_name?: string;
	student_id?: string;
	profile?: Record<string, string>;
	activate?: boolean;
};
async function registerMember(ctx: ActionContext, input: Registration): Promise<Reply> {
	const profile: Record<string, string> = {};
	for (const [key, value] of Object.entries(input.profile ?? {})) {
		if (value.trim() !== '') profile[key] = value;
	}
	if (input.full_name !== undefined) profile.full_name = input.full_name;
	if (input.student_id !== undefined) profile.student_id = input.student_id;

	const member = await ctx.guildStore.upsertMember({
		discordId: input.user,
		username: input.username,
		displayName: input.display_name,
		grade: input.grade ?? undefined,
		status: input.activate ? 'active' : undefined,
		consentAt: Object.keys(profile).length > 0 ? Date.now() : null,
		source: 'command',
		profile,
	});

	const lines = ['登録しました。', describeMember(member)];
	if (member.status === 'active') {
		try {
			const sync = await ctx.guildStore.syncMemberRoles(member.discordId);
			lines.push(sync.queued > 0 ? `学年ロール: ${sync.queued} 件をキューに追加しました。` : '学年ロール: 登録情報と一致しています。');
		} catch (error) {
			logError('role sync failed after register', error, { discordId: member.discordId });
			lines.push('学年ロール: 同期に失敗しました（ダッシュボードの「全員を再同期」でやり直せます）。');
		}
	}
	if (Object.keys(profile).length > 0) lines.push(`個人情報: ${Object.keys(profile).join(', ')}`);
	if (member.grade === null) {
		lines.push('※ 学年が未設定です。`/member roles check` ではずれを判定できないため、ダッシュボードの部員詳細で設定してください。');
	}
	return memberReply(lines.join('\n'));
}

function describeMember(member: Member): string {
	const grade = member.grade === null ? '学年不明' : storedGradeLabel(member.grade);
	return `- <@${member.discordId}> ${grade} / ${member.status}`;
}

function memberReply(body: string): Reply {
	return { kind: 'reply', components: [container([text(truncate(body))]), separator()] };
}

export const memberWhoami = defineAction({
	id: 'member.whoami',
	description: '自分の登録情報を表示する',
	permission: 'member',
	input: z.object({}),
	async run(ctx) {
		const detail = await ctx.guildStore.getMemberDetail(ctx.actor.id);
		if (!detail) {
			return memberReply('まだ登録されていません。入部申請を送るか、管理者に確認してください。');
		}
		const profile = Object.entries(detail.profile)
			.map(([key, value]) => `- ${PROFILE_LABELS[key] ?? key}: ${value ?? '(未設定)'}`)
			.join('\n');
		const body = [
			`**${detail.member.displayName}**`,
			describeMember(detail.member),
			profile ? `\n登録済みの項目:\n${profile}` : '\n個人情報は未登録です。',
		].join('\n');
		return memberReply(body);
	},
});

export const memberList = defineAction({
	id: 'member.list',
	llm: true,
	description: '部員一覧を表示する（表示上限を超えたら grade / status で絞り込む）',
	permission: 'admin',
	input: z.object({
		grade: z.coerce.number().int().min(1).max(10).optional(),
		status: z.enum(['pending', 'active', 'left']).optional(),
	}),
	async run(ctx, input) {
		const members = await ctx.guildStore.listMembers({ grade: input.grade, status: input.status });
		if (members.length === 0) return memberReply('該当する部員はいません。');

		const body = members.map(describeMember).join('\n');
		const header = `**部員 ${members.length} 人**（grade=${input.grade ?? 'all'}, status=${input.status ?? 'all'}）`;
		const fullText = [header, body].join('\n');
		if (fullText.length <= MAX_TEXT_LENGTH) return memberReply(fullText);

		const notice = '（表示上限により一部を省略しました。grade / status で絞り込んでください。）';
		return memberReply([truncate(fullText, MAX_TEXT_LENGTH - notice.length - 1), notice].join('\n'));
	},
});

export const memberRegisterExecute = defineAction({
	id: REGISTER_EXECUTE_ACTION_ID,
	description: '承認済みの入部申請から部員を登録する',
	permission: 'admin',
	input: registerExecuteInput,
	async run(ctx, input) {
		return registerMember(ctx, input);
	},
});

export const memberRoles = defineAction({
	id: 'member.roles.check',
	llm: true,
	description: '登録情報の学年と実際のロールのずれを確認する',
	permission: 'admin',
	input: z.object({ user: snowflake.optional() }),
	async run(ctx, input) {
		const userId = input.user ?? ctx.actor.id;
		const detail = await ctx.guildStore.getMemberDetail(userId);
		if (!detail) return memberReply(`<@${userId}> は登録されていません。`);

		const settings = await ctx.guildStore.getSettings();
		const discordMember = (await ctx.rest.getMember(ctx.guildId, userId)) as APIGuildMember;
		let existingRoleIds: ReadonlySet<string> | undefined;
		try {
			existingRoleIds = new Set((await ctx.rest.getGuildRoles(ctx.guildId)).map((role) => role.id));
		} catch (error) {
			// ロール一覧が引けなくても、ずれの内訳だけは出せる。
			logError('role check: failed to fetch guild roles', error, { guildId: ctx.guildId });
		}
		const drift = diffGradeRoles({
			grade: detail.member.grade,
			settings,
			observation: { actualRoleIds: discordMember.roles, existingRoleIds },
		});

		const facts = { grade: detail.member.grade };
		return memberReply(describeRoleDrift({ userId, drift, facts }).join('\n'));
	},
});
