import { deriveGrade } from './grade';
import type { GuildSettings, MemberView } from './types';

/**
 * 年度の切り替え計画。
 *
 * 学年は入学年度から導出しているので、年度が変われば自動的に上がる。人間が決める必要が
 * あるのは「上限学年を超えた人を卒業にするか」なので、そこだけ計画として出す。
 */
export type RolloverPlan = {
	targetYear: number;
	/** 翌年度も在籍する（学年が上がる / 留年で据え置き）人。 */
	promotions: { discordId: string; from: number | null; to: number }[];
	/** 上限学年を超えるので卒業扱いにする人。 */
	graduates: { discordId: string; grade: number | null }[];
	/** 入学年度も上書きも無く、学年が決まらない人。 */
	unknown: { discordId: string }[];
	/** 既に left で対象外の人。 */
	skipped: number;
	/** 学年ロールの付け替えが発生する件数（対応が設定済みのものだけ）。 */
	roleChanges: number;
};

/** 対象年度の途中（5月1日 JST）を基準日にする。年度の頭で判定するため。 */
export function dateInFiscalYear(fiscalYear: number): Date {
	// UTC 5/1 0:00 は JST 5/1 9:00。どのみち年度の内側なので境界を跨がない。
	return new Date(Date.UTC(fiscalYear, 4, 1));
}

export function planRollover(members: readonly MemberView[], settings: GuildSettings, targetYear: number): RolloverPlan {
	const plan: RolloverPlan = { targetYear, promotions: [], graduates: [], unknown: [], skipped: 0, roleChanges: 0 };
	const at = dateInFiscalYear(targetYear);

	for (const member of members) {
		if (member.status === 'left') {
			plan.skipped += 1;
			continue;
		}

		// 導出値は maxGrade で頭打ちになるので、卒業判定のために上限なしで計算する。
		const to =
			member.gradeOverride !== null
				? member.gradeOverride
				: deriveGrade(member.enrolledYear, at, {
						startMonth: settings.fiscalStartMonth,
						maxGrade: Number.POSITIVE_INFINITY,
					});

		if (to === null) {
			plan.unknown.push({ discordId: member.discordId });
			continue;
		}

		// 上書きは人間が決めた学年（院生・留年・OB/OG など）なので、年度更新で自動的に卒業させない。
		if (member.gradeOverride === null && to > settings.maxGrade) {
			plan.graduates.push({ discordId: member.discordId, grade: member.grade });
		} else {
			plan.promotions.push({ discordId: member.discordId, from: member.grade, to });
			if (member.grade !== to && member.grade !== null && settings.gradeRoleIds[member.grade]) plan.roleChanges += 1;
			if (member.grade !== to && settings.gradeRoleIds[to]) plan.roleChanges += 1;
		}
	}

	return plan;
}

/** 承認前に見せる要約。数字が合わないと危険なので、内訳を全部出す。 */
export function describeRolloverPlan(plan: RolloverPlan, maxGrade: number): string {
	const lines = [`**${plan.targetYear}年度の学年更新（dry-run）**`];
	lines.push(`- 在籍継続: ${plan.promotions.length} 名`);
	const changed = plan.promotions.filter((p) => p.from !== p.to);
	if (changed.length > 0) {
		const counts = new Map<string, number>();
		for (const p of changed) {
			const key = `${p.from === null ? '学年不明' : `${p.from}年`} → ${p.to}年`;
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}
		for (const [key, count] of [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ja'))) {
			lines.push(`  - ${key}: ${count} 名`);
		}
	}
	lines.push(`- 卒業（${maxGrade}年 超）: ${plan.graduates.length} 名`);
	if (plan.graduates.length > 0) {
		lines.push(
			`  - ${plan.graduates
				.slice(0, 10)
				.map((g) => `<@${g.discordId}>`)
				.join(', ')}${plan.graduates.length > 10 ? ' …' : ''}`,
		);
	}
	if (plan.unknown.length > 0) {
		lines.push(`- 学年不明（据え置き）: ${plan.unknown.length} 名`);
	}
	if (plan.skipped > 0) lines.push(`- 対象外（すでに left）: ${plan.skipped} 名`);
	lines.push(`- 学年ロールの付け替え: ${plan.roleChanges} 件`);
	return lines.join('\n');
}
