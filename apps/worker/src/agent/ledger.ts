import type {
	ApplyDraft,
	ApplyDraftStatus,
	Member,
	MemberStatus,
	NewMember,
	ProfileField,
	ProfileFields,
	GuildSettings,
	YearRecord,
} from './types';
import { DEFAULT_FISCAL_START_MONTH, DEFAULT_MAX_GRADE } from './grade';
import type { SqlDatabase } from './sql';

type MemberRow = {
	discord_id: string;
	display_name: string;
	status: string;
	enrolled_year: number | null;
	grade_override: number | null;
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
		status: row.status as MemberStatus,
		enrolledYear: row.enrolled_year,
		gradeOverride: row.grade_override,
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

// --- 台帳 ---

export function listMembers(db: SqlDatabase, filter: { status?: string; enrolledYear?: number } = {}): Member[] {
	const clauses: string[] = [];
	const params: unknown[] = [];
	if (filter.status) {
		clauses.push('status = ?');
		params.push(filter.status);
	}
	if (filter.enrolledYear !== undefined) {
		clauses.push('enrolled_year = ?');
		params.push(filter.enrolledYear);
	}
	const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
	return db
		.exec<MemberRow>(`SELECT * FROM members ${where} ORDER BY enrolled_year DESC NULLS LAST, display_name`, ...params)
		.toArray()
		.map(toMember);
}

export function getMember(db: SqlDatabase, discordId: string): Member | null {
	const row = db.exec<MemberRow>('SELECT * FROM members WHERE discord_id = ?', discordId).toArray()[0];
	return row ? toMember(row) : null;
}

/**
 * 台帳を登録・更新する。
 *
 * `gradeOverride` は undefined なら既存値を残し、null を渡すと解除する。
 */
export function upsertMember(db: SqlDatabase, input: NewMember, now: number = Date.now()): Member {
	const existing = getMember(db, input.discordId);
	const status = input.status ?? existing?.status ?? 'pending';
	const approvedAt = status === 'active' ? (existing?.approvedAt ?? now) : (existing?.approvedAt ?? null);

	db.exec(
		`INSERT INTO members (
			discord_id, display_name, status, enrolled_year, grade_override,
			joined_at, approved_at, left_at, consent_at, source, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(discord_id) DO UPDATE SET
			display_name   = excluded.display_name,
			status         = excluded.status,
			enrolled_year  = COALESCE(excluded.enrolled_year, members.enrolled_year),
			grade_override = CASE WHEN ? THEN excluded.grade_override ELSE members.grade_override END,
			joined_at      = COALESCE(members.joined_at, excluded.joined_at),
			approved_at    = excluded.approved_at,
			left_at        = CASE WHEN excluded.status = 'left' THEN ? ELSE members.left_at END,
			consent_at     = COALESCE(excluded.consent_at, members.consent_at),
			source         = COALESCE(excluded.source, members.source),
			updated_at     = excluded.updated_at`,
		input.discordId,
		input.displayName,
		status,
		input.enrolledYear ?? null,
		input.gradeOverride ?? null,
		input.joinedAt ?? existing?.joinedAt ?? now,
		approvedAt,
		status === 'left' ? now : null,
		input.consentAt ?? null,
		input.source ?? null,
		now,
		input.gradeOverride === undefined ? 0 : 1,
		now,
	);

	for (const [key, value] of Object.entries(input.profile ?? {})) {
		setProfileField(db, input.discordId, key, value, now);
	}

	const member = getMember(db, input.discordId);
	if (!member) throw new Error('member upsert failed');
	return member;
}

export function setMemberStatus(db: SqlDatabase, discordId: string, status: MemberStatus, now: number = Date.now()): Member | null {
	const approvedAt = status === 'active' ? now : null;
	const leftAt = status === 'left' ? now : null;
	db.exec(
		`UPDATE members SET status = ?, approved_at = COALESCE(?, approved_at), left_at = COALESCE(?, left_at), updated_at = ?
		 WHERE discord_id = ?`,
		status,
		approvedAt,
		leftAt,
		now,
		discordId,
	);
	return getMember(db, discordId);
}

export function setGradeOverride(db: SqlDatabase, discordId: string, grade: number | null, now: number = Date.now()): Member | null {
	db.exec('UPDATE members SET grade_override = ?, updated_at = ? WHERE discord_id = ?', grade, now, discordId);
	return getMember(db, discordId);
}

// --- 個人情報 ---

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

// --- 設定 ---

export const SETTINGS_KEYS = {
	fiscalStartMonth: 'fiscal.start_month',
	maxGrade: 'grade.max',
	gradeRolePrefix: 'grade.role.',
} as const;

export function defaultSettings(): GuildSettings {
	return { fiscalStartMonth: DEFAULT_FISCAL_START_MONTH, maxGrade: DEFAULT_MAX_GRADE, gradeRoleIds: {} };
}

export function readSettings(db: SqlDatabase): GuildSettings {
	const settings = defaultSettings();
	const rows = db.exec<{ key: string; value: string }>('SELECT key, value FROM guild_settings').toArray();

	for (const row of rows) {
		if (row.key === SETTINGS_KEYS.fiscalStartMonth) {
			const month = Number(row.value);
			if (Number.isInteger(month) && month >= 1 && month <= 12) settings.fiscalStartMonth = month;
			continue;
		}
		if (row.key === SETTINGS_KEYS.maxGrade) {
			const max = Number(row.value);
			if (Number.isInteger(max) && max > 0) settings.maxGrade = max;
			continue;
		}
		if (row.key.startsWith(SETTINGS_KEYS.gradeRolePrefix)) {
			const grade = Number(row.key.slice(SETTINGS_KEYS.gradeRolePrefix.length));
			if (Number.isInteger(grade) && grade > 0) settings.gradeRoleIds[grade] = row.value;
		}
	}

	return settings;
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

/** 学年 -> ロールの対応を書く。`readSettings` が拾うキー名に合わせる。 */
export function setGradeRole(db: SqlDatabase, grade: number, roleId: string, now: number = Date.now()): void {
	writeSetting(db, `${SETTINGS_KEYS.gradeRolePrefix}${grade}`, roleId, now);
}

export function clearGradeRole(db: SqlDatabase, grade: number): void {
	clearSetting(db, `${SETTINGS_KEYS.gradeRolePrefix}${grade}`);
}

// --- 年度ごとの履歴 ---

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

// --- モーダル送信の冪等性 ---

/**
 * 使い捨てトークンを1度だけ受け付ける。
 *
 * 期限切れの行を先に消してから存在確認する。DO は1インスタンス内で直列なので、
 * この確認と INSERT の間に別のリクエストは入らない。
 */
/** 入部申請の下書きを保存する（同じ id は上書き。状態は変えない）。 */
export function saveApplyDraft(
	db: SqlDatabase,
	input: { id: string; discordId: string; data: Record<string, unknown>; ttlMs: number },
	now: number = Date.now(),
): void {
	db.exec('DELETE FROM apply_drafts WHERE expires_at <= ?', now);
	db.exec(
		`INSERT INTO apply_drafts (id, discord_id, data_json, created_at, updated_at, expires_at)
		 VALUES (?, ?, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
			data_json  = excluded.data_json,
			updated_at = excluded.updated_at,
			expires_at = excluded.expires_at`,
		input.id,
		input.discordId,
		JSON.stringify(input.data),
		now,
		now,
		now + input.ttlMs,
	);
}

export function getApplyDraft(db: SqlDatabase, id: string, now: number = Date.now()): ApplyDraft | null {
	const row = db
		.exec<{ id: string; discord_id: string; data_json: string; status: string; expires_at: number }>(
			'SELECT id, discord_id, data_json, status, expires_at FROM apply_drafts WHERE id = ?',
			id,
		)
		.toArray()[0];
	if (!row || row.expires_at <= now) return null;
	let data: Record<string, unknown>;
	try {
		data = JSON.parse(row.data_json) as Record<string, unknown>;
	} catch {
		return null;
	}
	return { id: row.id, discordId: row.discord_id, data, status: row.status as ApplyDraftStatus, expiresAt: row.expires_at };
}

/** 下書きの状態を変える（送信済み・キャンセル）。 */
export function setApplyDraftStatus(db: SqlDatabase, id: string, status: ApplyDraftStatus, now: number = Date.now()): void {
	db.exec('UPDATE apply_drafts SET status = ?, updated_at = ? WHERE id = ?', status, now, id);
}

/** 同じ人が新しい申請を始めたら、古い下書きは無効にする（古い「次へ」を押されたくない）。 */
export function supersedeApplyDrafts(db: SqlDatabase, discordId: string, keepId: string, now: number = Date.now()): number {
	const before = countRows(
		db,
		"SELECT COUNT(*) AS count FROM apply_drafts WHERE discord_id = ? AND id <> ? AND status = 'open'",
		discordId,
		keepId,
	);
	db.exec(
		"UPDATE apply_drafts SET status = 'superseded', updated_at = ? WHERE discord_id = ? AND id <> ? AND status = 'open'",
		now,
		discordId,
		keepId,
	);
	return before;
}

export function deleteApplyDraft(db: SqlDatabase, id: string): void {
	db.exec('DELETE FROM apply_drafts WHERE id = ?', id);
}

/** リセットで消えるものの件数。実行前の確認に出す。 */
export type ResetCounts = {
	profileFields: number;
	yearRecords: number;
	pending: number;
	drafts: number;
	queuedRoles: number;
};

function countRows(db: SqlDatabase, query: string, ...bindings: unknown[]): number {
	return Number(db.exec<{ count: number }>(query, ...bindings).toArray()[0]?.count ?? 0);
}

/** そのユーザーに紐づく承認待ちの id。`requested_by` か input の `user` で拾う。 */
function pendingIdsFor(db: SqlDatabase, discordId: string): string[] {
	const rows = db
		.exec<{ id: string; requested_by: string; input_json: string }>(
			"SELECT id, requested_by, input_json FROM pending_actions WHERE state = 'open'",
		)
		.toArray();
	return rows
		.filter((row) => {
			if (row.requested_by === discordId) return true;
			try {
				return (JSON.parse(row.input_json) as { user?: unknown }).user === discordId;
			} catch {
				return false;
			}
		})
		.map((row) => row.id);
}

/** 登録を消す前に、何が消えるかを数える。 */
export function resetStats(db: SqlDatabase, discordId: string): ResetCounts {
	return {
		profileFields: countRows(db, 'SELECT COUNT(*) AS count FROM member_profile_fields WHERE discord_id = ?', discordId),
		yearRecords: countRows(db, 'SELECT COUNT(*) AS count FROM member_year_records WHERE discord_id = ?', discordId),
		pending: pendingIdsFor(db, discordId).length,
		drafts: countRows(db, 'SELECT COUNT(*) AS count FROM apply_drafts WHERE discord_id = ?', discordId),
		queuedRoles: countRows(db, "SELECT COUNT(*) AS count FROM role_jobs WHERE discord_id = ? AND state = 'queued'", discordId),
	};
}

/**
 * 台帳から登録を丸ごと消す（入部フローのやり直し用）。
 *
 * 消すのは members / 個人情報 / 年度履歴 / 承認待ち / 入部申請の下書き / 未処理のロールジョブ。
 * 監査ログは履歴なので残す。ロールの付け外しは action 側で（消す前に）キューに積む。
 */
export function resetMember(db: SqlDatabase, discordId: string): ResetCounts {
	const counts = resetStats(db, discordId);
	const pendingIds = pendingIdsFor(db, discordId);

	db.exec('DELETE FROM member_profile_fields WHERE discord_id = ?', discordId);
	db.exec('DELETE FROM member_year_records WHERE discord_id = ?', discordId);
	db.exec('DELETE FROM apply_drafts WHERE discord_id = ?', discordId);
	db.exec('DELETE FROM members WHERE discord_id = ?', discordId);
	for (const id of pendingIds) db.exec('DELETE FROM pending_actions WHERE id = ?', id);
	db.exec("DELETE FROM role_jobs WHERE discord_id = ? AND state = 'queued'", discordId);

	return counts;
}

export function claimModalToken(db: SqlDatabase, token: string, now: number, ttlMs: number): boolean {
	db.exec('DELETE FROM modal_claims WHERE expires_at <= ?', now);
	const existing = db.exec<{ token: string }>('SELECT token FROM modal_claims WHERE token = ?', token).toArray()[0];
	if (existing) return false;
	db.exec('INSERT INTO modal_claims (token, expires_at) VALUES (?, ?)', token, now + ttlMs);
	return true;
}
