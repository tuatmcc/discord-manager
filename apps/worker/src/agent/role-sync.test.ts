import { describe, expect, it } from 'vitest';
import { diffGradeRoles } from './role-sync';

const settings = { gradeRoleIds: { 1: 'r1', 2: 'r2', 3: 'r3' } };

describe('diffGradeRoles', () => {
	it('ズレが無ければ inSync', () => {
		expect(diffGradeRoles({ grade: 2, settings, actualRoleIds: ['r2', 'staff'] })).toEqual({
			grade: 2,
			expectedRoleId: 'r2',
			missing: [],
			unexpected: [],
			inSync: true,
		});
	});

	it('付いていないロールを missing に出す', () => {
		const drift = diffGradeRoles({ grade: 2, settings, actualRoleIds: [] });
		expect(drift.missing).toEqual(['r2']);
		expect(drift.inSync).toBe(false);
	});

	it('古い学年ロールが残っていれば unexpected に出す', () => {
		const drift = diffGradeRoles({ grade: 3, settings, actualRoleIds: ['r2', 'r3'] });
		expect(drift.unexpected).toEqual(['r2']);
		expect(drift.inSync).toBe(false);
	});

	it('学年ロール以外は無視する', () => {
		const drift = diffGradeRoles({ grade: 1, settings, actualRoleIds: ['r1', 'admin', 'ob'] });
		expect(drift.inSync).toBe(true);
	});

	it('学年が不明なら期待ロールは null で、学年ロールが付いていれば unexpected', () => {
		const drift = diffGradeRoles({ grade: null, settings, actualRoleIds: ['r1'] });
		expect(drift.expectedRoleId).toBeNull();
		expect(drift.unexpected).toEqual(['r1']);
	});

	it('マッピングが無い学年なら expected は null', () => {
		const drift = diffGradeRoles({ grade: 4, settings, actualRoleIds: [] });
		expect(drift.expectedRoleId).toBeNull();
		expect(drift.inSync).toBe(true);
	});
});
