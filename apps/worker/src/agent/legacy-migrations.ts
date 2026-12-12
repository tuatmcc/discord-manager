/**
 * Drizzle へ移行する前に使っていたスキーマ管理。既存の Durable Object を
 * 現在のスキーマまで引き上げるためだけに残している。新しい変更は Drizzle の
 * マイグレーションで追加し、ここは凍結する。
 */
export type Migration = {
	version: number;
	statements: string[];
};

export const MIGRATIONS: Migration[] = [
	{
		version: 1,
		statements: [
			'DROP TABLE IF EXISTS members',
			`CREATE TABLE members (
				discord_id     TEXT PRIMARY KEY,
				display_name   TEXT NOT NULL,
				status         TEXT NOT NULL DEFAULT 'pending',
				enrolled_year  INTEGER,
				grade_override INTEGER,
				joined_at      INTEGER,
				approved_at    INTEGER,
				left_at        INTEGER,
				consent_at     INTEGER,
				source         TEXT,
				updated_at     INTEGER NOT NULL
			)`,
			`CREATE TABLE member_profile_fields (
				discord_id TEXT NOT NULL,
				field_key  TEXT NOT NULL,
				value      TEXT,
				updated_at INTEGER NOT NULL,
				PRIMARY KEY (discord_id, field_key),
				FOREIGN KEY (discord_id) REFERENCES members(discord_id) ON DELETE CASCADE
			)`,
			`CREATE TABLE member_year_records (
				discord_id  TEXT NOT NULL,
				fiscal_year INTEGER NOT NULL,
				grade       INTEGER,
				status      TEXT NOT NULL,
				note        TEXT,
				recorded_at INTEGER NOT NULL,
				PRIMARY KEY (discord_id, fiscal_year)
			)`,
			`CREATE TABLE guild_settings (
				key        TEXT PRIMARY KEY,
				value      TEXT NOT NULL,
				updated_at INTEGER NOT NULL
			)`,
			`CREATE TABLE IF NOT EXISTS pending_actions (
				id           TEXT PRIMARY KEY,
				action_id    TEXT NOT NULL,
				input_json   TEXT NOT NULL,
				summary      TEXT NOT NULL,
				requested_by TEXT NOT NULL,
				requested_at INTEGER NOT NULL,
				expires_at   INTEGER NOT NULL,
				state        TEXT NOT NULL DEFAULT 'open',
				resolved_by  TEXT,
				resolved_at  INTEGER
			)`,
			`CREATE TABLE IF NOT EXISTS audit_log (
				id          TEXT PRIMARY KEY,
				at          INTEGER NOT NULL,
				actor_id    TEXT NOT NULL,
				action      TEXT NOT NULL,
				target      TEXT,
				detail_json TEXT
			)`,
			'CREATE INDEX idx_members_status ON members(status)',
			'CREATE INDEX idx_members_enrolled_year ON members(enrolled_year)',
			'CREATE INDEX idx_profile_key ON member_profile_fields(field_key)',
			'CREATE INDEX idx_year_records_year ON member_year_records(fiscal_year)',
			'CREATE INDEX IF NOT EXISTS idx_pending_state ON pending_actions(state)',
			'CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at DESC)',
		],
	},
	{
		version: 2,
		statements: [
			`CREATE TABLE IF NOT EXISTS role_jobs (
				id         TEXT PRIMARY KEY,
				discord_id TEXT NOT NULL,
				role_id    TEXT NOT NULL,
				op         TEXT NOT NULL,
				state      TEXT NOT NULL DEFAULT 'queued',
				attempts   INTEGER NOT NULL DEFAULT 0,
				not_before INTEGER NOT NULL,
				last_error TEXT,
				created_at INTEGER NOT NULL,
				updated_at INTEGER NOT NULL
			)`,
			`CREATE INDEX IF NOT EXISTS idx_role_jobs_due ON role_jobs(state, not_before)`,
			`CREATE INDEX IF NOT EXISTS idx_role_jobs_member ON role_jobs(discord_id, role_id, op, state)`,
		],
	},
	{
		version: 3,
		statements: [
			`CREATE TABLE IF NOT EXISTS modal_claims (
				token      TEXT PRIMARY KEY,
				expires_at INTEGER NOT NULL
			)`,
			'CREATE INDEX IF NOT EXISTS idx_modal_claims_expiry ON modal_claims(expires_at)',
		],
	},
	{
		version: 4,
		statements: [
			`CREATE TABLE IF NOT EXISTS apply_drafts (
				id         TEXT PRIMARY KEY,
				discord_id TEXT NOT NULL,
				data_json  TEXT NOT NULL,
				created_at INTEGER NOT NULL,
				updated_at INTEGER NOT NULL,
				expires_at INTEGER NOT NULL
			)`,
			'CREATE INDEX IF NOT EXISTS idx_apply_drafts_expiry ON apply_drafts(expires_at)',
		],
	},
	{
		version: 5,
		statements: [
			"ALTER TABLE apply_drafts ADD COLUMN status TEXT NOT NULL DEFAULT 'open'",
			'ALTER TABLE pending_actions ADD COLUMN fields_json TEXT',
		],
	},
	{
		version: 6,
		statements: [
			`UPDATE members SET grade_override = MIN(MAX(
				(CAST(strftime('%Y', 'now', '+9 hours') AS INTEGER)
					- (CASE WHEN CAST(strftime('%m', 'now', '+9 hours') AS INTEGER) < 4 THEN 1 ELSE 0 END))
				- enrolled_year + 1, 1), 10)
			 WHERE grade_override IS NULL AND enrolled_year IS NOT NULL`,
			'DROP INDEX IF EXISTS idx_members_enrolled_year',
			'ALTER TABLE members DROP COLUMN enrolled_year',
			'ALTER TABLE members RENAME COLUMN grade_override TO grade',
			`CREATE TABLE IF NOT EXISTS promotion_campaigns (
				fiscal_year INTEGER PRIMARY KEY,
				started_at  INTEGER NOT NULL,
				deadline_at INTEGER NOT NULL,
				closed_at   INTEGER
			)`,
			`CREATE TABLE IF NOT EXISTS promotion_targets (
				fiscal_year INTEGER NOT NULL,
				discord_id  TEXT NOT NULL,
				grade_from  INTEGER,
				dm_state    TEXT NOT NULL DEFAULT 'pending',
				dm_error    TEXT,
				reminders   INTEGER NOT NULL DEFAULT 0,
				answered_at INTEGER,
				choice      TEXT,
				note        TEXT,
				grade_to    INTEGER,
				PRIMARY KEY (fiscal_year, discord_id)
			)`,
			'CREATE INDEX IF NOT EXISTS idx_promotion_targets_open ON promotion_targets(fiscal_year, answered_at)',
		],
	},
	{
		version: 7,
		statements: [
			'DROP INDEX IF EXISTS idx_apply_drafts_expiry',
			'DROP TABLE IF EXISTS apply_drafts',
			'DROP INDEX IF EXISTS idx_modal_claims_expiry',
			'DROP TABLE IF EXISTS modal_claims',
		],
	},
	{
		version: 8,
		statements: [
			`CREATE TABLE IF NOT EXISTS role_resync_jobs (
				discord_id TEXT PRIMARY KEY,
				state      TEXT NOT NULL DEFAULT 'queued',
				attempts   INTEGER NOT NULL DEFAULT 0,
				not_before INTEGER NOT NULL,
				last_error TEXT,
				created_at INTEGER NOT NULL,
				updated_at INTEGER NOT NULL
			)`,
			'CREATE INDEX IF NOT EXISTS idx_role_resync_due ON role_resync_jobs(state, not_before)',
		],
	},
	{
		version: 9,
		statements: ['ALTER TABLE promotion_campaigns ADD COLUMN unreachable_reported_at INTEGER'],
	},
	{
		version: 10,
		statements: ['ALTER TABLE promotion_campaigns ADD COLUMN origin TEXT'],
	},
	{
		version: 11,
		statements: ['ALTER TABLE members ADD COLUMN username TEXT'],
	},
];

export type SqlDatabase = {
	exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): { toArray(): T[] };
	transactionSync<T>(callback: () => T): T;
};

export const SCHEMA_VERSION_KEY = 'schema_version';

export function migrate(db: SqlDatabase): number {
	return db.transactionSync(() => applyMigrations(db));
}

function applyMigrations(db: SqlDatabase): number {
	db.exec('CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');

	const current = currentSchemaVersion(db);

	let version = current;
	for (const migration of MIGRATIONS) {
		if (migration.version <= version) continue;
		for (const statement of migration.statements) {
			db.exec(statement);
		}
		version = migration.version;
	}

	if (version !== current) {
		db.exec(
			`INSERT INTO schema_meta (key, value) VALUES (?, ?)
			 ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
			SCHEMA_VERSION_KEY,
			String(version),
		);
	}

	return version;
}

export function currentSchemaVersion(db: SqlDatabase): number {
	const row = db.exec<{ value: string }>('SELECT value FROM schema_meta WHERE key = ?', SCHEMA_VERSION_KEY).toArray()[0];
	return Number(row?.value ?? 0);
}
