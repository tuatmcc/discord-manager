import { z } from 'zod';
import type { APIGuildMember } from 'discord-api-types/v10';
import { defineAction } from './registry';
import { container, modal, modalLabel, modalStringSelect, modalTextInput, separator, text, truncate } from '../discord/components';
import { encodeComponentId } from '../interactions/resolve';
import { newId } from '../lib/id';
import type { ActionContext, Reply } from './types';
import type { MemberView } from '../agent/types';
import { describeRoleDrift, diffGradeRoles } from '../agent/role-sync';

const snowflake = z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID を渡す');
/** Discord のモーダル自体の寿命（interaction token）に合わせる。 */
export const REGISTER_MODAL_TTL_MS = 15 * 60 * 1000;
const REGISTER_SUBMIT_ACTION_ID = 'member.register.submit';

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
};

const registerExecuteInput = z.object({ user: snowflake, ...registrationFields, activate: z.boolean().optional() });
const registerSubmitInput = z.object({ id: z.string().min(1), ...registrationFields });

type Registration = {
	user: string;
	display_name: string;
	enrolled_year?: number;
	grade?: number;
	full_name?: string;
	student_id?: string;
	activate?: boolean;
};

export type RegisterModalState = {
	user: string;
	activate: boolean;
	issuedAt: number;
	nonce: string;
};

/** モーダルに載せる state。custom_id の上限（100字）に収まる長さにする。 */
export function encodeRegisterModalCustomId(state: RegisterModalState): string {
	const payload = [state.user, state.issuedAt, state.nonce, state.activate ? '1' : '0'].join(':');
	return encodeComponentId(REGISTER_SUBMIT_ACTION_ID, payload);
}

export function parseRegisterModalState(payload: string): RegisterModalState | null {
	const [user, issuedAt, nonce, active, ...rest] = payload.split(':');
	if (rest.length > 0 || !user || !/^\d{17,20}$/.test(user)) return null;
	const at = Number(issuedAt);
	if (!Number.isSafeInteger(at) || at <= 0) return null;
	if (!nonce || !/^[A-Za-z0-9_-]{1,64}$/.test(nonce)) return null;
	if (active !== '0' && active !== '1') return null;
	return { user, activate: active === '1', issuedAt: at, nonce };
}

/** 学年は 1〜10 の単一選択。任意にして、未選択なら入学年度からの導出を維持する。 */
const GRADE_OPTIONS = Array.from({ length: 10 }, (_, index) => {
	const grade = index + 1;
	return { label: `${grade}年`, value: String(grade) };
});

export function registerModal(state: RegisterModalState) {
	return modal(encodeRegisterModalCustomId(state), '部員を登録', [
		modalLabel('ハンドルネーム（部内での表示名）', modalTextInput({ customId: 'display_name', required: true, maxLength: 100 })),
		modalLabel('入学年度（西暦4桁・任意）', modalTextInput({ customId: 'enrolled_year', placeholder: '2026', minLength: 4, maxLength: 4 })),
		modalLabel(
			'学年（任意・上書き）',
			modalStringSelect({
				customId: 'grade',
				options: GRADE_OPTIONS,
				placeholder: '未指定（入学年度から自動計算）',
			}),
		),
		modalLabel('本名（任意・個人情報）', modalTextInput({ customId: 'full_name', maxLength: 100 })),
		modalLabel('学籍番号（任意・個人情報）', modalTextInput({ customId: 'student_id', maxLength: 50 })),
	]);
}

async function registerMember(ctx: ActionContext, input: Registration): Promise<Reply> {
	const profile: Record<string, string> = {};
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
			.map(([key, value]) => `- ${key}: ${value ?? '(未設定)'}`)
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

export const memberRegister = defineAction({
	id: 'member.register',
	description: '部員を登録する（モーダルを開く）',
	permission: 'admin',
	response: 'modal',
	input: z.object({ user: snowflake, activate: z.boolean().optional() }),
	async run(_ctx, input) {
		// 3秒以内にモーダルを返す必要があるので、ここでは台帳を引かない。
		// Discord はモーダルのキャンセルをイベントで送らない。開く時点で状態を作らず、
		// 送信時に使い捨てトークンを受け付けるので、キャンセル時の後始末は不要。
		return {
			kind: 'modal',
			modal: registerModal({
				user: input.user,
				activate: input.activate === true,
				issuedAt: Date.now(),
				nonce: newId('mr'),
			}),
		};
	},
});

/** モーダル送信の受け口。承認済み申請（member.register.execute）と同じ登録処理を共有する。 */
export const memberRegisterSubmit = defineAction({
	id: REGISTER_SUBMIT_ACTION_ID,
	description: 'モーダルから部員を登録する',
	permission: 'admin',
	input: registerSubmitInput,
	async run(ctx, input) {
		const state = parseRegisterModalState(input.id);
		if (!state) {
			return memberReply('登録フォームの情報が不正。もう一度 `/member register` からやり直してくれ。');
		}

		const now = Date.now();
		if (now - state.issuedAt > REGISTER_MODAL_TTL_MS) {
			return memberReply('この登録フォームは期限切れ（15分）。もう一度 `/member register` から開き直してくれ。');
		}

		const claimed = await ctx.ledger.claimModalToken(state.nonce, REGISTER_MODAL_TTL_MS);
		if (!claimed) {
			return memberReply('この登録フォームはすでに送信済み。二重登録はしない。もう一度 `/member register` からやり直してくれ。');
		}

		return registerMember(ctx, {
			user: state.user,
			activate: state.activate,
			display_name: input.display_name,
			enrolled_year: input.enrolled_year,
			grade: input.grade,
			full_name: input.full_name,
			student_id: input.student_id,
		});
	},
});

/** 入部申請の承認後に走る登録 action（モーダルを経由しない）。 */
export const memberRegisterExecute = defineAction({
	id: 'member.register.execute',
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
