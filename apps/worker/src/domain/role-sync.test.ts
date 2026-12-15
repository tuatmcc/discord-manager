import { describe, expect, it } from 'vitest';
import { describeRoleDrift, diffGradeRoles, gradeForRoleSync, planRoleSync, staleGradeRoles } from './role-sync';

const settings = { gradeRoleIds: { 1: 'r1', 2: 'r2', 3: 'r3', 4: 'r4' } };
const noMapping = { gradeRoleIds: {} };
const userId = '111111111111111111';

describe('diffGradeRoles', () => {
	it('期待ロールが付いていれば同期', () => {
		const drift = diffGradeRoles({ grade: 3, settings, observation: { actualRoleIds: ['r3', 'ops'] } });
		expect(drift).toMatchObject({ expectedRoleId: 'r3', missing: [], unexpected: [], evaluable: true, blocker: null, inSync: true });
	});

	it('付いていなければ missing', () => {
		const drift = diffGradeRoles({ grade: 3, settings, observation: { actualRoleIds: ['ops'] } });
		expect(drift.missing).toEqual(['r3']);
		expect(drift.inSync).toBe(false);
	});

	it('他の学年ロールが付いていれば unexpected', () => {
		const drift = diffGradeRoles({ grade: 3, settings, observation: { actualRoleIds: ['r3', 'r2'] } });
		expect(drift.unexpected).toEqual(['r2']);
		expect(drift.inSync).toBe(false);
	});

	it('学年不明は同期と判定しない', () => {
		const drift = diffGradeRoles({ grade: null, settings, observation: { actualRoleIds: ['r3'] } });
		expect(drift).toMatchObject({ expectedRoleId: null, evaluable: false, blocker: 'unknown-grade', inSync: false });
		expect(drift.unexpected).toEqual(['r3']);
	});

	it('学年ロールの対応が未設定なら同期と判定しない', () => {
		const drift = diffGradeRoles({ grade: 3, settings: noMapping, observation: { actualRoleIds: [] } });
		expect(drift).toMatchObject({ expectedRoleId: null, evaluable: false, blocker: 'no-mapping', inSync: false });
	});

	it('対応にない学年は未設定として扱う', () => {
		const drift = diffGradeRoles({ grade: 5, settings, observation: { actualRoleIds: [] } });
		expect(drift.blocker).toBe('no-mapping');
	});

	it('対応先のロールが Discord に無ければ、付与できないので missing に積まない', () => {
		const drift = diffGradeRoles({
			grade: 3,
			settings,
			observation: { actualRoleIds: [], existingRoleIds: new Set(['r1', 'r2', 'r4']) },
		});

		expect(drift).toMatchObject({ expectedRoleId: 'r3', blocker: 'missing-role', evaluable: false, inSync: false });
		expect(drift.missing).toEqual([]);
	});

	it('対応先のロールが実在するなら、これまでどおり missing に積む', () => {
		const drift = diffGradeRoles({
			grade: 3,
			settings,
			observation: { actualRoleIds: [], existingRoleIds: new Set(['r1', 'r2', 'r3', 'r4']) },
		});

		expect(drift).toMatchObject({ blocker: null, evaluable: true, inSync: false });
		expect(drift.missing).toEqual(['r3']);
	});
});

describe('planRoleSync', () => {
	it('判定できるときだけ missing / unexpected をキュー投入対象にする', () => {
		const drift = diffGradeRoles({ grade: 3, settings, observation: { actualRoleIds: ['r2'] } });
		expect(planRoleSync(drift)).toEqual({ add: ['r3'], remove: ['r2'] });
	});

	it('学年不明では何も積まない（既存ロールを自動で剥がさない）', () => {
		const drift = diffGradeRoles({ grade: null, settings, observation: { actualRoleIds: ['r3'] } });
		expect(drift.evaluable).toBe(false);
		expect(planRoleSync(drift)).toEqual({ add: [], remove: [] });
	});

	it('対応なしでは何も積まない', () => {
		const drift = diffGradeRoles({ grade: 3, settings: noMapping, observation: { actualRoleIds: ['r3'] } });
		expect(planRoleSync(drift)).toEqual({ add: [], remove: [] });
	});

	it('対応先が削除済みでは何も積まない', () => {
		const drift = diffGradeRoles({
			grade: 3,
			settings,
			observation: { actualRoleIds: ['r2'], existingRoleIds: new Set(['r1', 'r2', 'r4']) },
		});
		expect(drift.blocker).toBe('missing-role');
		expect(planRoleSync(drift)).toEqual({ add: [], remove: [] });
	});
});

describe('gradeForRoleSync', () => {
	it('在籍者は登録学年、非在籍者は学年なしとして扱う', () => {
		expect(gradeForRoleSync({ grade: 3, status: 'active' })).toBe(3);
		expect(gradeForRoleSync({ grade: 3, status: 'left' })).toBeNull();
		expect(gradeForRoleSync({ grade: 3, status: 'pending' })).toBeNull();
	});
});

describe('staleGradeRoles', () => {
	it('Discord に実在しないロールを指す対応だけを返す', () => {
		expect(staleGradeRoles({ 1: 'r1', 2: 'gone', 3: 'r3' }, new Set(['r1', 'r3']))).toEqual([{ grade: 2, roleId: 'gone' }]);
	});

	it('すべて実在すれば空', () => {
		expect(staleGradeRoles({ 1: 'r1' }, new Set(['r1']))).toEqual([]);
	});
});

describe('describeRoleDrift', () => {
	it('学年不明のときに「ずれはない」と言わない', () => {
		const lines = describeRoleDrift({ userId, drift: diffGradeRoles({ grade: null, settings, observation: { actualRoleIds: [] } }) });
		const body = lines.join('\n');
		expect(body).toContain('学年不明');
		expect(body).toContain('判定できません');
		expect(body).toContain('ダッシュボードの部員詳細');
		expect(body).not.toContain('ずれはありません');
		expect(body).not.toContain('(なし)');
	});

	it('学年が決まらない理由（登録情報の中身）を出す', () => {
		const lines = describeRoleDrift({
			userId,
			drift: diffGradeRoles({ grade: null, settings, observation: { actualRoleIds: [] } }),
			facts: { grade: null },
		});
		expect(lines.join('\n')).toContain('登録情報: 学年不明');
	});

	it('登録情報の学年を出す', () => {
		const lines = describeRoleDrift({
			userId,
			drift: diffGradeRoles({ grade: 4, settings, observation: { actualRoleIds: [] } }),
			facts: { grade: 4 },
		});
		expect(lines.join('\n')).toContain('登録情報: 学部4年');
	});

	it('対応未設定のときはその旨を出す', () => {
		const lines = describeRoleDrift({
			userId,
			drift: diffGradeRoles({ grade: 3, settings: noMapping, observation: { actualRoleIds: [] } }),
		});
		const body = lines.join('\n');
		expect(body).toContain('学部3年');
		expect(body).toContain('未設定');
		expect(body).toContain('対応');
		expect(body).not.toContain('ずれはありません');
	});

	it('同期しているときは「ずれはありません」', () => {
		const lines = describeRoleDrift({ userId, drift: diffGradeRoles({ grade: 3, settings, observation: { actualRoleIds: ['r3'] } }) });
		expect(lines.join('\n')).toContain('ずれはありません。');
	});

	it('ずれがあるときは内訳を出す', () => {
		const lines = describeRoleDrift({ userId, drift: diffGradeRoles({ grade: 3, settings, observation: { actualRoleIds: ['r2'] } }) });
		const body = lines.join('\n');
		expect(body).toContain('不足しているロール: <@&r3>');
		expect(body).toContain('不要なロール: <@&r2>');
		expect(body).not.toContain('ずれはありません');
	});

	it('学年不明でも学年ロールが付いていれば指摘する', () => {
		const lines = describeRoleDrift({ userId, drift: diffGradeRoles({ grade: null, settings, observation: { actualRoleIds: ['r2'] } }) });
		expect(lines.join('\n')).toContain('学年は不明ですが、学年ロールが付いています: <@&r2>');
	});

	it('対応先のロールが削除済みなら、設定し直すか解除するよう案内する', () => {
		const lines = describeRoleDrift({
			userId,
			drift: diffGradeRoles({
				grade: 3,
				settings,
				observation: { actualRoleIds: [], existingRoleIds: new Set(['r1', 'r2', 'r4']) },
			}),
		});
		const body = lines.join('\n');
		expect(body).toContain('Discord に存在しません');
		expect(body).toContain('割り当て直すか、対応を削除');
		expect(body).not.toContain('不足しているロール');
		expect(body).not.toContain('ずれはありません');
	});
});
