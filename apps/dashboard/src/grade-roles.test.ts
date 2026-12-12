import { describe, expect, it } from 'vitest';
import {
	conflictingGrade,
	gradeRoleAssignments,
	gradeRoleChangeConflict,
	gradeRoleIdsAfter,
	gradeRoleOptions,
	gradeRoleRowGrades,
	gradeRolesSignature,
	roleLabel,
	roleLabelWithAvailability,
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
	it('未設定と、すべてのロールを出す', () => {
		const options = gradeRoleOptions({ grade: 1, currentRoleId: '', roles });

		expect(options).toEqual([
			{ value: '', label: '（未設定）' },
			{ value: 'r1', label: '学部1年ロール' },
			{ value: 'r2', label: '学部2年ロール' },
			{ value: 'r3', label: '学部3年ロール' },
		]);
	});

	it('他の学年が使っているロールも選択肢に出す', () => {
		const options = gradeRoleOptions({ grade: 2, currentRoleId: '', roles });

		expect(options.map((option) => option.value)).toEqual(['', 'r1', 'r2', 'r3']);
	});

	it('サーバーのロール一覧にない対応も、利用できないロールとして出す', () => {
		const options = gradeRoleOptions({ grade: 2, currentRoleId: 'gone', roles });

		expect(options).toContainEqual({ value: 'gone', label: '利用できないロール（gone）' });
	});

	it('画面から割り当てられない学年は、未設定といまの値だけを出す', () => {
		const options = gradeRoleOptions({ grade: 7, currentRoleId: 'r7', roles });

		expect(options).toEqual([
			{ value: '', label: '（未設定）' },
			{ value: 'r7', label: '利用できないロール（r7）' },
		]);
	});

	it('割り当てられない学年でも、一覧にあるロールなら名前を出す', () => {
		const options = gradeRoleOptions({ grade: 7, currentRoleId: 'r2', roles });

		expect(options).toEqual([
			{ value: '', label: '（未設定）' },
			{ value: 'r2', label: '学部2年ロール' },
		]);
	});
});

describe('gradeRoleIdsAfter', () => {
	it('変更を重ね、未設定は対応から消す', () => {
		expect(
			gradeRoleIdsAfter({ 1: 'r1', 2: 'r2' }, [
				{ grade: 1, roleId: 'r3' },
				{ grade: 2, roleId: '' },
			]),
		).toEqual({
			1: 'r3',
		});
	});

	it('渡された対応を書き換えない', () => {
		const saved = { 1: 'r1' };
		gradeRoleIdsAfter(saved, [{ grade: 1, roleId: 'r2' }]);
		expect(saved).toEqual({ 1: 'r1' });
	});
});

describe('gradeRoleChangeConflict', () => {
	it('変更後の学年どうしが同じロールなら、その組を返す', () => {
		expect(
			gradeRoleChangeConflict({}, [
				{ grade: 1, roleId: 'r1' },
				{ grade: 2, roleId: 'r1' },
			]),
		).toEqual({
			grade: 1,
			roleId: 'r1',
			otherGrade: 2,
		});
	});

	it('変更していない学年が使っているロールを選んだら、その学年を返す', () => {
		expect(gradeRoleChangeConflict({ 1: 'r1' }, [{ grade: 2, roleId: 'r1' }])).toEqual({
			grade: 2,
			roleId: 'r1',
			otherGrade: 1,
		});
	});

	it('ロールを入れ替えるだけなら重複にしない', () => {
		expect(
			gradeRoleChangeConflict({ 1: 'r1', 2: 'r2' }, [
				{ grade: 1, roleId: 'r2' },
				{ grade: 2, roleId: 'r1' },
			]),
		).toBeNull();
	});

	it('変更していない学年どうしの重複は対象にしない', () => {
		expect(gradeRoleChangeConflict({ 1: 'r1', 2: 'r1' }, [{ grade: 3, roleId: 'r3' }])).toBeNull();
	});

	it('未設定に変える学年は重複にしない', () => {
		expect(gradeRoleChangeConflict({ 1: 'r1' }, [{ grade: 2, roleId: '' }])).toBeNull();
	});
});

describe('roleLabel', () => {
	it('見つかれば名前、無ければ ID、一覧が無ければ ID', () => {
		expect(roleLabel(roles, 'r2')).toBe('学部2年ロール');
		expect(roleLabel(roles, 'gone')).toBe('gone');
		expect(roleLabel(null, 'gone')).toBe('gone');
	});
});

describe('roleLabelWithAvailability', () => {
	it('一覧にあるロールは名前、無いロールは利用できないと分かる形で出す', () => {
		expect(roleLabelWithAvailability(roles, 'r2')).toBe('学部2年ロール');
		expect(roleLabelWithAvailability(roles, 'gone')).toBe('利用できないロール（gone）');
		expect(roleLabelWithAvailability(null, 'gone')).toBe('gone');
	});
});
