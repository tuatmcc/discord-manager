import { z } from 'zod';
import { assertAssignableGrade, GRADE_OPTIONS, gradeLabel } from '../domain/grade';
import { REGISTER_EXECUTE_ACTION_ID } from '../domain/apply';
import type { PendingField } from '../domain/types';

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

const GENDERS = GENDER_OPTIONS.map((option) => option.value);
const DEPARTMENTS = DEPARTMENT_OPTIONS.map((option) => option.value);
const INSURANCES = INSURANCE_OPTIONS.map((option) => option.value);
const GRADES = GRADE_OPTIONS.map((option) => option.value);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^[0-9+\-() ]{8,20}$/;

function oneOf(values: readonly string[], message: string) {
	return z.string().refine((value) => values.includes(value), message);
}

function blankToUndefined(value: unknown): unknown {
	return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

const optionalText = (max: number) => z.preprocess(blankToUndefined, z.string().trim().min(1).max(max).optional());

/** Web フォームの送信内容。項目名は登録情報の profile キーに合わせる。 */
export const applyFormSchema = z.object({
	full_name: z.string().trim().min(1).max(100),
	furigana: z.string().trim().min(1).max(100),
	gender: oneOf(GENDERS, '性別の選択肢が正しくありません'),
	department: oneOf(DEPARTMENTS, '学科の選択肢が正しくありません'),
	grade: oneOf(GRADES, '学年の選択肢が正しくありません'),
	student_id: z.string().trim().min(1).max(50),
	email: z
		.string()
		.trim()
		.max(100)
		.refine((value) => EMAIL_PATTERN.test(value), 'メールアドレスの形式が正しくありません'),
	emergency_phone: z
		.string()
		.trim()
		.refine((value) => PHONE_PATTERN.test(value), '電話番号の形式が正しくありません'),
	insurance: oneOf(INSURANCES, '保険加入の選択肢が正しくありません'),
	note: optionalText(500),
	consent: z.literal(true, { message: '個人情報の取り扱いへの同意が必要です' }),
});

export type ApplyForm = z.infer<typeof applyFormSchema>;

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

const PROFILE_ORDER = [
	'full_name',
	'furigana',
	'gender',
	'department',
	'student_id',
	'email',
	'emergency_phone',
	'insurance',
	'note',
] as const;

export function profileFromForm(form: ApplyForm): Record<string, string> {
	const profile: Record<string, string> = {};
	for (const key of PROFILE_ORDER) {
		const value = form[key];
		if (typeof value === 'string' && value.trim() !== '') profile[key] = value;
	}
	return profile;
}

export function profileKeys(profile: Record<string, string>): string[] {
	return Object.keys(profile)
		.sort((a, b) => PROFILE_ORDER.indexOf(a as (typeof PROFILE_ORDER)[number]) - PROFILE_ORDER.indexOf(b as (typeof PROFILE_ORDER)[number]))
		.map((key) => {
			const label = PROFILE_LABELS[key];
			if (label === undefined) throw new Error(`個人情報の項目 ${key} の表示名がありません`);
			return label;
		});
}

export const DISPLAY_NAME_MAX = 100;

export function buildApplyPending(params: {
	user: string;
	displayName: string;
	username?: string;
	grade: number;
	profile: Record<string, string>;
	updating: boolean;
}): {
	actionId: string;
	input: Record<string, unknown>;
	summary: string;
	fields: PendingField[];
} {
	const { profile } = params;
	const grade = assertAssignableGrade(params.grade);
	const kind = params.updating ? '部員情報の更新申請' : '入部申請';
	const keys = profileKeys(profile);
	const gradeText = gradeLabel(grade);

	const fields: PendingField[] = [
		{ label: '申請の種類', value: kind },
		{ label: '申請者', value: `<@${params.user}>` },
		{ label: '表示名', value: params.displayName },
		{ label: '学年', value: gradeText },
		{ label: '個人情報', value: keys.join(' / ') },
	];

	return {
		actionId: REGISTER_EXECUTE_ACTION_ID,
		input: {
			user: params.user,
			display_name: params.displayName,
			...(params.username === undefined ? {} : { username: params.username }),
			grade,
			...(profile.full_name === undefined ? {} : { full_name: profile.full_name }),
			...(profile.student_id === undefined ? {} : { student_id: profile.student_id }),
			profile,
			activate: true,
		},
		summary: [`${kind}: <@${params.user}>`, `表示名: ${params.displayName}`, `学年: ${gradeText}`, `個人情報: ${keys.join(' / ')}`].join(
			'\n',
		),
		fields,
	};
}
