import type { GuildSettings } from './types';
import { gradeLabel } from './grade';

export type RoleDriftBlocker = 'unknown-grade' | 'no-mapping' | 'missing-role';

export type RoleDrift = {
	grade: number | null;
	/** 登録情報から期待される学年ロール。学年が不明、または対応が未設定なら null。 */
	expectedRoleId: string | null;
	missing: string[];
	unexpected: string[];
	/** 学年が分かり、期待ロールが決まっているか。false のとき inSync は意味を持たない。 */
	evaluable: boolean;
	/** 判定できない理由。判定できるなら null。 */
	blocker: RoleDriftBlocker | null;
	/** ずれがないと判定できるか。判定できないときは常に false。 */
	inSync: boolean;
};

export function diffGradeRoles(params: {
	grade: number | null;
	settings: Pick<GuildSettings, 'gradeRoleIds'>;
	actualRoleIds: readonly string[];
	/**
	 * Discord に実在するロール。渡すと、対応先が削除済みの場合を `missing-role` として扱い、
	 * 付与できないロールを missing に積まない。
	 */
	existingRoleIds?: ReadonlySet<string>;
}): RoleDrift {
	const actual = new Set(params.actualRoleIds);
	const expectedRoleId = params.grade === null ? null : (params.settings.gradeRoleIds[params.grade] ?? null);
	const knownRoles = new Set(Object.values(params.settings.gradeRoleIds));
	const roleMissing = expectedRoleId !== null && params.existingRoleIds !== undefined && !params.existingRoleIds.has(expectedRoleId);

	const missing = !roleMissing && expectedRoleId !== null && !actual.has(expectedRoleId) ? [expectedRoleId] : [];
	const unexpected = [...knownRoles].filter((roleId) => roleId !== expectedRoleId && actual.has(roleId));

	const blocker: RoleDriftBlocker | null =
		params.grade === null ? 'unknown-grade' : expectedRoleId === null ? 'no-mapping' : roleMissing ? 'missing-role' : null;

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
	const gradeText = drift.grade === null ? '学年不明' : gradeLabel(drift.grade);
	const expectedLabel =
		drift.blocker === 'unknown-grade'
			? '判定できません（登録情報の学年が不明です）'
			: drift.blocker === 'no-mapping'
				? '未設定（学年とロールの対応がありません）'
				: drift.blocker === 'missing-role'
					? `<@&${drift.expectedRoleId}>（Discord に存在しません）`
					: drift.expectedRoleId === null
						? '(なし)'
						: `<@&${drift.expectedRoleId}>`;

	const lines = [`**<@${userId}>** ${gradeText}`];
	if (facts) {
		lines.push(`登録情報: ${facts.grade === null ? '学年不明' : gradeLabel(facts.grade)}`);
	}
	lines.push(`期待されるロール: ${expectedLabel}`);

	if (drift.blocker === 'unknown-grade') {
		lines.push('学年が決まっていないため、ずれの有無は判定できません。');
		lines.push('ダッシュボードの部員詳細で学年を設定してください（`/member roles check` で再確認できます）。');
	} else if (drift.blocker === 'no-mapping') {
		lines.push(`${gradeText}のロールが未登録なので、ずれの有無は判定できません。`);
		lines.push('ダッシュボードの「学年ロール」で対応を登録すると比較できます。');
	} else if (drift.blocker === 'missing-role') {
		lines.push('対応しているロールが Discord にありません（削除済み）。');
		lines.push('ダッシュボードの「学年とロールの対応」で設定し直すか、「全員を再同期」で対応を解除してください。');
	} else if (drift.inSync) {
		lines.push('ずれはありません。');
	} else {
		if (drift.missing.length > 0) lines.push(`不足しているロール: ${drift.missing.map((id) => `<@&${id}>`).join(', ')}`);
		if (drift.unexpected.length > 0) lines.push(`不要なロール: ${drift.unexpected.map((id) => `<@&${id}>`).join(', ')}`);
	}

	if (drift.blocker === 'unknown-grade' && drift.unexpected.length > 0) {
		lines.push(`学年は不明ですが、学年ロールが付いています: ${drift.unexpected.map((id) => `<@&${id}>`).join(', ')}（要確認）`);
	}

	return lines;
}
