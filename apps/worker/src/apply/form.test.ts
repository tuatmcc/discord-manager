import { describe, expect, it } from 'vitest';
import { applyFormSchema, buildApplyPending, DEPARTMENT_OPTIONS, GENDER_OPTIONS, profileFromForm } from './form';

const valid = {
	full_name: '岡図 太郎',
	furigana: 'おかず たろう',
	gender: '男性',
	department: DEPARTMENT_OPTIONS[0]?.value ?? '',
	grade: '2',
	student_id: '1234567',
	email: 'okazu@st.go.tuat.ac.jp',
	emergency_phone: '090-1234-5678',
	insurance: '有',
	note: '',
	consent: true,
};

describe('入部フォームの検証', () => {
	it('正しい入力は通る', () => {
		expect(applyFormSchema.safeParse(valid).success).toBe(true);
	});

	it('同意が無ければ通さない', () => {
		const parsed = applyFormSchema.safeParse({ ...valid, consent: false });
		expect(parsed.success).toBe(false);
	});

	it('学年は選択肢（1〜6,10）だけ', () => {
		for (const grade of ['1', '4', '5', '6', '10']) {
			expect(applyFormSchema.safeParse({ ...valid, grade }).success).toBe(true);
		}
		for (const grade of ['7', '9', '11', 'abc', '']) {
			expect(applyFormSchema.safeParse({ ...valid, grade }).success).toBe(false);
		}
	});

	it('性別・学科・保険は選択肢だけ', () => {
		expect(applyFormSchema.safeParse({ ...valid, gender: GENDER_OPTIONS[1]?.value }).success).toBe(true);
		expect(applyFormSchema.safeParse({ ...valid, gender: '回答しない' }).success).toBe(false);
		expect(applyFormSchema.safeParse({ ...valid, department: 'その他' }).success).toBe(false);
		expect(applyFormSchema.safeParse({ ...valid, insurance: 'たぶん' }).success).toBe(false);
	});

	it('メールと電話の形式を見る', () => {
		expect(applyFormSchema.safeParse({ ...valid, email: 'not-an-email' }).success).toBe(false);
		expect(applyFormSchema.safeParse({ ...valid, emergency_phone: 'abc' }).success).toBe(false);
	});
});

describe('承認待ちの組み立て', () => {
	const form = applyFormSchema.parse(valid);

	it('個人情報は profile にだけ入れ、表示には出さない', () => {
		const pending = buildApplyPending({
			user: '111111111111111111',
			displayName: 'OKAZU',
			username: 'okazu',
			grade: 2,
			profile: profileFromForm(form),
			updating: false,
		});
		expect(pending.actionId).toBe('member.register.execute');
		expect(pending.input).toMatchObject({
			user: '111111111111111111',
			display_name: 'OKAZU',
			username: 'okazu',
			grade: 2,
			activate: true,
		});
		expect(pending.input).not.toHaveProperty('full_name');
		expect(pending.input).not.toHaveProperty('student_id');
		const profile = pending.input.profile as Record<string, string>;
		expect(profile.full_name).toBe('岡図 太郎');
		expect(profile.student_id).toBe('1234567');
		expect(profile.email).toBe('okazu@st.go.tuat.ac.jp');
		expect(pending.summary).not.toContain('岡図');
		expect(pending.summary).not.toContain('1234567');
		expect(pending.summary).not.toContain('okazu@');
		expect(pending.summary).not.toContain('個人情報');
		expect(JSON.stringify(pending.fields)).not.toContain('岡図');
		expect(pending.fields.some((field) => field.label === '個人情報')).toBe(false);
	});

	it('空の任意項目は保存しない', () => {
		const profile = profileFromForm(form);
		expect(profile.note).toBeUndefined();
		expect(Object.keys(profile)).not.toContain('note');
	});

	it('部員の更新申請は種類を変える', () => {
		const pending = buildApplyPending({ user: '1', displayName: 'OKAZU', grade: 5, profile: profileFromForm(form), updating: true });
		expect(pending.summary).toContain('部員情報の更新申請');
		expect(pending.fields[0]?.value).toBe('部員情報の更新申請');
	});

	it('個人情報はフォームの並び順で input に入る', () => {
		const profile = profileFromForm(form);
		expect(Object.keys(profile).slice(0, 3)).toEqual(['full_name', 'furigana', 'gender']);
	});
});
