/**
 * Durable Object の SQLite スキーマ（バージョン付き）。
 *
 * 台帳の真実の源はここ。D1 は必要になったら読み取り専用ミラーとして足す。
 *
 * 設計:
 * - `members` は Discord に紐づく台帳だけ。個人情報は持たない
 * - `member_profile_fields` が個人情報。項目名 + 値の縦持ちにして、項目の追加にスキーマ変更を要さない
 * - `member_year_records` は年度ごとのスナップショット
 * - `guild_settings` はギルド設定（年度開始月、学年上限、学年ロール）
 */
export type Migration = {
	version: number;
	statements: string[];
};

export const MIGRATIONS: Migration[] = [
	{
		version: 1,
		statements: [
			// v0 の members は個人情報を直接持っていた。未リリースなので作り直す。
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
			// ロール付与はレート制限があるので、ギルド単位で直列に流すキューを持つ。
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
			// モーダル送信の二重処理を防ぐ。custom_id に載せた使い捨てトークンを1回だけ受け付ける。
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
			// 入部申請はモーダル3枚に分かれるので、途中までの入力を一時的に持つ。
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
			// 下書きの状態（送信済み・無効・キャンセル）を持たせて、二重送信や古いボタンに答えられるようにする。
			"ALTER TABLE apply_drafts ADD COLUMN status TEXT NOT NULL DEFAULT 'open'",
			// 承認待ちは表示用の項目を構造化して持つ（action id を見せないため）。
			'ALTER TABLE pending_actions ADD COLUMN fields_json TEXT',
		],
	},
	{
		version: 6,
		statements: [
			// 学年が正になる。入学年度しか無い人は、その時点の年度から学年を埋めてから列を落とす。
			`UPDATE members SET grade_override = MIN(MAX(
				(CAST(strftime('%Y', 'now', '+9 hours') AS INTEGER)
					- (CASE WHEN CAST(strftime('%m', 'now', '+9 hours') AS INTEGER) < 4 THEN 1 ELSE 0 END))
				- enrolled_year + 1, 1), 10)
			 WHERE grade_override IS NULL AND enrolled_year IS NOT NULL`,
			'DROP INDEX IF EXISTS idx_members_enrolled_year',
			'ALTER TABLE members DROP COLUMN enrolled_year',
			'ALTER TABLE members RENAME COLUMN grade_override TO grade',
			// 4月の進級確認（DM）のキャンペーンと対象者。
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
			// 入部申請は Web フォーム（Discord OAuth）に移した。モーダル3枚の下書きと使い捨てトークンは不要。
			'DROP INDEX IF EXISTS idx_apply_drafts_expiry',
			'DROP TABLE IF EXISTS apply_drafts',
			'DROP INDEX IF EXISTS idx_modal_claims_expiry',
			'DROP TABLE IF EXISTS modal_claims',
		],
	},
	{
		version: 8,
		statements: [
			// 全員のロール再同期（対応表の変更を既存部員へ遡及させる）を少しずつ流すキュー。
			// 1リクエストで人数分の Discord API を叩かず、alarm が1人ずつ突き合わせる。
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
];
