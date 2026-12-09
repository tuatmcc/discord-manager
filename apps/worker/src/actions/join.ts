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
import type { ApplyDraft, ApplyDraftStatus, PendingField } from '../agent/types';
import { encodeComponentId } from '../interactions/resolve';
import { newId } from '../lib/id';
import { REGISTER_EXECUTE_ACTION_ID } from './member';
import type { ActionContext, ActionResult, Reply } from './types';

/**
 * 入部フロー。
 *
 * `/member apply` で入部申請を始める。Google フォーム（2025年度 MCC入部フォーム）と同じ項目を
 * 集めるため、モーダルは3枚に分かれる（Discord のモーダルは1枚5項目まで）。
 *
 * 1. 基本情報（氏名・ふりがな・性別・学科・学年）
 * 2. 学籍と連絡先（学籍番号・大学メール・緊急連絡先・保険・入学年度）
 * 3. 備考と同意
 *
 * モーダル送信の応答でもう1枚のモーダルは開けない（Discord の制約）ので、各ステップの
 * 間は ephemeral メッセージの「次へ」ボタンでつなぐ。途中までの入力は台帳（DO）の
 * `apply_drafts` に持ち、15分で失効させる。
 *
 * 送信内容は「承認待ち」に積み、承認されると `member.register.execute` が（承認者の権限で）
 * 登録して学年ロールをキューに積む。ギルドへの通知はまだ行わない（承認は `/member pending`）。
 *
 * 表示名（ハンドルネーム）はフォームでは聞かない。Discord のアカウント名
 * （サーバーニックネームがあればそれ）を送信時に引いて台帳に載せる。
 */

const APPLY_SUBMIT_ACTION_ID = 'member.submit';
const APPLY_OPEN_STEP2_ACTION_ID = 'member.apply.step2';
const APPLY_OPEN_STEP3_ACTION_ID = 'member.apply.step3';
const APPLY_CANCEL_ACTION_ID = 'member.apply.cancel';
const APPLY_SUBMIT_STEP2_ACTION_ID = 'member.submit.step2';
const APPLY_SUBMIT_STEP3_ACTION_ID = 'member.submit.step3';
/** Discord のモーダル自体の寿命（interaction token）に合わせる。各ステップで引き直す。 */
export const APPLY_MODAL_TTL_MS = 15 * 60 * 1000;
/** 表示名の上限（`member.register.execute` の入力と同じ）。 */
const DISPLAY_NAME_MAX = 100;

const snowflake = z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID を渡す');

/** 空欄は「未入力」として扱う。モーダルの任意項目は空文字で返る。 */
function blankToUndefined(value: unknown): unknown {
	return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

const optionalText = (max: number) => z.preprocess(blankToUndefined, z.string().trim().min(1).max(max).optional());

export type ApplyModalMode = 'self' | 'proxy';

/** モーダル1枚目の state。custom_id の上限（100字）に収まる長さにする。 */
export type ApplyModalState = {
	user: string;
	mode: ApplyModalMode;
	issuedAt: number;
	nonce: string;
};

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

/** 2枚目以降の custom_id に載せる「下書き ID + 本人/代理」。 */
function encodeStepPayload(draftId: string, mode: ApplyModalMode): string {
	return `${draftId}:${mode === 'proxy' ? 'p' : 's'}`;
}

export function parseStepPayload(payload: string): { draftId: string; mode: ApplyModalMode } | null {
	const [draftId, mode, ...rest] = payload.split(':');
	if (rest.length > 0 || !draftId || !/^ad_[A-Za-z0-9]{8,40}$/.test(draftId)) return null;
	if (mode !== 's' && mode !== 'p') return null;
	return { draftId, mode: mode === 'p' ? 'proxy' : 'self' };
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

/** 学科（Google フォームの選択肢に合わせる）。値は項目名をそのまま持つ。 */
export const DEPARTMENT_OPTIONS = [
	{ label: '知能情報システム工学科(A科)', value: '知能情報システム工学科(A科)' },
	{ label: '生体医用システム工学科(B科)', value: '生体医用システム工学科(B科)' },
	{ label: '応用化学科(C科)', value: '応用化学科(C科)' },
	{ label: '生命工学科(L科)', value: '生命工学科(L科)' },
	{ label: '機械システム工学科(M科)', value: '機械システム工学科(M科)' },
	{ label: '化学物理工学科(U科)', value: '化学物理工学科(U科)' },
	{ label: '生物生産学科(An科)', value: '生物生産学科(An科)' },
	{ label: '応用生物科学科(Bn科)', value: '応用生物科学科(Bn科)' },
	{ label: '環境資源科学科(En科)', value: '環境資源科学科(En科)' },
	{ label: '地域生態システム学科(Rn科)', value: '地域生態システム学科(Rn科)' },
	{ label: '共同獣医学科(Vn科)', value: '共同獣医学科(Vn科)' },
];

export const GENDER_OPTIONS = [
	{ label: '男性', value: '男性' },
	{ label: '女性', value: '女性' },
	{ label: 'その他', value: 'その他' },
];

export const INSURANCE_OPTIONS = [
	{ label: '有（加入している）', value: '有' },
	{ label: '無（加入していない）', value: '無' },
];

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

function oneOf(values: readonly string[], message: string) {
	return z.string().refine((value) => values.includes(value), message);
}

const GENDERS = GENDER_OPTIONS.map((option) => option.value);
const DEPARTMENTS = DEPARTMENT_OPTIONS.map((option) => option.value);
const INSURANCES = INSURANCE_OPTIONS.map((option) => option.value);
const GRADES = GRADE_OPTIONS.map((option) => option.value);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** 数字・ハイフン・括弧・プラス・空白だけ。ハイフン無しの11桁も通す。 */
const PHONE_PATTERN = /^[0-9+\-() ]{8,20}$/;

/** ステップ1で集める基本情報。 */
export type ApplyBasics = {
	fullName: string;
	furigana: string;
	gender: string;
	department: string;
	grade: number;
};

/** 途中までの申請。`apply_drafts` に JSON で置く。 */
export type ApplyDraftData = ApplyBasics & {
	user: string;
	mode: ApplyModalMode;
	nonce: string;
	issuedAt: number;
	studentId?: string;
	email?: string;
	emergencyPhone?: string;
	insurance?: string;
	enrolledYear?: number;
	note?: string;
};

/** ステップ1。表示名は Discord から取るので、基本情報だけ聞く。 */
export function applyStep1Modal(state: ApplyModalState): ReturnType<typeof modal> {
	return modal(encodeApplyModalCustomId(state), '入部申請（1/3）', [
		modalLabel('氏名', modalTextInput({ customId: 'full_name', required: true, maxLength: 100 })),
		modalLabel('ふりがな', modalTextInput({ customId: 'furigana', required: true, maxLength: 100 })),
		modalLabel('性別', modalStringSelect({ customId: 'gender', options: GENDER_OPTIONS, placeholder: '選ぶ', required: true })),
		modalLabel(
			'学科',
			modalStringSelect({ customId: 'department', options: DEPARTMENT_OPTIONS, placeholder: '学科を選ぶ', required: true }),
		),
		modalLabel(
			'学年',
			modalStringSelect({ customId: 'grade', options: GRADE_OPTIONS, placeholder: '学部・修士・OB/OG から選ぶ', required: true }),
		),
	]);
}

/** ステップ2。学籍と連絡先。 */
export function applyStep2Modal(draftId: string, mode: ApplyModalMode): ReturnType<typeof modal> {
	return modal(encodeComponentId(APPLY_SUBMIT_STEP2_ACTION_ID, encodeStepPayload(draftId, mode)), '入部申請（2/3）', [
		modalLabel('学籍番号', modalTextInput({ customId: 'student_id', required: true, maxLength: 50 })),
		modalLabel(
			'大学用メール',
			modalTextInput({
				customId: 'email',
				required: true,
				placeholder: '*******@st.go.tuat.ac.jp',
				maxLength: 100,
			}),
		),
		modalLabel(
			'緊急連絡先（電話番号）',
			modalTextInput({ customId: 'emergency_phone', required: true, placeholder: '090-1234-5678', maxLength: 32 }),
		),
		modalLabel(
			'保険加入の有無',
			modalStringSelect({ customId: 'insurance', options: INSURANCE_OPTIONS, placeholder: '選ぶ', required: true }),
			'大学外での活動時に必要になります',
		),
		modalLabel(
			'入学年度',
			modalStringSelect({
				customId: 'enrolled_year',
				options: enrolledYearOptions(),
				placeholder: '西暦を選ぶ',
				required: true,
			}),
		),
	]);
}

/** ステップ3。備考と同意（代理申請では同意を取らない）。 */
export function applyStep3Modal(draftId: string, mode: ApplyModalMode): ReturnType<typeof modal> {
	const components = [
		modalLabel('その他（任意）', modalTextInput({ customId: 'note', placeholder: '伝えておきたいこと等', maxLength: 500 })),
	];
	if (mode === 'self') {
		components.push(
			modalLabel(
				'個人情報の取り扱いに同意する（はい/いいえ）',
				modalTextInput({ customId: 'consent', required: true, placeholder: 'はい', maxLength: 10 }),
			),
		);
	}
	return modal(encodeComponentId(APPLY_SUBMIT_STEP3_ACTION_ID, encodeStepPayload(draftId, mode)), '入部申請（3/3）', components);
}

export function applyModal(state: ApplyModalState): ReturnType<typeof modal> {
	return applyStep1Modal(state);
}

function reply(body: string): Reply {
	return { kind: 'reply', components: [container([text(truncate(body))]), separator()] };
}

function nextStepReply(next: 2 | 3, draftId: string, mode: ApplyModalMode): Reply {
	const actionId = next === 2 ? APPLY_OPEN_STEP2_ACTION_ID : APPLY_OPEN_STEP3_ACTION_ID;
	const label = next === 2 ? '次へ（2/3）' : '次へ（3/3）';
	const body =
		next === 2
			? 'ステップ 1/3 を受け付けた。続けて学籍番号と連絡先を入れてくれ。'
			: 'ステップ 2/3 を受け付けた。最後に備考と同意を入れてくれ。';
	const payload = encodeStepPayload(draftId, mode);
	return {
		kind: 'reply',
		components: [
			container([
				text(body),
				actionRow([
					textButton(encodeComponentId(actionId, payload), label, ButtonStyle.Primary),
					textButton(encodeComponentId(APPLY_CANCEL_ACTION_ID, payload), 'キャンセル', ButtonStyle.Secondary),
				]),
			]),
		],
	};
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

const step1Input = z.object({
	id: z.string().min(1),
	full_name: z.string().trim().min(1).max(100),
	furigana: z.string().trim().min(1).max(100),
	gender: oneOf(GENDERS, '性別の選択肢が不正'),
	department: oneOf(DEPARTMENTS, '学科の選択肢が不正'),
	grade: oneOf(GRADES, '学年の選択肢が不正'),
});

const step2Input = z.object({
	id: z.string().min(1),
	student_id: z.string().trim().min(1).max(50),
	email: z
		.string()
		.trim()
		.max(100)
		.refine((value) => EMAIL_PATTERN.test(value), 'メールアドレスの形式が不正'),
	emergency_phone: z
		.string()
		.trim()
		.refine((value) => PHONE_PATTERN.test(value), '電話番号の形式が不正'),
	insurance: oneOf(INSURANCES, '保険加入の選択肢が不正'),
	enrolled_year: z.coerce.number().int().min(2000).max(2100),
});

const step3Input = z.object({
	id: z.string().min(1),
	note: optionalText(500),
	consent: z.preprocess(blankToUndefined, z.string().trim().max(10).optional()),
});

function consented(value: string | undefined): boolean {
	if (value === undefined) return false;
	return ['はい', 'yes', 'true', '同意'].includes(value.toLowerCase());
}

/** `apply_drafts` の JSON を型に戻す。形が違えば捨てる。 */
function draftDataOf(draft: ApplyDraft): ApplyDraftData | null {
	const data = draft.data as Partial<ApplyDraftData>;
	if (typeof data.user !== 'string' || (data.mode !== 'self' && data.mode !== 'proxy')) return null;
	if (typeof data.fullName !== 'string' || typeof data.grade !== 'number') return null;
	return data as ApplyDraftData;
}

/** 下書きが無いときの共通の返事（期限切れ・別の申請・リセットのどれか）。 */
function staleDraftReply(): Reply {
	return reply(
		'この申請フォームは使えなくなった（15分の期限切れ・新しい申請の開始・リセットのいずれか）。もう一度 `/member apply` からやり直してくれ。',
	);
}

/** 下書きの状態に応じた返事。開いているなら null。 */
function draftStatusReply(status: ApplyDraftStatus): Reply | null {
	switch (status) {
		case 'submitted':
			return reply('この申請はすでに送信済み。管理者の承認を待ってくれ（二重送信はしない）。');
		case 'superseded':
			return reply('この申請は新しい申請に置き換わった。最新の「次へ」から続けてくれ（無ければ `/member apply` からやり直せる）。');
		case 'cancelled':
			return reply('この申請はキャンセル済み。もう一度 `/member apply` からやり直してくれ。');
		default:
			return null;
	}
}

/**
 * Discord の表示名を引く。サーバーニックネーム → グローバル表示名 → ユーザー名の順。
 * 引けなければ null（呼び出し側がフォールバックやエラーを決める）。
 */
type DisplayNameResult = { ok: true; name: string } | { ok: false; reason: 'not-in-guild' | 'error' };

async function discordDisplayName(ctx: ActionContext, userId: string): Promise<DisplayNameResult> {
	try {
		const member = await ctx.rest.getMember(ctx.guildId, userId);
		const name = (member.nick ?? member.user.global_name ?? member.user.username).trim();
		return name === '' ? { ok: false, reason: 'error' } : { ok: true, name: name.slice(0, DISPLAY_NAME_MAX) };
	} catch (error) {
		const status = (error as { status?: number }).status;
		console.error('failed to resolve display name from discord', { userId, status, error: String(error) });
		return { ok: false, reason: status === 404 ? 'not-in-guild' : 'error' };
	}
}

export const memberSubmit = defineAction({
	id: APPLY_SUBMIT_ACTION_ID,
	description: '入部申請の1ステップ目を受け付ける',
	permission: 'member',
	input: step1Input,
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

		// 本人の申請はすでに部員なら弾く。管理者の代理申請は更新も兼ねられるように通す。
		const existing = await ctx.ledger.getMember(state.user);
		if (state.mode === 'self' && existing?.status === 'active') {
			return reply('すでに部員として登録されている。内容の変更は管理者に伝えてくれ。');
		}

		const draftId = newId('ad');
		const data: ApplyDraftData = {
			user: state.user,
			mode: state.mode,
			nonce: state.nonce,
			issuedAt: state.issuedAt,
			fullName: input.full_name,
			furigana: input.furigana,
			gender: input.gender,
			department: input.department,
			grade: normalizeGrade(Number(input.grade)),
		};
		await ctx.ledger.saveApplyDraft({ id: draftId, discordId: ctx.actor.id, data, ttlMs: APPLY_MODAL_TTL_MS });
		// 同じ人が並行して始めていたら、古い「次へ」は無効にする（下書きは失効まで残して理由を返せるようにする）。
		await ctx.ledger.supersedeApplyDrafts(ctx.actor.id, draftId);
		return nextStepReply(2, draftId, state.mode);
	},
});

export const memberApplyStep2 = defineAction({
	id: APPLY_OPEN_STEP2_ACTION_ID,
	description: '入部申請の2ステップ目を開く',
	permission: 'member',
	response: 'modal',
	input: z.object({ id: z.string().min(1) }),
	async run(ctx, input) {
		const parsed = parseStepPayload(input.id);
		if (!parsed) return reply('申請フォームの情報が不正。もう一度 `/member apply` からやり直してくれ。');
		// 古いボタンを後から押されたときに、モーダルを開く前に理由を返す（下書き1回の読み取りだけ）。
		const draft = await ctx.ledger.getApplyDraft(parsed.draftId);
		if (!draft || draft.discordId !== ctx.actor.id) return staleDraftReply();
		const blocked = draftStatusReply(draft.status);
		if (blocked) return blocked;
		return { kind: 'modal', modal: applyStep2Modal(parsed.draftId, parsed.mode) };
	},
});

export const memberSubmitStep2 = defineAction({
	id: APPLY_SUBMIT_STEP2_ACTION_ID,
	description: '入部申請の2ステップ目を受け付ける',
	permission: 'member',
	input: step2Input,
	async run(ctx, input) {
		const parsed = parseStepPayload(input.id);
		if (!parsed) return reply('申請フォームの情報が不正。もう一度 `/member apply` からやり直してくれ。');

		const stored = await ctx.ledger.getApplyDraft(parsed.draftId);
		if (!stored || stored.discordId !== ctx.actor.id) return staleDraftReply();
		const blocked = draftStatusReply(stored.status);
		if (blocked) return blocked;
		const draft = draftDataOf(stored);
		if (!draft) return staleDraftReply();
		if (draft.mode !== parsed.mode) return reply('申請フォームの情報が不正。もう一度 `/member apply` からやり直してくれ。');

		const next: ApplyDraftData = {
			...draft,
			studentId: input.student_id,
			email: input.email,
			emergencyPhone: input.emergency_phone,
			insurance: input.insurance,
			enrolledYear: input.enrolled_year,
		};
		await ctx.ledger.saveApplyDraft({ id: parsed.draftId, discordId: ctx.actor.id, data: next, ttlMs: APPLY_MODAL_TTL_MS });
		return nextStepReply(3, parsed.draftId, draft.mode);
	},
});

export const memberApplyStep3 = defineAction({
	id: APPLY_OPEN_STEP3_ACTION_ID,
	description: '入部申請の3ステップ目を開く',
	permission: 'member',
	response: 'modal',
	input: z.object({ id: z.string().min(1) }),
	async run(ctx, input) {
		const parsed = parseStepPayload(input.id);
		if (!parsed) return reply('申請フォームの情報が不正。もう一度 `/member apply` からやり直してくれ。');
		const draft = await ctx.ledger.getApplyDraft(parsed.draftId);
		if (!draft || draft.discordId !== ctx.actor.id) return staleDraftReply();
		const blocked = draftStatusReply(draft.status);
		if (blocked) return blocked;
		return { kind: 'modal', modal: applyStep3Modal(parsed.draftId, parsed.mode) };
	},
});

/** 申請を承認待ちに積む。3ステップ目の送信で呼ぶ。 */
async function finalizeApply(ctx: ActionContext, draft: ApplyDraftData, note: string | undefined): Promise<ActionResult> {
	// 表示名はフォームで聞かない。本人なら interaction の実行者名にフォールバックできる。
	const resolvedName = await discordDisplayName(ctx, draft.user);
	let displayName: string;
	if (resolvedName.ok) {
		displayName = resolvedName.name;
	} else if (resolvedName.reason === 'not-in-guild') {
		// 途中でギルドを抜けた・まだ居ない。ここで止めないと台帳だけ作ってしまう。
		return reply(
			'申請の対象が MCC サーバーに居ない（退出した可能性）。サーバーに参加してから、もう一度 `/member apply` からやり直してくれ。',
		);
	} else if (draft.mode === 'self') {
		displayName = ctx.actor.name;
	} else {
		return reply('対象ユーザーの表示名を Discord から取得できなかった。時間をおいて、もう一度 `/member apply` からやり直してくれ。');
	}

	const existing = await ctx.ledger.getMember(draft.user);
	if (draft.mode === 'self' && existing?.status === 'active') {
		return reply('すでに部員として登録されている。内容の変更は管理者に伝えてくれ。');
	}

	// 本人の申請がすでに承認待ちなら、二重に積まない（平行して2件作らない）。
	if (draft.mode === 'self') {
		const open = (await ctx.ledger.listPending('open')).some((item) => (item.input as { user?: unknown }).user === draft.user);
		if (open) return reply('すでに承認待ちの申請がある。承認されるか却下されるのを待ってくれ。');
	}

	// register 側から移した二重送信防止。同じフォームの2回目以降はここで止まる。
	const claimed = await ctx.ledger.claimModalToken(draft.nonce, APPLY_MODAL_TTL_MS);
	if (!claimed) {
		return reply('この申請はすでに送信済み。二重申請はしない。もう一度 `/member apply` からやり直してくれ。');
	}

	// 選んだ学年をそのまま上書きにすると、年度更新で昇級しなくなる。入学年度から導出した
	// 学年（上限なし）と一致する学部の学年は導出に任せ、院生・OB/OG・留年だけ上書きにする。
	const settings = await ctx.ledger.getSettings();
	const derivedGrade =
		draft.enrolledYear === undefined
			? null
			: deriveGrade(draft.enrolledYear, new Date(), {
					startMonth: settings.fiscalStartMonth,
					maxGrade: Number.POSITIVE_INFINITY,
				});
	const gradeOverride = draft.grade > settings.maxGrade || draft.grade !== derivedGrade ? draft.grade : undefined;

	const profile: Record<string, string> = {
		furigana: draft.furigana,
		gender: draft.gender,
		department: draft.department,
		...(draft.email === undefined ? {} : { email: draft.email }),
		...(draft.emergencyPhone === undefined ? {} : { emergency_phone: draft.emergencyPhone }),
		...(draft.insurance === undefined ? {} : { insurance: draft.insurance }),
		...(note === undefined ? {} : { note }),
	};
	const profileLabels: Record<string, string> = {
		furigana: 'ふりがな',
		gender: '性別',
		department: '学科',
		email: 'メール',
		emergency_phone: '緊急連絡先',
		insurance: '保険',
		note: 'その他',
	};
	const profileKeys = [
		'本名',
		...(draft.studentId === undefined ? [] : ['学籍番号']),
		...Object.keys(profile).map((key) => profileLabels[key] ?? key),
	];

	const kind = existing?.status === 'active' ? '部員情報の更新申請' : '入部申請';
	// 学年が導出と違うときは、何を上書きしたのか分かるようにする。
	const gradeText =
		gradeOverride === undefined
			? `${gradeLabel(draft.grade)}（入学年度から導出）`
			: derivedGrade === null
				? `${gradeLabel(draft.grade)}（上書き）`
				: `${gradeLabel(draft.grade)}（上書き。入学年度からは${gradeLabel(derivedGrade)}）`;

	const fields: PendingField[] = [
		{ label: '申請の種類', value: kind },
		{ label: '申請者', value: `<@${draft.user}>` },
		{ label: '表示名', value: displayName },
		{ label: '入学年度', value: draft.enrolledYear === undefined ? '未指定' : `${draft.enrolledYear}年度` },
		{ label: '学年', value: gradeText, ...(gradeOverride === undefined ? {} : { emphasis: true }) },
		{ label: '個人情報', value: profileKeys.join(' / ') },
		...(draft.mode === 'proxy' ? [{ label: '代理申請', value: `<@${ctx.actor.id}>` }] : []),
	];

	const summary = [
		`${kind}: <@${draft.user}>`,
		`表示名: ${displayName}`,
		`入学年度: ${draft.enrolledYear ?? '未指定'}`,
		`学年: ${gradeLabel(draft.grade)}${gradeOverride === undefined ? '（導出どおり）' : '（上書き）'}`,
		`個人情報: ${profileKeys.join(' / ')}`,
		...(draft.mode === 'proxy' ? [`代理申請: <@${ctx.actor.id}>`] : []),
	].join('\n');

	return {
		kind: 'pending',
		actionId: REGISTER_EXECUTE_ACTION_ID,
		input: {
			user: draft.user,
			display_name: displayName,
			...(draft.enrolledYear === undefined ? {} : { enrolled_year: draft.enrolledYear }),
			...(gradeOverride === undefined ? {} : { grade: gradeOverride }),
			full_name: draft.fullName,
			...(draft.studentId === undefined ? {} : { student_id: draft.studentId }),
			profile,
			activate: true,
		},
		summary,
		fields,
	};
}

export const memberApplyCancel = defineAction({
	id: APPLY_CANCEL_ACTION_ID,
	description: '入部申請をキャンセルする',
	permission: 'member',
	input: z.object({ id: z.string().min(1) }),
	async run(ctx, input) {
		const parsed = parseStepPayload(input.id);
		if (parsed) {
			const draft = await ctx.ledger.getApplyDraft(parsed.draftId);
			// 本人の、まだ開いている下書きだけ無効にする。
			if (draft && draft.discordId === ctx.actor.id && draft.status === 'open') {
				await ctx.ledger.setApplyDraftStatus(parsed.draftId, 'cancelled');
			}
		}
		return reply('申請をキャンセルした。もう一度 `/member apply` からやり直せる。');
	},
});

export const memberSubmitStep3 = defineAction({
	id: APPLY_SUBMIT_STEP3_ACTION_ID,
	description: '入部申請の3ステップ目を受け付ける',
	permission: 'member',
	input: step3Input,
	async run(ctx, input) {
		const parsed = parseStepPayload(input.id);
		if (!parsed) return reply('申請フォームの情報が不正。もう一度 `/member apply` からやり直してくれ。');

		const stored = await ctx.ledger.getApplyDraft(parsed.draftId);
		if (!stored || stored.discordId !== ctx.actor.id) return staleDraftReply();
		const blocked = draftStatusReply(stored.status);
		if (blocked) return blocked;
		const draft = draftDataOf(stored);
		if (!draft) return staleDraftReply();
		if (draft.mode !== parsed.mode) return reply('申請フォームの情報が不正。もう一度 `/member apply` からやり直してくれ。');
		if (draft.studentId === undefined) {
			return reply('申請の下書きが途中で切れている。もう一度 `/member apply` からやり直してくれ。');
		}

		if (draft.mode === 'self' && !consented(input.consent)) {
			return reply('個人情報の取り扱いへの同意が必要。`はい` と書いて送り直してくれ。');
		}

		const result = await finalizeApply(ctx, draft, input.note);
		// 送信済みは消さずに残す（同じ「次へ」から二重送信されたときに理由を返すため。15分で失効する）。
		if (result.kind === 'pending') await ctx.ledger.setApplyDraftStatus(parsed.draftId, 'submitted');
		return result;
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
