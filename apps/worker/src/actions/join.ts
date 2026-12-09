import { z } from 'zod';
import { ButtonStyle } from 'discord-api-types/v10';
import { defineAction } from './registry';
import {
	actionRow,
	container,
	modal,
	modalLabel,
	modalStringSelect,
	modalTextInput,
	separator,
	text,
	textButton,
	truncate,
} from '../discord/components';
import { deriveGrade, normalizeGrade, OB_OG_GRADE } from '../agent/grade';
import { encodeComponentId } from '../interactions/resolve';
import { newId } from '../lib/id';
import { REGISTER_EXECUTE_ACTION_ID } from './member';
import type { ActionContext, Reply } from './types';

/**
 * 入部フロー。
 *
 * `/member apply` でモーダルを開き、送信内容を「承認待ち」に積む。承認されると
 * `member.register.execute` が（承認者の権限で）走り、学年ロールはロールキューに積まれる。
 * ギルドへの通知はまだ行わない（承認は `/member pending` から拾う）。
 *
 * 管理者は `user` オプションで対象を指定できる。その場合も申請を作るところまでで、
 * 登録の確定は承認を経由する。モーダルは register 側にあった nonce / TTL の仕組みを
 * 引き継ぎ、同じフォームの二重送信を台帳（DO）で弾く。
 *
 * 表示名（ハンドルネーム）はフォームでは聞かない。Discord のアカウント名
 * （サーバーニックネームがあればそれ）を提出時に引いて台帳に載せる。
 */

const APPLY_SUBMIT_ACTION_ID = 'member.submit';
/** Discord のモーダル自体の寿命（interaction token）に合わせる。 */
export const APPLY_MODAL_TTL_MS = 15 * 60 * 1000;

const snowflake = z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID を渡す');

/** 空欄は「未入力」として扱う。モーダルの任意項目は空文字で返る。 */
function blankToUndefined(value: unknown): unknown {
	return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

const optionalText = (max: number) => z.preprocess(blankToUndefined, z.string().trim().min(1).max(max).optional());
const optionalYear = z.preprocess(blankToUndefined, z.coerce.number().int().min(2000).max(2100).optional());
const optionalGrade = z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(10).optional());

export type ApplyModalMode = 'self' | 'proxy';

export type ApplyModalState = {
	user: string;
	/** `user` オプションを指定した管理者の代理申請か、本人の申請か。 */
	mode: ApplyModalMode;
	issuedAt: number;
	nonce: string;
};

/** モーダルに載せる state。custom_id の上限（100字）に収まる長さにする。 */
export function encodeApplyModalCustomId(state: ApplyModalState): string {
	const payload = [state.user, state.issuedAt, state.nonce, state.mode === 'proxy' ? 'p' : 's'].join(':');
	return encodeComponentId(APPLY_SUBMIT_ACTION_ID, payload);
}

export function parseApplyModalState(payload: string): ApplyModalState | null {
	const [user, issuedAt, nonce, mode, ...rest] = payload.split(':');
	if (rest.length > 0 || !user || !/^\d{17,20}$/.test(user)) return null;
	const at = Number(issuedAt);
	if (!Number.isSafeInteger(at) || at <= 0) return null;
	if (!nonce || !/^[A-Za-z0-9_-]{1,64}$/.test(nonce)) return null;
	if (mode !== 's' && mode !== 'p') return null;
	return { user, mode: mode === 'p' ? 'proxy' : 'self', issuedAt: at, nonce };
}

/**
 * 学年の選択肢。台帳は整数で持つので、課程はそのまま番号に対応させる
 * （4=学部4年、5=修士1年、6=修士2年、10=OB・OG）。博士後期課程は選択肢に置かず OB・OG に寄せる。
 * 7〜9 は使わない（既存データの番号を振り直さないため、OB・OG は 10 のまま）。
 * 値は文字列で届き、送信時に数値へ変換する（保存形式は変えない）。
 */
export const GRADE_OPTIONS = [
	{ label: '学部1年', value: '1' },
	{ label: '学部2年', value: '2' },
	{ label: '学部3年', value: '3' },
	{ label: '学部4年', value: '4' },
	{ label: '修士1年', value: '5' },
	{ label: '修士2年', value: '6' },
	{ label: 'OB・OG', value: String(OB_OG_GRADE) },
];

const GRADE_LABELS = new Map(GRADE_OPTIONS.map((option) => [Number(option.value), option.label]));

/** 承認待ちの要約に出す学年の表示。台帳の数値から課程つきのラベルに戻す。 */
export function gradeLabel(grade: number): string {
	return GRADE_LABELS.get(grade) ?? `${grade}年`;
}

/**
 * 入学年度の選択肢に出す年数（今年の前）。OB・OG の申請も拾えるように20年さかのぼる。
 * 来年も入れる（1月の申請は翌年入学になる）ので、選択肢は22件で上限25に収まる。
 */
const ENROLLED_YEAR_BACK = 20;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * 入学年度の選択肢。今年と来年（1月の申請は翌年入学になる）から過去20年まで。
 * 値は西暦の文字列で、送信時は今までどおり数値に変換して保存する。
 */
export function enrolledYearOptions(now: Date = new Date()): { label: string; value: string }[] {
	const jstYear = new Date(now.getTime() + JST_OFFSET_MS).getUTCFullYear();
	const years: number[] = [];
	for (let year = jstYear + 1; year >= jstYear - ENROLLED_YEAR_BACK; year -= 1) years.push(year);
	return years.map((year) => ({ label: `${year}年`, value: String(year) }));
}

/** 本人の入部申請。表示名は Discord から取るので、個人情報の同意だけモーダルで取る。 */
export function joinModal(state: ApplyModalState): ReturnType<typeof modal> {
	return modal(encodeApplyModalCustomId(state), '入部申請', [
		modalLabel(
			'入学年度',
			modalStringSelect({
				customId: 'enrolled_year',
				options: enrolledYearOptions(),
				placeholder: '西暦を選ぶ',
				required: true,
			}),
		),
		modalLabel(
			'学年',
			modalStringSelect({
				customId: 'grade',
				options: GRADE_OPTIONS,
				placeholder: '学部・修士・OB/OG から選ぶ',
				required: true,
			}),
		),
		modalLabel('本名（任意・個人情報）', modalTextInput({ customId: 'full_name', maxLength: 100 })),
		modalLabel('学籍番号（任意・個人情報）', modalTextInput({ customId: 'student_id', maxLength: 50 })),
		modalLabel(
			'個人情報の取り扱いに同意する（はい/いいえ）',
			modalTextInput({ customId: 'consent', required: true, placeholder: 'はい', maxLength: 10 }),
		),
	]);
}

/** 管理者による代理申請。register 側のモーダル（学年の上書きつき）を引き継ぐ。 */
export function proxyApplyModal(state: ApplyModalState): ReturnType<typeof modal> {
	return modal(encodeApplyModalCustomId(state), '部員を登録', [
		modalLabel(
			'入学年度（任意）',
			modalStringSelect({
				customId: 'enrolled_year',
				options: enrolledYearOptions(),
				placeholder: '未指定（学年は導出できない）',
			}),
		),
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

export function applyModal(state: ApplyModalState): ReturnType<typeof modal> {
	return state.mode === 'proxy' ? proxyApplyModal(state) : joinModal(state);
}

function reply(body: string): Reply {
	return { kind: 'reply', components: [container([text(truncate(body))]), separator()] };
}

export const memberApply = defineAction({
	id: 'member.apply',
	description: '入部を申請する',
	permission: 'member',
	response: 'modal',
	input: z.object({ user: snowflake.optional() }),
	async run(ctx, input) {
		// `user` を指定できるのは管理者だけ。省略時は実行者自身の申請になる。
		if (input.user !== undefined && !ctx.actor.isAdmin) {
			return reply('`user` を指定できるのは管理者だけ。自分の申請は `user` を省略して送ってくれ。');
		}

		// 3秒以内にモーダルを返す必要があるので、ここでは台帳を引かない（I/O なし）。
		// すでに部員かどうかは送信時（member.submit）に判定する。
		return {
			kind: 'modal',
			modal: applyModal({
				user: input.user ?? ctx.actor.id,
				mode: input.user === undefined ? 'self' : 'proxy',
				issuedAt: Date.now(),
				nonce: newId('ma'),
			}),
		};
	},
});

const applySubmitInput = z.object({
	id: z.string().min(1),
	// 本人の申請では必須、代理申請では任意（register 側の挙動を残す）
	enrolled_year: optionalYear,
	grade: optionalGrade,
	full_name: optionalText(100),
	student_id: optionalText(50),
	consent: z.preprocess(blankToUndefined, z.string().trim().max(10).optional()),
});

function consented(value: string | undefined): boolean {
	if (value === undefined) return false;
	return ['はい', 'yes', 'true', '同意'].includes(value.toLowerCase());
}

/** 台帳に載せる表示名の上限（`member.register.execute` の入力と同じ）。 */
const DISPLAY_NAME_MAX = 100;

/**
 * Discord の表示名を引く。サーバーニックネーム → グローバル表示名 → ユーザー名の順。
 * 引けなければ null（呼び出し側がフォールバックやエラーを決める）。
 */
async function discordDisplayName(ctx: ActionContext, userId: string): Promise<string | null> {
	try {
		const member = await ctx.rest.getMember(ctx.guildId, userId);
		const name = (member.nick ?? member.user.global_name ?? member.user.username).trim();
		return name === '' ? null : name.slice(0, DISPLAY_NAME_MAX);
	} catch (error) {
		console.error('failed to resolve display name from discord', { userId, error: String(error) });
		return null;
	}
}

export const memberSubmit = defineAction({
	id: APPLY_SUBMIT_ACTION_ID,
	description: '入部申請の送信を受け付ける',
	permission: 'member',
	input: applySubmitInput,
	async run(ctx, input) {
		const state = parseApplyModalState(input.id);
		if (!state) {
			return reply('申請フォームの情報が不正。もう一度 `/member apply` からやり直してくれ。');
		}

		const now = Date.now();
		if (now - state.issuedAt > APPLY_MODAL_TTL_MS) {
			return reply('この申請フォームは期限切れ（15分）。もう一度 `/member apply` から開き直してくれ。');
		}

		// custom_id はクライアントに渡るので、代理申請の権限を送信時にも確認する。
		if (state.mode === 'proxy' && !ctx.actor.isAdmin) {
			return reply('代理申請には管理者権限が要る。自分の申請は `/member apply` からやり直してくれ。');
		}
		if (state.mode === 'self' && state.user !== ctx.actor.id) {
			return reply('申請フォームの対象ユーザーが実行者と一致しない。もう一度 `/member apply` からやり直してくれ。');
		}

		if (state.mode === 'self') {
			if (!consented(input.consent)) {
				return reply('個人情報の取り扱いへの同意が必要。`はい` と書いて送り直してくれ。');
			}
			if (input.enrolled_year === undefined) {
				return reply('入学年度を入れて送り直してくれ（西暦4桁）。');
			}
		}

		const existing = await ctx.ledger.getMember(state.user);
		// 本人の申請はすでに部員なら弾く。管理者の代理申請は更新も兼ねられるように通す。
		if (state.mode === 'self' && existing?.status === 'active') {
			return reply('すでに部員として登録されている。内容の変更は管理者に伝えてくれ。');
		}

		// 表示名はフォームで聞かない。本人なら interaction の実行者名にフォールバックできる。
		const displayName = (await discordDisplayName(ctx, state.user)) ?? (state.mode === 'self' ? ctx.actor.name : null);
		if (displayName === null) {
			return reply(
				'対象ユーザーの表示名を Discord から取得できなかった。ギルドに参加しているか確認して、もう一度 `/member apply` からやり直してくれ。',
			);
		}

		// register 側から移した二重送信防止。同じフォームの2回目以降はここで止まる。
		const claimed = await ctx.ledger.claimModalToken(state.nonce, APPLY_MODAL_TTL_MS);
		if (!claimed) {
			return reply('この申請フォームはすでに送信済み。二重申請はしない。もう一度 `/member apply` からやり直してくれ。');
		}

		// 古いモーダル（博士後期課程があった頃）から 7〜9 が届いても OB/OG に寄せる。
		const selectedGrade = input.grade === undefined ? undefined : normalizeGrade(input.grade);

		// 選んだ学年をそのまま上書きにすると、年度更新で昇級しなくなる。入学年度から導出した
		// 学年（上限なし）と一致する学部の学年は導出に任せ、院生・OB/OG・留年だけ上書きにする。
		const settings = await ctx.ledger.getSettings();
		const derivedGrade =
			input.enrolled_year === undefined
				? null
				: deriveGrade(input.enrolled_year, new Date(), {
						startMonth: settings.fiscalStartMonth,
						maxGrade: Number.POSITIVE_INFINITY,
					});
		const gradeOverride =
			selectedGrade !== undefined && (selectedGrade > settings.maxGrade || selectedGrade !== derivedGrade) ? selectedGrade : undefined;

		const profile = [input.full_name ? '本名' : null, input.student_id ? '学籍番号' : null].filter(Boolean).join(' / ');
		const summary = [
			`${existing?.status === 'active' ? '部員情報の更新申請' : '入部申請'}: <@${state.user}>`,
			`表示名: ${displayName}`,
			`入学年度: ${input.enrolled_year ?? '未指定'}`,
			...(selectedGrade === undefined
				? []
				: [`学年: ${gradeLabel(selectedGrade)}${gradeOverride === undefined ? '（導出どおり）' : '（上書き）'}`]),
			profile ? `個人情報: ${profile}` : '個人情報: なし',
			...(state.mode === 'proxy' ? [`代理申請: <@${ctx.actor.id}>`] : []),
		].join('\n');

		return {
			kind: 'pending',
			actionId: REGISTER_EXECUTE_ACTION_ID,
			input: {
				user: state.user,
				display_name: displayName,
				...(input.enrolled_year === undefined ? {} : { enrolled_year: input.enrolled_year }),
				...(gradeOverride === undefined ? {} : { grade: gradeOverride }),
				...(input.full_name === undefined ? {} : { full_name: input.full_name }),
				...(input.student_id === undefined ? {} : { student_id: input.student_id }),
				activate: true,
			},
			summary,
		};
	},
});

export const memberPending = defineAction({
	id: 'member.pending',
	description: '承認待ちの申請を一覧する',
	permission: 'admin',
	input: z.object({}),
	async run(ctx) {
		const pending = await ctx.ledger.listPending('open');
		if (pending.length === 0) return reply('承認待ちの申請は無い。');

		const shown = pending.slice(0, 4);
		const lines = [`**承認待ち ${pending.length} 件**`];
		for (const item of shown) {
			lines.push(`- \`${item.id}\` ${item.summary.split('\n')[0]}（申請者 <@${item.requestedBy}>）`);
		}
		if (pending.length > shown.length) lines.push(`…ほか ${pending.length - shown.length} 件`);

		const buttons = shown.map((item) =>
			textButton(encodeComponentId('pending.approve', item.id), `承認 ${item.id.slice(-4)}`, ButtonStyle.Success),
		);
		return {
			kind: 'reply',
			components: [container([text(lines.join('\n'))]), separator(), ...(buttons.length > 0 ? [actionRow(buttons)] : [])],
		};
	},
});
