import type { GuildSettings } from './types';

/** ずれを判定できない理由。 */
export type RoleDriftBlocker = 'unknown-grade' | 'no-mapping';

export type RoleDrift = {
	grade: number | null;
	/** 台帳から期待される学年ロール。学年が不明、またはマッピング未設定なら null。 */
	expectedRoleId: string | null;
	/** 付いていない期待ロール。 */
	missing: string[];
	/** 付いているが台帳と合わない学年ロール（重複付与や上げ忘れ）。 */
	unexpected: string[];
	/** 学年が分かり、期待ロールが決まっているか。false のとき inSync は意味を持たない。 */
	evaluable: boolean;
	/** 判定できない理由。判定できるなら null。 */
	blocker: RoleDriftBlocker | null;
	/** ずれが無いと言い切れるか。判定できないときは常に false。 */
	inSync: boolean;
};

/**
 * 台帳（学年）と実際の Discord ロールのずれを求める。
 *
 * 学年ロール以外（運営ロールなど）は関与しない。`settings.gradeRoleIds` に登録した
 * ロールだけを対象にする。
 *
 * 学年が不明、またはその学年のロールが未登録のときは「判定できない」として
 * `blocker` を返す。ここを `inSync: true` にすると「学年不明なのにずれは無い」という
 * 矛盾した表示になるので、判定不能と同期は必ず区別する。
 */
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

/**
 * `/member roles` の本文を組み立てる。
 *
 * 「学年不明」「期待ロール:(なし)」「ずれは無い」が並ぶと矛盾して見えるので、
 * 判定できないときは理由と直し方を出す。
 */
export type RoleDriftFacts = {
	/** 台帳の入学年度。null なら未設定。 */
	enrolledYear: number | null;
	/** 学年の上書き。null なら未設定。 */
	gradeOverride: number | null;
};

export function describeRoleDrift(params: { userId: string; drift: RoleDrift; facts?: RoleDriftFacts }): string[] {
	const { userId, drift, facts } = params;
	const gradeLabel = drift.grade === null ? '学年不明' : `${drift.grade}年`;
	const expectedLabel =
		drift.blocker === 'unknown-grade'
			? '判定できない（台帳の学年が不明）'
			: drift.blocker === 'no-mapping'
				? '未設定（学年→ロールのマッピングが無い）'
				: drift.expectedRoleId === null
					? '(なし)'
					: `<@&${drift.expectedRoleId}>`;

	const lines = [`**<@${userId}>** ${gradeLabel}`];
	// なぜ学年が決まらないのかが、この1行で分かるようにする。
	if (facts) {
		const enrolled = facts.enrolledYear === null ? 'enrolled_year 未設定' : `${facts.enrolledYear}年度入学`;
		const override = facts.gradeOverride === null ? '' : ` / 上書き ${facts.gradeOverride}年`;
		lines.push(`台帳: ${enrolled}${override}`);
	}
	lines.push(`期待ロール: ${expectedLabel}`);

	if (drift.blocker === 'unknown-grade') {
		lines.push('学年が決まっていないので、ずれの有無は判定できない。');
		lines.push('`/member register` で enrolled_year を入れるか、grade を上書きしてくれ（`/member roles check` で再確認できる）。');
	} else if (drift.blocker === 'no-mapping') {
		lines.push(`${drift.grade}年 のロールが guild_settings に未登録なので、ずれの有無は判定できない。`);
		lines.push('`/member roles set grade:N role:@…` で対応を登録すれば比較できる。');
	} else if (drift.inSync) {
		lines.push('ずれは無い。');
	} else {
		if (drift.missing.length > 0) lines.push(`付いていない: ${drift.missing.map((id) => `<@&${id}>`).join(', ')}`);
		if (drift.unexpected.length > 0) lines.push(`余分に付いている: ${drift.unexpected.map((id) => `<@&${id}>`).join(', ')}`);
	}

	// 学年が不明でも、学年ロールが付いていること自体は事実なので出す。
	if (drift.blocker === 'unknown-grade' && drift.unexpected.length > 0) {
		lines.push(`学年ロールが付いている: ${drift.unexpected.map((id) => `<@&${id}>`).join(', ')}（台帳の学年が不明なので要確認）`);
	}

	return lines;
}
