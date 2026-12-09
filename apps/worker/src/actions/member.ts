import { z } from 'zod';
import type { APIGuildMember } from 'discord-api-types/v10';
import { defineAction } from './registry';
import { container, separator, text, truncate } from '../discord/components';
import type { ActionContext, Reply } from './types';
import type { MemberView } from '../agent/types';
import { describeRoleDrift, diffGradeRoles } from '../agent/role-sync';

const snowflake = z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID を渡す');

/** 個人情報の項目名。台帳には英語キーで入っているので、表示だけ日本語にする。 */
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
/** 入部申請の承認後に走る action id。apply 側（join.ts）も同じ id で承認待ちを積む。 */
export const REGISTER_EXECUTE_ACTION_ID = 'member.register.execute';

/** 空欄は「未入力」として扱う。モーダルの任意項目は空文字で返る。 */
function blankToUndefined(value: unknown): unknown {
	return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

const optionalText = (max: number) => z.preprocess(blankToUndefined, z.string().trim().min(1).max(max).optional());
const optionalYear = z.preprocess(blankToUndefined, z.coerce.number().int().min(2000).max(2100).optional());
const optionalGrade = z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(10).optional());

const registrationFields = {
	display_name: z.string().trim().min(1).max(100),
	// コマンド / モーダルの項目名（Discord は小文字のみ許可）に合わせる
	enrolled_year: optionalYear,
	grade: optionalGrade,
	full_name: optionalText(100),
	student_id: optionalText(50),
	// 入部フォームで集める残りの個人情報（ふりがな・性別・学科・連絡先など）。
	profile: z.record(z.string().min(1).max(50), z.string().max(500)).optional(),
};

const registerExecuteInput = z.object({ user: snowflake, ...registrationFields, activate: z.boolean().optional() });

type Registration = {
	user: string;
	display_name: string;
	enrolled_year?: number;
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

	const member = await ctx.ledger.upsertMember({
		discordId: input.user,
		displayName: input.display_name,
		enrolledYear: input.enrolled_year ?? null,
		gradeOverride: input.grade ?? undefined,
		status: input.activate ? 'active' : undefined,
		consentAt: Object.keys(profile).length > 0 ? Date.now() : null,
		source: 'command',
		profile,
	});

	const lines = ['登録した。', describeMember(member)];
	// ロール付与は失敗しても登録自体は成立させる（キューに積めなければ後で /member sync_roles）。
	if (member.status === 'active') {
		try {
			const sync = await ctx.ledger.syncMemberRoles(member.discordId);
			lines.push(sync.queued > 0 ? `学年ロール: ${sync.queued} 件をキューに積んだ。` : '学年ロール: 台帳と一致している。');
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			console.error('role sync failed after register', { discordId: member.discordId, message });
			lines.push('学年ロール: 同期に失敗した（`/member sync_roles` でやり直せる）。');
		}
	}
	if (Object.keys(profile).length > 0) lines.push(`個人情報: ${Object.keys(profile).join(', ')}`);
	// 学年が決まらないと /member roles が判定できないので、その場で知らせる。
	if (member.grade === null) {
		lines.push('※ 学年が決まらない（enrolled_year も grade も未指定）。`/member roles` はずれを判定できない。');
	}
	return memberReply(lines.join('\n'));
}

function describeMember(member: MemberView): string {
	const grade = member.grade === null ? '学年不明' : `${member.grade}年${member.gradeSource === 'override' ? '（上書き）' : ''}`;
	const enrolled = member.enrolledYear === null ? '' : ` / ${member.enrolledYear}年度入学`;
	return `- <@${member.discordId}> ${grade} / ${member.status}${enrolled}`;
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
		const detail = await ctx.ledger.getMemberDetail(ctx.actor.id);
		if (!detail) {
			return memberReply('まだ台帳に登録されていない。入部申請を送るか、管理者に確認してくれ。');
		}
		// 個人情報は本人にだけ返す（この応答は ephemeral）
		const profile = Object.entries(detail.profile)
			.map(([key, value]) => `- ${PROFILE_LABELS[key] ?? key}: ${value ?? '(未設定)'}`)
			.join('\n');
		const body = [
			`**${detail.member.displayName}**`,
			describeMember(detail.member),
			profile ? `\n登録済みの項目:\n${profile}` : '\n個人情報は未登録。',
		].join('\n');
		return memberReply(body);
	},
});

export const memberList = defineAction({
	id: 'member.list',
	description: '部員一覧を表示する',
	permission: 'admin',
	input: z.object({
		grade: z.coerce.number().int().min(1).max(10).optional(),
		status: z.enum(['pending', 'active', 'left']).optional(),
	}),
	async run(ctx, input) {
		const members = await ctx.ledger.listMembers({ grade: input.grade, status: input.status });
		if (members.length === 0) return memberReply('該当する部員がいない。');

		// 個人情報は出さない。名前は Discord の表示名だけ。
		const body = members.map(describeMember).join('\n');
		const header = `**部員 ${members.length} 件**（grade=${input.grade ?? 'all'}, status=${input.status ?? 'all'}）`;
		return memberReply([header, body].join('\n'));
	},
});

/** 入部申請の承認後に走る登録 action（モーダルを経由しない）。 */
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
	description: '台帳の学年と実際のロールのずれを確認する',
	permission: 'admin',
	input: z.object({ user: snowflake.optional() }),
	async run(ctx, input) {
		const userId = input.user ?? ctx.actor.id;
		const detail = await ctx.ledger.getMemberDetail(userId);
		if (!detail) return memberReply(`<@${userId}> は台帳にいない。`);

		const settings = await ctx.ledger.getSettings();
		const discordMember = (await ctx.rest.getMember(ctx.guildId, userId)) as APIGuildMember;
		const drift = diffGradeRoles({ grade: detail.member.grade, settings, actualRoleIds: discordMember.roles });

		const facts = { enrolledYear: detail.member.enrolledYear, gradeOverride: detail.member.gradeOverride };
		return memberReply(describeRoleDrift({ userId, drift, facts }).join('\n'));
	},
});
