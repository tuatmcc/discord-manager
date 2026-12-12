import { describe, expect, it } from 'vitest';
import {
	conflictingGrade,
	gradeRoleAssignments,
	gradeRoleOptions,
	gradeRoleRowGrades,
	gradeRoleStatus,
	gradeRolesSignature,
	roleLabel,
} from './grade-roles';

const roles = [
	{ id: 'r1', name: '学部1年ロール' },
	{ id: 'r2', name: '学部2年ロール' },
	{ id: 'r3', name: '学部3年ロール' },
];

describe('gradeRoleAssignments', () => {
	it('ロールごとに、そのロールを使っている学年をまとめる', () => {
		const assignments = gradeRoleAssignments({ 1: 'r1', 2: 'r2', 3: 'r1' });

		expect(assignments.get('r1')).toEqual([1, 3]);
		expect(assignments.get('r2')).toEqual([2]);
	});

	it('未設定（空文字）は対応として数えない', () => {
		expect(gradeRoleAssignments({ 1: '', 2: 'r2' })).toEqual(new Map([['r2', [2]]]));
	});
});

describe('conflictingGrade', () => {
	it('別の学年が同じロールを使っていれば、その学年を返す', () => {
		const assignments = gradeRoleAssignments({ 1: 'r1', 3: 'r1' });

		expect(conflictingGrade(assignments, 'r1', 3)).toBe(1);
	});

	it('同じ学年だけなら重複にしない', () => {
		const assignments = gradeRoleAssignments({ 2: 'r2' });

		expect(conflictingGrade(assignments, 'r2', 2)).toBeNull();
	});

	it('どの学年にも割り当てられていなければ重複にしない', () => {
		expect(conflictingGrade(gradeRoleAssignments({}), 'r1', 1)).toBeNull();
	});
});

describe('gradeRolesSignature', () => {
	it('並び順が違っても同じ指紋になる', () => {
		expect(gradeRolesSignature({ 2: 'r2', 1: 'r1' })).toBe(gradeRolesSignature({ 1: 'r1', 2: 'r2' }));
	});

	it('未設定は指紋に含めない', () => {
		expect(gradeRolesSignature({ 1: 'r1', 2: '' })).toBe('1:r1');
	});

	it('対応が無ければ空文字', () => {
		expect(gradeRolesSignature({})).toBe('');
	});
});

describe('gradeRoleRowGrades', () => {
	it('画面から割り当てられる学年を常に出す', () => {
		expect(gradeRoleRowGrades({})).toEqual([1, 2, 3, 4, 5, 6, 10]);
	});

	it('登録情報に残った対応の学年を足して昇順に並べる', () => {
		expect(gradeRoleRowGrades({ 7: 'r7', 9: 'r9' })).toEqual([1, 2, 3, 4, 5, 6, 7, 9, 10]);
	});

	it('未設定や範囲外の学年は足さない', () => {
		expect(gradeRoleRowGrades({ 0: 'r0', 7: '', 100: 'r100' })).toEqual([1, 2, 3, 4, 5, 6, 10]);
	});
});

describe('gradeRoleOptions', () => {
	it('未設定と、どの学年にも使われていないロールを出す', () => {
		const options = gradeRoleOptions({ grade: 1, currentRoleId: '', gradeRoleIds: {}, roles });

		expect(options).toEqual([
			{ value: '', label: '（未設定）' },
			{ value: 'r1', label: '学部1年ロール' },
			{ value: 'r2', label: '学部2年ロール' },
			{ value: 'r3', label: '学部3年ロール' },
		]);
	});

	it('別の学年が使っているロールは選択肢に出さない', () => {
		const options = gradeRoleOptions({ grade: 2, currentRoleId: '', gradeRoleIds: { 1: 'r1' }, roles });

		expect(options.map((option) => option.value)).toEqual(['', 'r2', 'r3']);
	});

	it('いま選ばれているロールは、重複していても選択肢に残す', () => {
		const options = gradeRoleOptions({ grade: 2, currentRoleId: 'r1', gradeRoleIds: { 1: 'r1' }, roles });

		expect(options.map((option) => option.value)).toEqual(['', 'r1', 'r2', 'r3']);
	});

	it('サーバーのロール一覧にない対応も、いまの値として出す', () => {
		const options = gradeRoleOptions({ grade: 2, currentRoleId: 'gone', gradeRoleIds: { 2: 'gone' }, roles });

		expect(options).toContainEqual({ value: 'gone', label: 'gone' });
	});

	it('画面から割り当てられない学年は、未設定といまの値だけを出す', () => {
		const options = gradeRoleOptions({ grade: 7, currentRoleId: 'r7', gradeRoleIds: { 7: 'r7' }, roles });

		expect(options).toEqual([
			{ value: '', label: '（未設定）' },
			{ value: 'r7', label: 'r7' },
		]);
	});
});

describe('gradeRoleStatus', () => {
	it('未設定なら「未設定」', () => {
		expect(gradeRoleStatus({ grade: 1, roleId: '', gradeRoleIds: {}, roles })).toEqual({ text: '未設定', duplicate: false });
	});

	it('ロール名を出し、重複していなければエラーにしない', () => {
		expect(gradeRoleStatus({ grade: 1, roleId: 'r1', gradeRoleIds: { 1: 'r1' }, roles })).toEqual({
			text: '学部1年ロール',
			duplicate: false,
		});
	});

	it('別の学年と同じロールなら、相手の学年つきで重複として出す', () => {
		expect(gradeRoleStatus({ grade: 3, roleId: 'r1', gradeRoleIds: { 1: 'r1', 3: 'r1' }, roles })).toEqual({
			text: '学部1年ロール（学部1年と重複）',
			duplicate: true,
		});
	});

	it('ロール一覧に無ければ ID のまま出す', () => {
		expect(gradeRoleStatus({ grade: 1, roleId: 'gone', gradeRoleIds: { 1: 'gone' }, roles })).toEqual({
			text: 'gone',
			duplicate: false,
		});
	});
});

describe('roleLabel', () => {
	it('見つかれば名前、無ければ ID、一覧が無ければ ID', () => {
		expect(roleLabel(roles, 'r2')).toBe('学部2年ロール');
		expect(roleLabel(roles, 'gone')).toBe('gone');
		expect(roleLabel(null, 'gone')).toBe('gone');
	});
});
