/**
 * Durable Object の SQLite スキーマ。
 *
 * 台帳の真実の源はここ（DO SQLite）。D1 は必要になったら読み取り専用ミラーとして足す。
 */
export const SCHEMA_STATEMENTS: string[] = [
	`CREATE TABLE IF NOT EXISTS members (
		discord_id   TEXT PRIMARY KEY,
		display_name TEXT NOT NULL,
		real_name    TEXT,
		student_id   TEXT,
		grade        INTEGER,
		status       TEXT NOT NULL DEFAULT 'pending',
		joined_at    INTEGER,
		approved_at  INTEGER,
		consent_at   INTEGER,
		source       TEXT,
		updated_at   INTEGER NOT NULL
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
	`CREATE INDEX IF NOT EXISTS idx_members_grade ON members(grade)`,
	`CREATE INDEX IF NOT EXISTS idx_members_status ON members(status)`,
	`CREATE INDEX IF NOT EXISTS idx_pending_state ON pending_actions(state)`,
	`CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at DESC)`,
];
