import type { Settings } from './types';
import { storedGradeLabel } from './grade';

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
	inSync: boolean;
};

/**
 * Discord からその場で読んだロールの状態。保存しない観測値で、owned な設定とは混ぜない。
 */
export type RoleObservation = {
	actualRoleIds: readonly string[];
	/**
	 * Discord に実在するロール。渡すと、対応先が削除済みの場合を `missing-role` として扱い、
	 * 付与できないロールを missing に積まない。
	 */
	existingRoleIds?: ReadonlySet<string>;
};

/**
 * ロール同期で使う学年。在籍者（active）以外は学年なしとして扱う。
 * 表示（check）と実際の同期キュー投入で同じ条件を使うための単一の定義。
 */
export function gradeForRoleSync(member: { grade: number | null; status: string }): number | null {
	return member.status === 'active' ? member.grade : null;
}

export function diffGradeRoles(params: {
	grade: number | null;
	settings: Pick<Settings, 'gradeRoleIds'>;
	observation: RoleObservation;
}): RoleDrift {
	const { observation } = params;
	const actual = new Set(observation.actualRoleIds);
	const expectedRoleId = params.grade === null ? null : (params.settings.gradeRoleIds[params.grade] ?? null);
	const knownRoles = new Set(Object.values(params.settings.gradeRoleIds));
	const roleMissing =
		expectedRoleId !== null && observation.existingRoleIds !== undefined && !observation.existingRoleIds.has(expectedRoleId);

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

export type RoleSyncPlan = {
	add: string[];
	remove: string[];
};

/**
 * 同期キューに投入してよい差分。判定できない（`evaluable` でない）ときは空。
 * 学年不明・対応なし・対応先削除済みの人を自動で剥がさないための fail-safe。
 * 明示的な解除（登録リセット、対応の付け替え・削除）はこの計画を通らず別経路で積む。
 */
export function planRoleSync(drift: RoleDrift): RoleSyncPlan {
	if (!drift.evaluable) return { add: [], remove: [] };
	return { add: [...drift.missing], remove: [...drift.unexpected] };
}

/**
 * 対応表のうち、Discord に実在しないロールを指しているもの。
 * 設定（owned）は書き換えず、報告だけする。
 */
export function staleGradeRoles(
	mapping: Settings['gradeRoleIds'],
	existingRoleIds: ReadonlySet<string>,
): { grade: number; roleId: string }[] {
	return Object.entries(mapping)
		.map(([grade, roleId]) => ({ grade: Number(grade), roleId }))
		.filter(({ roleId }) => !existingRoleIds.has(roleId));
}

export type RoleDriftFacts = {
	/** 登録情報の学年。null なら学年不明。 */
	grade: number | null;
	/** 登録情報の状態。active 以外は学年なしとして判定される。 */
	status?: string;
};

export function describeRoleDrift(params: { userId: string; drift: RoleDrift; facts?: RoleDriftFacts }): string[] {
	const { userId, drift, facts } = params;
	const gradeText = drift.grade === null ? '学年不明' : storedGradeLabel(drift.grade);
	const expectedLabel =
		drift.blocker === 'unknown-grade'
			? facts?.status !== undefined && facts.status !== 'active'
				? '判定できません（在籍者でないため同期対象外です）'
				: '判定できません（登録情報の学年が不明です）'
			: drift.blocker === 'no-mapping'
				? '未設定（学年とロールの対応がありません）'
				: drift.blocker === 'missing-role'
					? `<@&${drift.expectedRoleId}>（Discord に存在しません）`
					: drift.expectedRoleId === null
						? '(なし)'
						: `<@&${drift.expectedRoleId}>`;

	const lines = [`**<@${userId}>** ${gradeText}`];
	if (facts) {
		const statusText = facts.status === undefined ? '' : ` / 状態: ${facts.status}`;
		lines.push(`登録情報: ${facts.grade === null ? '学年不明' : storedGradeLabel(facts.grade)}${statusText}`);
	}
	lines.push(`期待されるロール: ${expectedLabel}`);

	if (drift.blocker === 'unknown-grade') {
		lines.push('学年が決まっていないため、ずれの有無は判定できません。自動では同期しません。');
		if (facts?.status !== undefined && facts.status !== 'active') {
			lines.push('在籍者でないため同期対象外です（学年を設定しても、在籍に戻るまでは同期されません）。');
		} else {
			lines.push('ダッシュボードの部員詳細で学年を設定してください（`/member roles check` で再確認できます）。');
		}
	} else if (drift.blocker === 'no-mapping') {
		lines.push(`${gradeText}のロールが未登録なので、ずれの有無は判定できません。自動では同期しません。`);
		lines.push('ダッシュボードの「学年ロール」で対応を登録すると比較できます。');
	} else if (drift.blocker === 'missing-role') {
		lines.push('対応しているロールが Discord にありません（削除済み）。自動では同期しません。');
		lines.push('ダッシュボードの「学年とロールの対応」で別のロールに割り当て直すか、対応を削除してください。');
	} else if (drift.inSync) {
		lines.push('ずれはありません。');
	} else {
		if (drift.missing.length > 0) lines.push(`不足しているロール: ${drift.missing.map((id) => `<@&${id}>`).join(', ')}`);
		if (drift.unexpected.length > 0) lines.push(`不要なロール: ${drift.unexpected.map((id) => `<@&${id}>`).join(', ')}`);
	}

	if (drift.blocker === 'unknown-grade' && drift.unexpected.length > 0) {
		lines.push(
			`学年は不明ですが、学年ロールが付いています: ${drift.unexpected.map((id) => `<@&${id}>`).join(', ')}（自動では外しません・要確認）`,
		);
	}

	return lines;
}
