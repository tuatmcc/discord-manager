import type { GradeRoleSetResult, ResetCounts } from '../guild-store/contract';
import type {
	Member,
	MemberStatus,
	NewMember,
	ProfileField,
	ProfileFields,
	GuildSettings,
	PromotionCampaign,
	PromotionTarget,
	YearRecord,
} from '../domain/types';
import { DEFAULT_FISCAL_START_MONTH } from '../domain/grade';
import { isPromotionTarget, nextPromotionGrade, promotionNote } from '../domain/promotion';
import type { SqlDatabase } from './sql';

type MemberRow = {
	discord_id: string;
	display_name: string;
	username: string | null;
	status: string;
	grade: number | null;
	joined_at: number | null;
	approved_at: number | null;
	left_at: number | null;
	consent_at: number | null;
	source: string | null;
	updated_at: number;
};

type ProfileRow = { field_key: string; value: string | null; updated_at: number };

type YearRow = {
	discord_id: string;
	fiscal_year: number;
	grade: number | null;
	status: string;
	note: string | null;
	recorded_at: number;
};

function toMember(row: MemberRow): Member {
	return {
		discordId: row.discord_id,
		displayName: row.display_name,
		username: row.username,
		status: row.status as MemberStatus,
		grade: row.grade,
		joinedAt: row.joined_at,
		approvedAt: row.approved_at,
		leftAt: row.left_at,
		consentAt: row.consent_at,
		source: row.source,
		updatedAt: row.updated_at,
	};
}

function toYearRecord(row: YearRow): YearRecord {
	return {
		discordId: row.discord_id,
		fiscalYear: row.fiscal_year,
		grade: row.grade,
		status: row.status as MemberStatus,
		note: row.note,
		recordedAt: row.recorded_at,
	};
}

type MemberFilter = { status?: string; grade?: number };

function memberFilter(filter: MemberFilter) {
	const clauses: string[] = [];
	const params: unknown[] = [];
	if (filter.status) {
		clauses.push('status = ?');
		params.push(filter.status);
	}
	if (filter.grade !== undefined) {
		clauses.push('grade = ?');
		params.push(filter.grade);
	}
	const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
	return { where, params };
}

export function listMembers(db: SqlDatabase, filter: MemberFilter = {}): Member[] {
	const { where, params } = memberFilter(filter);
	return db
		.exec<MemberRow>(`SELECT * FROM members ${where} ORDER BY grade NULLS LAST, display_name`, ...params)
		.toArray()
		.map(toMember);
}

export function listDashboardMembers(db: SqlDatabase, filter: MemberFilter = {}) {
	const { where, params } = memberFilter(filter);
	return db
		.exec<MemberRow & { full_name: string | null; department: string | null }>(
			`SELECT m.*, name.value AS full_name, dept.value AS department FROM members m
			LEFT JOIN member_profile_fields name ON name.discord_id = m.discord_id AND name.field_key = 'full_name'
			LEFT JOIN member_profile_fields dept ON dept.discord_id = m.discord_id AND dept.field_key = 'department'
			${where} ORDER BY grade NULLS LAST, display_name`,
			...params,
		)
		.toArray()
		.map((row) => ({ ...toMember(row), fullName: row.full_name, department: row.department }));
}

export function getMember(db: SqlDatabase, discordId: string): Member | null {
	const row = db.exec<MemberRow>('SELECT * FROM members WHERE discord_id = ?', discordId).toArray()[0];
	return row ? toMember(row) : null;
}

/**
 * `grade` は undefined なら既存値を残し、null を渡すと「学年不明」にする。
 */
export function upsertMember(db: SqlDatabase, input: NewMember, now: number = Date.now()): Member {
	return db.transactionSync(() => {
		const existing = getMember(db, input.discordId);
		const status = input.status ?? existing?.status ?? 'pending';
		const approvedAt = status === 'active' ? (existing?.approvedAt ?? now) : (existing?.approvedAt ?? null);

		db.exec(
			`INSERT INTO members (
				discord_id, display_name, username, status, grade,
				joined_at, approved_at, left_at, consent_at, source, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(discord_id) DO UPDATE SET
				display_name = excluded.display_name,
				username     = CASE WHEN ? THEN excluded.username ELSE members.username END,
				status       = excluded.status,
				grade        = CASE WHEN ? THEN excluded.grade ELSE members.grade END,
				joined_at    = COALESCE(members.joined_at, excluded.joined_at),
				approved_at  = excluded.approved_at,
				left_at      = CASE
					WHEN excluded.status = 'left' THEN COALESCE(members.left_at, excluded.left_at)
					WHEN excluded.status = 'active' THEN NULL
					ELSE members.left_at
				END,
				consent_at   = COALESCE(excluded.consent_at, members.consent_at),
				source       = COALESCE(excluded.source, members.source),
				updated_at   = excluded.updated_at`,
			input.discordId,
			input.displayName,
			input.username ?? null,
			status,
			input.grade ?? null,
			input.joinedAt ?? existing?.joinedAt ?? now,
			approvedAt,
			status === 'left' ? now : null,
			input.consentAt ?? null,
			input.source ?? null,
			now,
			input.username === undefined ? 0 : 1,
			input.grade === undefined ? 0 : 1,
		);

		for (const [key, value] of Object.entries(input.profile ?? {})) {
			setProfileField(db, input.discordId, key, value, now);
		}

		const member = getMember(db, input.discordId);
		if (!member) throw new Error('member upsert failed');
		return member;
	});
}

/** Discord から取得したユーザー名だけを更新し、登録上の表示名は維持する。 */
export function setMemberUsername(db: SqlDatabase, discordId: string, username: string, now: number = Date.now()): void {
	db.exec('UPDATE members SET username = ?, updated_at = ? WHERE discord_id = ? AND username IS NOT ?', username, now, discordId, username);
}

/** Discord サーバーからいなくなった部員を脱退にする。すでに脱退なら脱退日は変えない。 */
export function markMemberLeft(db: SqlDatabase, discordId: string, now: number = Date.now()): void {
	db.exec(
		`UPDATE members SET status = 'left', left_at = COALESCE(left_at, ?), updated_at = ?
		 WHERE discord_id = ? AND status = 'active'`,
		now,
		now,
		discordId,
	);
}

/** 脱退していた部員がサーバーに戻ってきたら在籍に戻す。 */
export function markMemberPresent(db: SqlDatabase, discordId: string, now: number = Date.now()): void {
	db.exec(
		`UPDATE members SET status = 'active', left_at = NULL, approved_at = COALESCE(approved_at, ?), updated_at = ?
		 WHERE discord_id = ? AND status = 'left'`,
		now,
		now,
		discordId,
	);
}

export function setMemberGrade(db: SqlDatabase, discordId: string, grade: number | null, now: number = Date.now()): Member | null {
	db.exec('UPDATE members SET grade = ?, updated_at = ? WHERE discord_id = ?', grade, now, discordId);
	return getMember(db, discordId);
}

export function getProfileFields(db: SqlDatabase, discordId: string): ProfileField[] {
	return db
		.exec<ProfileRow>('SELECT field_key, value, updated_at FROM member_profile_fields WHERE discord_id = ? ORDER BY field_key', discordId)
		.toArray()
		.map((row) => ({ key: row.field_key, value: row.value, updatedAt: row.updated_at }));
}

export function getProfile(db: SqlDatabase, discordId: string): ProfileFields {
	const fields: ProfileFields = {};
	for (const field of getProfileFields(db, discordId)) fields[field.key] = field.value;
	return fields;
}

export function setProfileField(db: SqlDatabase, discordId: string, key: string, value: string | null, now: number = Date.now()): void {
	if (value === null) {
		db.exec('DELETE FROM member_profile_fields WHERE discord_id = ? AND field_key = ?', discordId, key);
		return;
	}
	db.exec(
		`INSERT INTO member_profile_fields (discord_id, field_key, value, updated_at) VALUES (?, ?, ?, ?)
		 ON CONFLICT(discord_id, field_key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
		discordId,
		key,
		value,
		now,
	);
}

export const SETTINGS_KEYS = {
	fiscalStartMonth: 'fiscal.start_month',
	gradeRolePrefix: 'grade.role.',
	approvalChannel: 'pending.approval_channel',
	/** 入部申請だけを送っていた頃のキー。設定を失わないように読むだけ残す。 */
	legacyApplyApprovalChannel: 'apply.approval_channel',
} as const;

export function defaultSettings(): GuildSettings {
	return { fiscalStartMonth: DEFAULT_FISCAL_START_MONTH, gradeRoleIds: {}, approvalChannelId: null };
}

export function readSettings(db: SqlDatabase): GuildSettings {
	const settings = defaultSettings();
	const rows = db.exec<{ key: string; value: string }>('SELECT key, value FROM guild_settings').toArray();
	const channelId = channelIdFrom(rows, SETTINGS_KEYS.approvalChannel) ?? channelIdFrom(rows, SETTINGS_KEYS.legacyApplyApprovalChannel);
	settings.approvalChannelId = channelId;

	for (const row of rows) {
		if (row.key === SETTINGS_KEYS.fiscalStartMonth) {
			const month = Number(row.value);
			if (Number.isInteger(month) && month >= 1 && month <= 12) settings.fiscalStartMonth = month;
			continue;
		}
		if (row.key.startsWith(SETTINGS_KEYS.gradeRolePrefix)) {
			const grade = Number(row.key.slice(SETTINGS_KEYS.gradeRolePrefix.length));
			if (Number.isInteger(grade) && grade > 0) settings.gradeRoleIds[grade] = row.value;
		}
	}

	return settings;
}

function channelIdFrom(rows: { key: string; value: string }[], key: string): string | null {
	const row = rows.find((candidate) => candidate.key === key);
	return row !== undefined && /^\d{17,20}$/.test(row.value) ? row.value : null;
}

export function writeSetting(db: SqlDatabase, key: string, value: string, now: number = Date.now()): void {
	db.exec(
		`INSERT INTO guild_settings (key, value, updated_at) VALUES (?, ?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
		key,
		value,
		now,
	);
}

export function clearSetting(db: SqlDatabase, key: string): void {
	db.exec('DELETE FROM guild_settings WHERE key = ?', key);
}

export function setGradeRole(db: SqlDatabase, grade: number, roleId: string, now: number = Date.now()): GradeRoleSetResult {
	const settings = readSettings(db);
	for (const [key, value] of Object.entries(settings.gradeRoleIds)) {
		const otherGrade = Number(key);
		if (otherGrade !== grade && value === roleId) return { settings, conflictGrade: otherGrade };
	}

	writeSetting(db, `${SETTINGS_KEYS.gradeRolePrefix}${grade}`, roleId, now);
	return { settings: readSettings(db), conflictGrade: null };
}

export function clearGradeRole(db: SqlDatabase, grade: number): void {
	const rows = db.exec<{ key: string }>('SELECT key FROM guild_settings').toArray();
	for (const { key } of rows) {
		if (!key.startsWith(SETTINGS_KEYS.gradeRolePrefix)) continue;
		if (Number(key.slice(SETTINGS_KEYS.gradeRolePrefix.length)) !== grade) continue;
		clearSetting(db, key);
	}
}

export function listYearRecords(db: SqlDatabase, fiscalYear: number): YearRecord[] {
	return db
		.exec<YearRow>('SELECT * FROM member_year_records WHERE fiscal_year = ? ORDER BY grade NULLS LAST, discord_id', fiscalYear)
		.toArray()
		.map(toYearRecord);
}

export function getMemberHistory(db: SqlDatabase, discordId: string): YearRecord[] {
	return db
		.exec<YearRow>('SELECT * FROM member_year_records WHERE discord_id = ? ORDER BY fiscal_year DESC', discordId)
		.toArray()
		.map(toYearRecord);
}

export function upsertYearRecord(db: SqlDatabase, record: YearRecord, now: number = Date.now()): void {
	db.exec(
		`INSERT INTO member_year_records (discord_id, fiscal_year, grade, status, note, recorded_at)
		 VALUES (?, ?, ?, ?, ?, ?)
		 ON CONFLICT(discord_id, fiscal_year) DO UPDATE SET
			grade = excluded.grade,
			status = excluded.status,
			note = COALESCE(excluded.note, member_year_records.note),
			recorded_at = excluded.recorded_at`,
		record.discordId,
		record.fiscalYear,
		record.grade,
		record.status,
		record.note,
		record.recordedAt || now,
	);
}

function countRows(db: SqlDatabase, query: string, ...bindings: unknown[]): number {
	return Number(db.exec<{ count: number }>(query, ...bindings).toArray()[0]?.count ?? 0);
}

function pendingIdsFor(db: SqlDatabase, discordId: string): string[] {
	const rows = db
		.exec<{ id: string; requested_by: string; input_json: string }>(
			"SELECT id, requested_by, input_json FROM pending_actions WHERE state = 'open'",
		)
		.toArray();
	return rows
		.filter((row) => {
			if (row.requested_by === discordId) return true;
			let parsed: { user?: unknown };
			try {
				parsed = JSON.parse(row.input_json) as { user?: unknown };
			} catch (error) {
				throw new Error(`承認待ち ${row.id} の入力を読み取れません: ${error instanceof Error ? error.message : String(error)}`);
			}
			return parsed.user === discordId;
		})
		.map((row) => row.id);
}

export function resetStats(db: SqlDatabase, discordId: string): ResetCounts {
	return countResetRows(db, discordId, pendingIdsFor(db, discordId).length);
}

function countResetRows(db: SqlDatabase, discordId: string, pending: number): ResetCounts {
	return {
		profileFields: countRows(db, 'SELECT COUNT(*) AS count FROM member_profile_fields WHERE discord_id = ?', discordId),
		yearRecords: countRows(db, 'SELECT COUNT(*) AS count FROM member_year_records WHERE discord_id = ?', discordId),
		pending,
		promotionTargets: countRows(db, 'SELECT COUNT(*) AS count FROM promotion_targets WHERE discord_id = ?', discordId),
		queuedRoles: countRows(db, "SELECT COUNT(*) AS count FROM role_jobs WHERE discord_id = ? AND state = 'queued'", discordId),
	};
}

export function resetMember(db: SqlDatabase, discordId: string): ResetCounts {
	return db.transactionSync(() => {
		const pendingIds = pendingIdsFor(db, discordId);
		const counts = countResetRows(db, discordId, pendingIds.length);

		db.exec('DELETE FROM member_profile_fields WHERE discord_id = ?', discordId);
		db.exec('DELETE FROM member_year_records WHERE discord_id = ?', discordId);
		db.exec('DELETE FROM promotion_targets WHERE discord_id = ?', discordId);
		db.exec('DELETE FROM members WHERE discord_id = ?', discordId);
		for (const id of pendingIds) db.exec('DELETE FROM pending_actions WHERE id = ?', id);
		db.exec("DELETE FROM role_jobs WHERE discord_id = ? AND state = 'queued'", discordId);

		return counts;
	});
}

type PromotionCampaignRow = {
	fiscal_year: number;
	started_at: number;
	deadline_at: number;
	closed_at: number | null;
	origin: string | null;
};

type PromotionTargetRow = {
	fiscal_year: number;
	discord_id: string;
	grade_from: number | null;
	dm_state: string;
	dm_error: string | null;
	answered_at: number | null;
	choice: string | null;
	note: string | null;
	grade_to: number | null;
};

function toPromotionCampaign(row: PromotionCampaignRow): PromotionCampaign {
	return {
		fiscalYear: row.fiscal_year,
		startedAt: row.started_at,
		deadlineAt: row.deadline_at,
		closedAt: row.closed_at,
		origin: row.origin,
	};
}

function toPromotionTarget(row: PromotionTargetRow): PromotionTarget {
	return {
		fiscalYear: row.fiscal_year,
		discordId: row.discord_id,
		gradeFrom: row.grade_from,
		dmState: row.dm_state as PromotionTarget['dmState'],
		dmError: row.dm_error,
		answeredAt: row.answered_at,
		choice: row.choice as PromotionTarget['choice'],
		note: row.note,
		gradeTo: row.grade_to,
	};
}

export function getPromotionCampaign(db: SqlDatabase, fiscalYear: number): PromotionCampaign | null {
	const row = db.exec<PromotionCampaignRow>('SELECT * FROM promotion_campaigns WHERE fiscal_year = ?', fiscalYear).toArray()[0];
	return row ? toPromotionCampaign(row) : null;
}

export function getOpenPromotionCampaign(db: SqlDatabase): PromotionCampaign | null {
	const row = db
		.exec<PromotionCampaignRow>('SELECT * FROM promotion_campaigns WHERE closed_at IS NULL ORDER BY fiscal_year DESC LIMIT 1')
		.toArray()[0];
	return row ? toPromotionCampaign(row) : null;
}

/**
 * open なキャンペーンは常に1つだけ（別年度のものが実行中なら作らない）。
 * 作成と同時に対象者の学年を機械的に進め、履歴を残す。
 */
export function startPromotionCampaign(
	db: SqlDatabase,
	input: { fiscalYear: number; startedAt: number; deadlineAt: number; origin: string | null },
): { created: boolean; campaign: PromotionCampaign; targets: PromotionTarget[] } {
	const open = getOpenPromotionCampaign(db);
	if (open) return { created: false, campaign: open, targets: listPromotionTargets(db, open.fiscalYear) };

	const existing = getPromotionCampaign(db, input.fiscalYear);
	if (existing) return { created: false, campaign: existing, targets: listPromotionTargets(db, input.fiscalYear) };

	return db.transactionSync(() => {
		createPromotionCampaign(db, {
			fiscalYear: input.fiscalYear,
			startedAt: input.startedAt,
			deadlineAt: input.deadlineAt,
			closedAt: null,
			origin: input.origin,
		});

		const advanced = listMembers(db, { status: 'active' }).flatMap((member) => {
			if (!isPromotionTarget(member.grade)) return [];
			const gradeTo = nextPromotionGrade(member.grade);
			if (gradeTo === null) return [];
			setMemberGrade(db, member.discordId, gradeTo);
			upsertYearRecord(db, {
				discordId: member.discordId,
				fiscalYear: input.fiscalYear,
				grade: gradeTo,
				status: member.status,
				note: promotionNote(member.grade, gradeTo),
				recordedAt: input.startedAt,
			});
			return [{ discordId: member.discordId, gradeFrom: member.grade, gradeTo, choice: 'auto' as const, answeredAt: input.startedAt }];
		});
		addPromotionTargets(db, input.fiscalYear, advanced);

		const campaign = getPromotionCampaign(db, input.fiscalYear);
		if (!campaign) throw new Error('promotion campaign create failed');
		return { created: true, campaign, targets: listPromotionTargets(db, input.fiscalYear) };
	});
}

export function createPromotionCampaign(db: SqlDatabase, campaign: PromotionCampaign): void {
	db.exec(
		`INSERT INTO promotion_campaigns (fiscal_year, started_at, deadline_at, closed_at, origin) VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT(fiscal_year) DO UPDATE SET
			started_at = excluded.started_at,
			deadline_at = excluded.deadline_at,
			closed_at = NULL,
			origin = excluded.origin`,
		campaign.fiscalYear,
		campaign.startedAt,
		campaign.deadlineAt,
		campaign.closedAt,
		campaign.origin,
	);
}

export function addPromotionTargets(
	db: SqlDatabase,
	fiscalYear: number,
	targets: readonly {
		discordId: string;
		gradeFrom: number | null;
		gradeTo?: number | null;
		choice?: PromotionTarget['choice'];
		answeredAt?: number | null;
	}[],
): void {
	for (const target of targets) {
		db.exec(
			`INSERT INTO promotion_targets (fiscal_year, discord_id, grade_from, grade_to, dm_state, answered_at, choice)
			 VALUES (?, ?, ?, ?, 'pending', ?, ?)
			 ON CONFLICT(fiscal_year, discord_id) DO NOTHING`,
			fiscalYear,
			target.discordId,
			target.gradeFrom,
			target.gradeTo ?? null,
			target.answeredAt ?? null,
			target.choice ?? null,
		);
	}
}

export function listPromotionTargets(db: SqlDatabase, fiscalYear: number): PromotionTarget[] {
	return db
		.exec<PromotionTargetRow>(
			'SELECT * FROM promotion_targets WHERE fiscal_year = ? ORDER BY grade_from NULLS LAST, discord_id',
			fiscalYear,
		)
		.toArray()
		.map(toPromotionTarget);
}

export function getPromotionTarget(db: SqlDatabase, fiscalYear: number, discordId: string): PromotionTarget | null {
	const row = db
		.exec<PromotionTargetRow>('SELECT * FROM promotion_targets WHERE fiscal_year = ? AND discord_id = ?', fiscalYear, discordId)
		.toArray()[0];
	return row ? toPromotionTarget(row) : null;
}

export function markPromotionDm(
	db: SqlDatabase,
	fiscalYear: number,
	discordId: string,
	state: 'sent' | 'failed',
	error: string | null = null,
): void {
	db.exec(
		'UPDATE promotion_targets SET dm_state = ?, dm_error = ? WHERE fiscal_year = ? AND discord_id = ?',
		state,
		error,
		fiscalYear,
		discordId,
	);
}

export function promotionUnreachableReportedAt(db: SqlDatabase, fiscalYear: number): number | null {
	const row = db
		.exec<{ unreachable_reported_at: number | null }>(
			'SELECT unreachable_reported_at FROM promotion_campaigns WHERE fiscal_year = ?',
			fiscalYear,
		)
		.toArray()[0];
	return row?.unreachable_reported_at ?? null;
}

export function markPromotionUnreachableReported(db: SqlDatabase, fiscalYear: number, now: number = Date.now()): void {
	db.exec('UPDATE promotion_campaigns SET unreachable_reported_at = ? WHERE fiscal_year = ?', now, fiscalYear);
}

export function closePromotionCampaign(db: SqlDatabase, fiscalYear: number, now: number = Date.now()): number {
	const unanswered = db
		.exec<{ discord_id: string }>('SELECT discord_id FROM promotion_targets WHERE fiscal_year = ? AND answered_at IS NULL', fiscalYear)
		.toArray();
	for (const row of unanswered) {
		db.exec(
			`UPDATE promotion_targets SET answered_at = ?, choice = 'unanswered', note = NULL, grade_to = grade_from
			 WHERE fiscal_year = ? AND discord_id = ? AND answered_at IS NULL`,
			now,
			fiscalYear,
			row.discord_id,
		);
	}
	db.exec('UPDATE promotion_campaigns SET closed_at = ? WHERE fiscal_year = ?', now, fiscalYear);
	return unanswered.length;
}
