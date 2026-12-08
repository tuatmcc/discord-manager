import type { GuildSettings } from './types';

export type RoleDrift = {
	grade: number | null;
	/** 台帳から期待される学年ロール。学年が不明なら null。 */
	expectedRoleId: string | null;
	/** 付いていない期待ロール。 */
	missing: string[];
	/** 付いているが台帳と合わない学年ロール（重複付与や上げ忘れ）。 */
	unexpected: string[];
	inSync: boolean;
};

/**
 * 台帳（学年）と実際の Discord ロールのずれを求める。
 *
 * 学年ロール以外（運営ロールなど）は関与しない。`settings.gradeRoleIds` に登録した
 * ロールだけを対象にする。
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

	return {
		grade: params.grade,
		expectedRoleId,
		missing,
		unexpected,
		inSync: missing.length === 0 && unexpected.length === 0,
	};
}
