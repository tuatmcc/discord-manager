import { describe, expect, it } from 'vitest';
import { dateInFiscalYear, describeRolloverPlan, planRollover } from './rollover';
import type { GuildSettings, MemberView } from './types';

const settings: GuildSettings = {
	fiscalStartMonth: 4,
	maxGrade: 4,
	gradeRoleIds: { 1: 'r1', 2: 'r2', 3: 'r3', 4: 'r4' },
};

function view(partial: Partial<MemberView> & Pick<MemberView, 'discordId'>): MemberView {
	return {
		displayName: partial.discordId,
		status: 'active',
		enrolledYear: 2024,
		gradeOverride: null,
		joinedAt: null,
		approvedAt: null,
		leftAt: null,
		consentAt: null,
		source: null,
		updatedAt: 0,
		grade: null,
		gradeSource: 'derived',
		...partial,
	};
}

describe('planRollover', () => {
	it('入学年度から翌年度の学年を出す', () => {
		const plan = planRollover([view({ discordId: 'a', enrolledYear: 2024, grade: 3 })], settings, 2027);
		expect(plan.promotions).toEqual([{ discordId: 'a', from: 3, to: 4 }]);
		expect(plan.graduates).toHaveLength(0);
	});

	it('上限学年を超える人は卒業扱いにする', () => {
		const plan = planRollover([view({ discordId: 'a', enrolledYear: 2023, grade: 4 })], settings, 2027);
		expect(plan.graduates).toEqual([{ discordId: 'a', grade: 4 }]);
		expect(plan.promotions).toHaveLength(0);
	});

	it('学年の上書きはそのまま尊重する', () => {
		const plan = planRollover([view({ discordId: 'a', enrolledYear: 2024, grade: 2, gradeOverride: 2 })], settings, 2027);
		expect(plan.promotions[0]?.to).toBe(2);
	});

	it('上限を超える上書き（修士・博士・OB/OG）は自動で卒業にしない', () => {
		const plan = planRollover([view({ discordId: 'a', enrolledYear: 2025, grade: 5, gradeOverride: 5 })], settings, 2027);
		expect(plan.graduates).toHaveLength(0);
		expect(plan.promotions[0]).toEqual({ discordId: 'a', from: 5, to: 5 });
	});

	it('入学年度が無い人は学年不明として据え置く', () => {
		const plan = planRollover([view({ discordId: 'a', enrolledYear: null, grade: null })], settings, 2027);
		expect(plan.unknown).toEqual([{ discordId: 'a' }]);
		expect(plan.promotions).toHaveLength(0);
	});

	it('left の人は対象外', () => {
		const plan = planRollover([view({ discordId: 'a', status: 'left' })], settings, 2027);
		expect(plan.skipped).toBe(1);
		expect(plan.promotions).toHaveLength(0);
	});

	it('ロールの付け替え件数は設定済みの対応だけ数える', () => {
		const withRoles = planRollover([view({ discordId: 'a', enrolledYear: 2024, grade: 3 })], settings, 2027);
		expect(withRoles.roleChanges).toBe(2); // 3年を外す + 4年を付ける
		const noRoles = planRollover([view({ discordId: 'a', enrolledYear: 2024, grade: 3 })], { ...settings, gradeRoleIds: {} }, 2027);
		expect(noRoles.roleChanges).toBe(0);
	});

	it('要約に内訳と卒業が並ぶ', () => {
		const plan = planRollover(
			[view({ discordId: 'a', enrolledYear: 2024, grade: 3 }), view({ discordId: 'b', enrolledYear: 2023, grade: 4 })],
			settings,
			2027,
		);
		const body = describeRolloverPlan(plan, settings.maxGrade);
		expect(body).toContain('2027年度');
		expect(body).toContain('在籍継続: 1 名');
		expect(body).toContain('卒業（4年 超）: 1 名');
		expect(body).toContain('3年 → 4年: 1 名');
	});

	it('対象年度の基準日はその年度の内側', () => {
		const at = dateInFiscalYear(2027);
		expect(at.getUTCFullYear()).toBe(2027);
	});
});
