import { describe, expect, it } from 'vitest';
import { describeRoleDrift, diffGradeRoles } from './role-sync';

const settings = { gradeRoleIds: { 1: 'r1', 2: 'r2', 3: 'r3', 4: 'r4' } };
const noMapping = { gradeRoleIds: {} };
const userId = '111111111111111111';

describe('diffGradeRoles', () => {
	it('期待ロールが付いていれば同期', () => {
		const drift = diffGradeRoles({ grade: 3, settings, actualRoleIds: ['r3', 'ops'] });
		expect(drift).toMatchObject({ expectedRoleId: 'r3', missing: [], unexpected: [], evaluable: true, blocker: null, inSync: true });
	});

	it('付いていなければ missing', () => {
		const drift = diffGradeRoles({ grade: 3, settings, actualRoleIds: ['ops'] });
		expect(drift.missing).toEqual(['r3']);
		expect(drift.inSync).toBe(false);
	});

	it('他の学年ロールが付いていれば unexpected', () => {
		const drift = diffGradeRoles({ grade: 3, settings, actualRoleIds: ['r3', 'r2'] });
		expect(drift.unexpected).toEqual(['r2']);
		expect(drift.inSync).toBe(false);
	});

	it('学年不明は同期と言い切らない', () => {
		const drift = diffGradeRoles({ grade: null, settings, actualRoleIds: ['r3'] });
		expect(drift).toMatchObject({ expectedRoleId: null, evaluable: false, blocker: 'unknown-grade', inSync: false });
		// 学年は分からないが、学年ロールが付いている事実は拾う
		expect(drift.unexpected).toEqual(['r3']);
	});

	it('学年ロールのマッピング未設定は同期と言い切らない', () => {
		const drift = diffGradeRoles({ grade: 3, settings: noMapping, actualRoleIds: [] });
		expect(drift).toMatchObject({ expectedRoleId: null, evaluable: false, blocker: 'no-mapping', inSync: false });
	});

	it('マッピングに無い学年は未設定扱い', () => {
		const drift = diffGradeRoles({ grade: 5, settings, actualRoleIds: [] });
		expect(drift.blocker).toBe('no-mapping');
	});
});

describe('describeRoleDrift', () => {
	it('学年不明のときに「ずれは無い」と言わない', () => {
		const lines = describeRoleDrift({ userId, drift: diffGradeRoles({ grade: null, settings, actualRoleIds: [] }) });
		const body = lines.join('\n');
		expect(body).toContain('学年不明');
		expect(body).toContain('判定できない');
		expect(body).toContain('/member grade');
		expect(body).not.toContain('ずれは無い');
		expect(body).not.toContain('(なし)');
	});

	it('学年が決まらない理由（台帳の中身）を出す', () => {
		const lines = describeRoleDrift({
			userId,
			drift: diffGradeRoles({ grade: null, settings, actualRoleIds: [] }),
			facts: { enrolledYear: null, gradeOverride: null },
		});
		expect(lines.join('\n')).toContain('台帳: enrolled_year 未設定');
	});

	it('上書きがあるときは上書きも出す', () => {
		const lines = describeRoleDrift({
			userId,
			drift: diffGradeRoles({ grade: 4, settings, actualRoleIds: [] }),
			facts: { enrolledYear: 2024, gradeOverride: 4 },
		});
		expect(lines.join('\n')).toContain('台帳: 2024年度入学 / 上書き 4年');
	});

	it('マッピング未設定のときはその旨を出す', () => {
		const lines = describeRoleDrift({ userId, drift: diffGradeRoles({ grade: 3, settings: noMapping, actualRoleIds: [] }) });
		const body = lines.join('\n');
		expect(body).toContain('3年');
		expect(body).toContain('未設定');
		expect(body).toContain('guild_settings');
		expect(body).not.toContain('ずれは無い');
	});

	it('同期しているときは「ずれは無い」', () => {
		const lines = describeRoleDrift({ userId, drift: diffGradeRoles({ grade: 3, settings, actualRoleIds: ['r3'] }) });
		expect(lines.join('\n')).toContain('ずれは無い。');
	});

	it('ずれがあるときは内訳を出す', () => {
		const lines = describeRoleDrift({ userId, drift: diffGradeRoles({ grade: 3, settings, actualRoleIds: ['r2'] }) });
		const body = lines.join('\n');
		expect(body).toContain('付いていない: <@&r3>');
		expect(body).toContain('余分に付いている: <@&r2>');
		expect(body).not.toContain('ずれは無い');
	});

	it('学年不明でも学年ロールが付いていれば指摘する', () => {
		const lines = describeRoleDrift({ userId, drift: diffGradeRoles({ grade: null, settings, actualRoleIds: ['r2'] }) });
		expect(lines.join('\n')).toContain('学年ロールが付いている: <@&r2>');
	});
});
