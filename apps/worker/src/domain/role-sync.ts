import type { GuildSettings } from './types';

export type RoleDriftBlocker = 'unknown-grade' | 'no-mapping';

export type RoleDrift = {
	grade: number | null;
	/** 登録情報から期待される学年ロール。学年が不明、またはマッピング未設定なら null。 */
	expectedRoleId: string | null;
	missing: string[];
	unexpected: string[];
	/** 学年が分かり、期待ロールが決まっているか。false のとき inSync は意味を持たない。 */
	evaluable: boolean;
	/** 判定できない理由。判定できるなら null。 */
	blocker: RoleDriftBlocker | null;
	/** ずれが無いと言い切れるか。判定できないときは常に false。 */
	inSync: boolean;
};

export function diffGradeRoles(params: {
	grade: number | null;
	settings: Pick<GuildSettings, 'gradeRoleIds'>;
	actualRoleIds: readonly string[];
}): RoleDrift {
	const actual = new Set(params.actualRoleIds);
	const expectedRoleId = params.grade === null ? null : (params.settings.gradeRoleIds[params.grade] ?? null);
	const knownRoles = new Set(Object.values(params.settings.gradeRoleIds));

	const missing = expectedRoleId !== null && !actual.has(expectedRoleId) ? [expectedRoleId] : [];
	const unexpected = [...knownRoles].filter((roleId) => roleId !== expectedRoleId && actual.has(roleId));

	const blocker: RoleDriftBlocker | null = params.grade === null ? 'unknown-grade' : expectedRoleId === null ? 'no-mapping' : null;

	return {
		grade: params.grade,
		expectedRoleId,
		missing,
		unexpected,
		evaluable: blocker === null,
		blocker,
		inSync: blocker === null && missing.length === 0 && unexpected.length === 0,
	};
}

export type RoleDriftFacts = {
	/** 登録情報の学年。null なら学年不明。 */
	grade: number | null;
};

export function describeRoleDrift(params: { userId: string; drift: RoleDrift; facts?: RoleDriftFacts }): string[] {
	const { userId, drift, facts } = params;
	const gradeLabel = drift.grade === null ? '学年不明' : `${drift.grade}年`;
	const expectedLabel =
		drift.blocker === 'unknown-grade'
			? '判定できない（登録情報の学年が不明）'
			: drift.blocker === 'no-mapping'
				? '未設定（学年→ロールのマッピングが無い）'
				: drift.expectedRoleId === null
					? '(なし)'
					: `<@&${drift.expectedRoleId}>`;

	const lines = [`**<@${userId}>** ${gradeLabel}`];
	if (facts) {
		lines.push(`登録情報: ${facts.grade === null ? '学年不明' : `${facts.grade}年`}`);
	}
	lines.push(`期待ロール: ${expectedLabel}`);

	if (drift.blocker === 'unknown-grade') {
		lines.push('学年が決まっていないので、ずれの有無は判定できない。');
		lines.push('ダッシュボードの部員詳細で学年を設定してくれ（`/member roles check` で再確認できる）。');
	} else if (drift.blocker === 'no-mapping') {
		lines.push(`${drift.grade}年 のロールが guild_settings に未登録なので、ずれの有無は判定できない。`);
		lines.push('ダッシュボードの「学年ロール」で対応を登録すれば比較できる。');
	} else if (drift.inSync) {
		lines.push('ずれは無い。');
	} else {
		if (drift.missing.length > 0) lines.push(`付いていない: ${drift.missing.map((id) => `<@&${id}>`).join(', ')}`);
		if (drift.unexpected.length > 0) lines.push(`余分に付いている: ${drift.unexpected.map((id) => `<@&${id}>`).join(', ')}`);
	}

	if (drift.blocker === 'unknown-grade' && drift.unexpected.length > 0) {
		lines.push(`学年ロールが付いている: ${drift.unexpected.map((id) => `<@&${id}>`).join(', ')}（登録情報の学年が不明なので要確認）`);
	}

	return lines;
}
