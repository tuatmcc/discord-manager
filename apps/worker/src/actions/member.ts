import { REGISTER_EXECUTE_ACTION_ID } from '../domain/apply';
import { z } from 'zod';
import type { APIGuildMember } from 'discord-api-types/v10';
import { defineAction } from './registry';
import { ACTION_IDS } from './ids';
import { logError } from '../discord/errors';
import { container, separator, text, truncate, MAX_TEXT_LENGTH } from '../discord/components';
import type { ActionContext, Reply } from './types';
import type { Member, MemberDetail } from '../domain/types';
import type { MemberRoleApplyResult } from '../store/contract';
import { describeRoleDrift, diffGradeRoles, gradeForRoleSync } from '../domain/role-sync';
import { gradeLabel } from '../domain/grade';
import { memberDetailsToCsv, memberExportFilename } from '../domain/member-export';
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

const optionalGrade = z.preprocess(blankToUndefined, assignableGradeInput.optional());

const registrationFields = {
	username: z.string().optional().describe('Discord ユーザー名（省略可）'),
	display_name: z.string().trim().min(1).max(100).describe('表示名'),
	// コマンド / モーダルの項目名（Discord は小文字のみ許可）に合わせる
	grade: optionalGrade.describe('学年。省略すると学年不明'),
	profile: z.record(z.string().min(1).max(50), z.string().max(500)).optional().describe('上記以外の登録項目（キー→値）'),
};

const registerExecuteInput = z.object({
	user: snowflake.describe('対象の Discord ユーザー ID'),
	...registrationFields,
	activate: z.boolean().optional().describe('承認後に在籍者として有効化するか'),
});

type Registration = {
	user: string;
	username?: string;
	display_name: string;
	grade?: number;
	profile?: Record<string, string>;
	activate?: boolean;
};
async function registerMember(ctx: ActionContext, input: Registration): Promise<Reply> {
	const profile: Record<string, string> = {};
	for (const [key, value] of Object.entries(input.profile ?? {})) {
		if (value.trim() !== '') profile[key] = value;
	}

	const member = await ctx.store.upsertMember({
		discordId: input.user,
		username: input.username,
		displayName: input.display_name,
		grade: input.grade ?? undefined,
		status: input.activate ? 'active' : undefined,
		consentAt: Object.keys(profile).length > 0 ? Date.now() : null,
		source: 'command',
		profile,
	});

	const lines: string[] = [];
	if (member.status === 'active') {
		try {
			const applied = await ctx.store.applyMemberRoles(member.discordId);
			lines.push(...describeRoleApply(member, applied));
		} catch (error) {
			logError('role sync failed after register', error, { discordId: member.discordId });
			lines.push('学年ロール: 同期に失敗しました（ダッシュボードの部員一覧の「Discord と同期」でやり直せます）。');
		}
	}
	if (member.grade === null) {
		lines.push('※ 学年が未設定のためロールのずれは判定できません。ダッシュボードの部員詳細で設定してください。');
	}
	return memberReply(lines.join('\n'));
}

function describeRoleApply(member: Member, result: MemberRoleApplyResult): string[] {
	if (result.blocker === 'not-in-guild') return ['学年ロール: Discord サーバーにいないため変更していません。'];
	if (result.blocker === 'unknown-grade') return [];
	if (result.blocker === 'no-mapping') {
		const grade = member.grade === null ? '' : gradeLabel(member.grade);
		return [`学年ロール: ${grade}のロールが未設定のため付与していません（ダッシュボードの「学年ロール」で設定してください）。`];
	}
	if (result.blocker === 'missing-role') {
		return ['学年ロール: 対応するロールが Discord に存在しないため付与していません（ダッシュボードの「学年ロール」で確認してください）。'];
	}

	const lines: string[] = [];
	if (result.added.length > 0) {
		lines.push(`学年ロール: ${result.added.map((roleId) => `<@&${roleId}>`).join('、')} を付与しました。`);
	}
	if (result.removed.length > 0) {
		lines.push(`学年ロール: ${result.removed.map((roleId) => `<@&${roleId}>`).join('、')} を外しました。`);
	}
	if (result.error !== null) {
		const retry = result.queued > 0 ? `（${result.queued} 件はあとで再試行します）` : '';
		lines.push(`学年ロール: 変更できませんでした${retry}: ${result.error}`);
	} else if (lines.length === 0) {
		lines.push('学年ロール: 変更なし（すでに一致しています）。');
	}
	return lines;
}

function describeMember(member: Member): string {
	const grade = member.grade === null ? '学年不明' : gradeLabel(member.grade);
	return `- <@${member.discordId}> ${grade} / ${member.status}`;
}

function memberReply(body: string, data?: unknown): Reply {
	return data === undefined
		? { kind: 'reply', components: [container([text(truncate(body))]), separator()] }
		: { kind: 'reply', components: [container([text(truncate(body))]), separator()], data };
}

export const memberWhoami = defineAction({
	id: ACTION_IDS.memberWhoami,
	description: '自分の登録情報を表示する',
	guidance: '実行者自身の登録情報（個人情報を含む）を表示する。MCP には公開しない。',
	permission: 'member',
	surfaces: { discord: true },
	readOnly: true,
	input: z.object({}),
	async run(ctx) {
		const detail = await ctx.store.getMemberDetail(ctx.actor.id);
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
	id: ACTION_IDS.memberList,
	description: '部員一覧を表示する（表示上限を超えたら grade/status で絞り込む）',
	guidance:
		'個人情報（本名・学籍番号など）は含まない。表示上限を超えた場合は末尾が省略されるので、grade / status で絞り込んで再取得すること。',
	permission: 'admin',
	surfaces: { mcp: true },
	readOnly: true,
	input: z.object({
		grade: assignableGradeInput.optional().describe('学年で絞る（省略時は全学年）'),
		status: z.enum(['pending', 'active', 'left']).optional().describe('状態で絞る: pending=未有効化, active=在籍, left=退会'),
	}),
	async run(ctx, input) {
		const members = await ctx.store.listMembers({ grade: input.grade, status: input.status });
		const data = {
			count: members.length,
			grade: input.grade ?? null,
			status: input.status ?? null,
			members: members.map((member) => ({
				discordId: member.discordId,
				displayName: member.displayName,
				grade: member.grade,
				status: member.status,
			})),
		};
		if (members.length === 0) return memberReply('該当する部員はいません。', data);

		const body = members.map(describeMember).join('\n');
		const header = `**部員 ${members.length} 人**（grade=${input.grade ?? 'all'}, status=${input.status ?? 'all'}）`;
		const fullText = [header, body].join('\n');
		if (fullText.length <= MAX_TEXT_LENGTH) return memberReply(fullText, data);

		const notice = '（表示上限により一部を省略しました。grade / status で絞り込んでください。）';
		return memberReply([truncate(fullText, MAX_TEXT_LENGTH - notice.length - 1), notice].join('\n'), data);
	},
});

export const memberExportCsv = defineAction({
	id: ACTION_IDS.memberExportCsv,
	description: '選択した部員の情報を CSV として出力する',
	guidance:
		'読み取り専用。管理画面で選択した部員の登録情報と個人情報を CSV にして data（csv / filename / count）で返す。' +
		'個人情報（本名・学籍番号など）を含むため Discord と MCP には公開しない。未登録のユーザーが含まれる場合は何も出力しない。',
	permission: 'admin',
	surfaces: {},
	readOnly: true,
	idempotent: true,
	input: z.object({
		users: z.array(snowflake).min(1).max(1000).describe('出力する部員の Discord ユーザー ID の一覧'),
	}),
	async run(ctx, input) {
		const users = [...new Set(input.users)];
		const details: MemberDetail[] = [];
		const missing: string[] = [];
		for (const user of users) {
			const detail = await ctx.store.getMemberDetail(user);
			if (detail === null) missing.push(user);
			else details.push(detail);
		}
		if (missing.length > 0) {
			return {
				kind: 'error',
				code: 'invalid',
				components: [container([text(truncate(`${missing.map((user) => `<@${user}>`).join('、')} は登録されていません。`))]), separator()],
			} satisfies Reply;
		}

		const data = {
			csv: memberDetailsToCsv(details),
			filename: memberExportFilename(Date.now()),
			count: details.length,
		};
		return memberReply(`部員 ${data.count} 人分の CSV を出力しました。`, data);
	},
});

export const memberSync = defineAction({
	id: ACTION_IDS.memberSync,
	description: 'Discord と同期する（在籍を反映し、学年ロールも再同期する）',
	guidance:
		'Discord の在籍を確認して登録情報（status / username）へ反映し、そのうえで学年ロールの再同期を開始する1つの同期操作。' +
		'user を省略すると全員、指定すると1人だけが対象。普段は日次 cron でも同じ処理が走る。' +
		'全員不在と判定される異常時は中断する（誤判定で全員を退会扱いにしないガード）。ロールの付与・解除そのものは時間をおいて順番に反映され、完了はロール同期の状態で確認する。' +
		'判定できない人（学年不明・対応なし・対応先削除済み）は自動では同期せず、既存の学年ロールも自動では外さない。退会者の学年ロールも外さない。',
	permission: 'admin',
	surfaces: { mcp: true },
	destructive: true,
	idempotent: true,
	input: z.object({
		user: snowflake.optional().describe('同期する Discord ユーザー ID（省略時は全員）'),
	}),
	async run(ctx, input) {
		if (input.user !== undefined && (await ctx.store.getMember(input.user)) === null) {
			return {
				kind: 'error',
				code: 'invalid',
				components: [container([text(truncate(`<@${input.user}> は登録されていません。`))]), separator()],
			} satisfies Reply;
		}
		try {
			const result = await ctx.store.syncMembers(input.user, 'manual');
			const data = input.user === undefined ? result : { user: input.user, ...result };
			const target = input.user === undefined ? '全員' : `<@${input.user}>`;
			return memberReply(
				`同期: 確認 ${result.checked} 人 / 退会に遷移 ${result.left} 人 / 復帰 ${result.reactivated} 人 / 学年ロールの再同期 ${result.enqueued} 人（${target}、順番に反映）`,
				data,
			);
		} catch (error) {
			logError('member sync failed', error, {});
			return {
				kind: 'error',
				code: 'unavailable',
				components: [container([text('Discord との同期に失敗しました。時間をおいてもう一度試してください。')]), separator()],
			} satisfies Reply;
		}
	},
});

export const memberRegisterExecute = defineAction({
	id: REGISTER_EXECUTE_ACTION_ID,
	description: '承認済みの入部申請から部員を登録する',
	guidance:
		'承認専用。入部申請の承認フローを経たときだけ実行される。通常の入口（Discord/API/MCP）からは実行できない。登録時は本人の同意範囲で個人情報を保存し、在籍者なら学年ロールの再同期も行う。',
	permission: 'admin',
	surfaces: {},
	internal: true,
	input: registerExecuteInput,
	async run(ctx, input) {
		return registerMember(ctx, input);
	},
});

export const gradeRoleCheck = defineAction({
	id: ACTION_IDS.gradeRoleCheck,
	description: '登録情報の学年と実際のロールのずれを確認する',
	guidance:
		'読み取り専用。ロールは変更しない。正は登録情報の学年と「学年→ロール対応」、実際のロールは Discord の観測値。比較対象は対応表にある学年ロールだけで、それ以外のロールには触らない。' +
		'学年不明（非在籍者も同じ扱い）・対応なし・対応先ロール削除済みのときは evaluable=false（blocker あり）で、ずれの有無は判定できず、自動同期でも再同期しない（剥がさない）。' +
		'結果は data（grade / expectedRoleId / missing / unexpected / evaluable / blocker / inSync）でも返る。',
	permission: 'admin',
	surfaces: { mcp: true },
	readOnly: true,
	input: z.object({ user: snowflake.optional().describe('対象の Discord ユーザー ID（省略時は実行者本人）') }),
	async run(ctx, input) {
		const userId = input.user ?? ctx.actor.id;
		const detail = await ctx.store.getMemberDetail(userId);
		if (!detail) {
			return {
				kind: 'error',
				code: 'invalid',
				components: [container([text(truncate(`<@${userId}> は登録されていません。`))]), separator()],
				data: { userId, registered: false },
			} satisfies Reply;
		}

		const settings = await ctx.store.getSettings();
		const discordMember = (await ctx.rest.getMember(userId)) as APIGuildMember;
		let existingRoleIds: ReadonlySet<string> | undefined;
		try {
			existingRoleIds = new Set((await ctx.rest.getGuildRoles()).map((role) => role.id));
		} catch (error) {
			logError('role check: failed to fetch guild roles', error);
		}
		const drift = diffGradeRoles({
			grade: gradeForRoleSync(detail.member),
			settings,
			observation: { actualRoleIds: discordMember.roles, existingRoleIds },
		});

		const facts = { grade: detail.member.grade, status: detail.member.status };
		return memberReply(describeRoleDrift({ userId, drift, facts }).join('\n'), {
			userId,
			status: detail.member.status,
			grade: detail.member.grade,
			effectiveGrade: drift.grade,
			expectedRoleId: drift.expectedRoleId,
			missing: drift.missing,
			unexpected: drift.unexpected,
			evaluable: drift.evaluable,
			blocker: drift.blocker,
			inSync: drift.inSync,
		});
	},
});
