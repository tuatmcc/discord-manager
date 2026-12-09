import { beforeEach, describe, expect, it } from 'vitest';
import {
	claimModalToken,
	deleteApplyDraft,
	resetMember,
	resetStats,
	getApplyDraft,
	saveApplyDraft,
	setApplyDraftStatus,
	supersedeApplyDrafts,
	defaultSettings,
	getMember,
	getMemberHistory,
	getProfile,
	listMembers,
	listYearRecords,
	readSettings,
	setGradeOverride,
	setMemberStatus,
	setProfileField,
	upsertMember,
	upsertYearRecord,
	writeSetting,
} from './ledger';
import { MIGRATIONS } from './schema';
import { currentSchemaVersion, migrate, type SqlDatabase } from './sql';
import { testDatabase } from './test-db';

let db: SqlDatabase & { close(): void };

beforeEach(() => {
	db = testDatabase();
	migrate(db);
});

describe('migrate', () => {
	it('最新バージョンまで適用する', () => {
		expect(currentSchemaVersion(db)).toBe(MIGRATIONS.at(-1)?.version);
	});

	it('二度流しても壊れない', () => {
		expect(() => migrate(db)).not.toThrow();
		expect(currentSchemaVersion(db)).toBe(MIGRATIONS.at(-1)?.version);
	});

	it('v1 のデータを保ったまま v2 に上げられる（本番の既存台帳）', () => {
		const fresh = testDatabase();
		// v1 までを手で流す
		fresh.exec('CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
		for (const migration of MIGRATIONS.filter((item) => item.version <= 1)) {
			for (const statement of migration.statements) fresh.exec(statement);
		}
		fresh.exec(`INSERT INTO schema_meta (key, value) VALUES ('schema_version', '1')`);
		fresh.exec(
			`INSERT INTO members (discord_id, display_name, status, enrolled_year, updated_at) VALUES ('u1', 'OKAZU', 'active', 2024, 0)`,
		);
		expect(currentSchemaVersion(fresh)).toBe(1);

		migrate(fresh);
		expect(currentSchemaVersion(fresh)).toBe(MIGRATIONS.at(-1)?.version);
		// 既存データは消えない
		expect(getMember(fresh, 'u1')?.displayName).toBe('OKAZU');
		// 新しいテーブルが生えている
		expect(() => fresh.exec('SELECT id FROM role_jobs WHERE state = ?', 'queued').toArray()).not.toThrow();
		fresh.close();
	});
});

describe('台帳と個人情報の分離', () => {
	it('members は個人情報を持たず、値は別テーブルに入る', () => {
		const member = upsertMember(db, {
			discordId: 'u1',
			displayName: 'okazu',
			enrolledYear: 2024,
			profile: { full_name: '岡図 太郎', student_id: '1234567' },
		});

		// 台帳側には個人情報の列が無い
		expect(Object.keys(member)).not.toContain('realName');
		expect(Object.keys(member)).not.toContain('fullName');

		// 個人情報は項目名 + 値で別に持つ
		expect(getProfile(db, 'u1')).toEqual({ full_name: '岡図 太郎', student_id: '1234567' });
	});

	it('項目は後から足せる', () => {
		upsertMember(db, { discordId: 'u1', displayName: 'okazu' });
		setProfileField(db, 'u1', 'email', 'okazu@example.com');
		expect(getProfile(db, 'u1')).toEqual({ email: 'okazu@example.com' });

		setProfileField(db, 'u1', 'email', null);
		expect(getProfile(db, 'u1')).toEqual({});
	});
});

describe('upsertMember', () => {
	it('学年の上書きは undefined なら維持、null で解除', () => {
		upsertMember(db, { discordId: 'u1', displayName: 'okazu', gradeOverride: 3 });
		expect(getMember(db, 'u1')?.gradeOverride).toBe(3);

		upsertMember(db, { discordId: 'u1', displayName: 'okazu' });
		expect(getMember(db, 'u1')?.gradeOverride).toBe(3);

		upsertMember(db, { discordId: 'u1', displayName: 'okazu', gradeOverride: null });
		expect(getMember(db, 'u1')?.gradeOverride).toBeNull();
	});

	it('入学年度は与えなければ維持する', () => {
		upsertMember(db, { discordId: 'u1', displayName: 'okazu', enrolledYear: 2024 });
		upsertMember(db, { discordId: 'u1', displayName: 'okazu' });
		expect(getMember(db, 'u1')?.enrolledYear).toBe(2024);
	});

	it('status を active にすると approved_at が入る', () => {
		upsertMember(db, { discordId: 'u1', displayName: 'okazu', status: 'active' });
		expect(getMember(db, 'u1')?.approvedAt).not.toBeNull();
	});

	it('left にすると left_at が入る', () => {
		upsertMember(db, { discordId: 'u1', displayName: 'okazu', status: 'active' });
		setMemberStatus(db, 'u1', 'left');
		expect(getMember(db, 'u1')?.leftAt).not.toBeNull();
	});

	it('一覧は入学年度の新しい順', () => {
		upsertMember(db, { discordId: 'a', displayName: 'A', enrolledYear: 2023 });
		upsertMember(db, { discordId: 'b', displayName: 'B', enrolledYear: 2025 });
		expect(listMembers(db).map((m) => m.discordId)).toEqual(['b', 'a']);
	});

	it('status で絞れる', () => {
		upsertMember(db, { discordId: 'a', displayName: 'A', status: 'active' });
		upsertMember(db, { discordId: 'b', displayName: 'B', status: 'pending' });
		expect(listMembers(db, { status: 'active' }).map((m) => m.discordId)).toEqual(['a']);
	});

	it('setGradeOverride で上書きできる', () => {
		upsertMember(db, { discordId: 'u1', displayName: 'okazu' });
		expect(setGradeOverride(db, 'u1', 2)?.gradeOverride).toBe(2);
		expect(setGradeOverride(db, 'u1', null)?.gradeOverride).toBeNull();
		expect(setGradeOverride(db, 'missing', 1)).toBeNull();
	});
});

describe('guild_settings', () => {
	it('未設定なら既定値', () => {
		expect(readSettings(db)).toEqual(defaultSettings());
	});

	it('key/value で保存して読み出せる', () => {
		writeSetting(db, 'fiscal.start_month', '4');
		writeSetting(db, 'grade.max', '6');
		writeSetting(db, 'grade.role.1', 'r1');
		writeSetting(db, 'grade.role.2', 'r2');
		writeSetting(db, 'unknown.key', 'ignored');

		expect(readSettings(db)).toEqual({
			fiscalStartMonth: 4,
			maxGrade: 6,
			gradeRoleIds: { 1: 'r1', 2: 'r2' },
		});
	});

	it('不正な値は既定値に戻す', () => {
		writeSetting(db, 'fiscal.start_month', '0');
		writeSetting(db, 'grade.max', 'x');
		expect(readSettings(db)).toEqual(defaultSettings());
	});
});

describe('モーダル送信の冪等性', () => {
	it('同じトークンは1回だけ受け付ける', () => {
		expect(claimModalToken(db, 'mr_1', 1_000, 10_000)).toBe(true);
		expect(claimModalToken(db, 'mr_1', 1_000, 10_000)).toBe(false);
	});

	it('期限切れのトークンは再利用できる', () => {
		expect(claimModalToken(db, 'mr_1', 1_000, 10_000)).toBe(true);
		expect(claimModalToken(db, 'mr_1', 11_000, 10_000)).toBe(true);
	});
});

describe('年度ごとの履歴', () => {
	const record = (overrides: Partial<Parameters<typeof upsertYearRecord>[1]> = {}) => ({
		discordId: 'u1',
		fiscalYear: 2026,
		grade: 3,
		status: 'active' as const,
		note: null,
		recordedAt: 1,
		...overrides,
	});

	it('同じ年度の記録は上書きされる（1人1年度1行）', () => {
		upsertYearRecord(db, record({ grade: 2 }));
		upsertYearRecord(db, record({ grade: 3 }));

		const rows = listYearRecords(db, 2026);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.grade).toBe(3);
	});

	it('note は渡さなければ残る', () => {
		upsertYearRecord(db, record({ note: '初回' }));
		upsertYearRecord(db, record({ grade: 4 }));
		expect(listYearRecords(db, 2026)[0]?.note).toBe('初回');
	});

	it('人の履歴を年度の新しい順で返す', () => {
		upsertYearRecord(db, record({ fiscalYear: 2025, grade: 2 }));
		upsertYearRecord(db, record({ fiscalYear: 2026, grade: 3 }));
		expect(getMemberHistory(db, 'u1').map((r) => r.fiscalYear)).toEqual([2026, 2025]);
	});
});

describe('apply_drafts', () => {
	const draft = { id: 'ad_1', discordId: 'u1', data: { fullName: '岡図 太郎', grade: 2 }, ttlMs: 60_000 };

	it('保存して読み出せる（同じ id は上書き）', () => {
		saveApplyDraft(db, draft);
		expect(getApplyDraft(db, 'ad_1')?.data).toEqual({ fullName: '岡図 太郎', grade: 2 });

		saveApplyDraft(db, { ...draft, data: { fullName: '岡図 次郎', grade: 3 } });
		expect(getApplyDraft(db, 'ad_1')?.data).toEqual({ fullName: '岡図 次郎', grade: 3 });
	});

	it('期限切れは返さない', () => {
		saveApplyDraft(db, { ...draft, ttlMs: 1 });
		expect(getApplyDraft(db, 'ad_1', Date.now() + 10)).toBeNull();
	});

	it('削除できる', () => {
		saveApplyDraft(db, draft);
		deleteApplyDraft(db, 'ad_1');
		expect(getApplyDraft(db, 'ad_1')).toBeNull();
	});

	it('状態を変えられる（送信済み・キャンセル）と、新しい申請で古いものを無効にできる', () => {
		saveApplyDraft(db, draft);
		expect(getApplyDraft(db, 'ad_1')?.status).toBe('open');

		setApplyDraftStatus(db, 'ad_1', 'submitted');
		expect(getApplyDraft(db, 'ad_1')?.status).toBe('submitted');

		saveApplyDraft(db, { ...draft, id: 'ad_2' });
		saveApplyDraft(db, { ...draft, id: 'ad_3' });
		expect(supersedeApplyDrafts(db, 'u1', 'ad_3')).toBe(1);
		expect(getApplyDraft(db, 'ad_2')?.status).toBe('superseded');
		expect(getApplyDraft(db, 'ad_3')?.status).toBe('open');
		// 送信済みは置き換えの対象にしない
		expect(getApplyDraft(db, 'ad_1')?.status).toBe('submitted');
	});

	it('壊れた JSON は捨てる', () => {
		db.exec(
			`INSERT INTO apply_drafts (id, discord_id, data_json, created_at, updated_at, expires_at)
			 VALUES ('ad_bad', 'u1', 'not json', 0, 0, ?)`,
			Date.now() + 60_000,
		);
		expect(getApplyDraft(db, 'ad_bad')).toBeNull();
	});
});

describe('resetStats / resetMember', () => {
	function seed(discordId: string) {
		upsertMember(db, {
			discordId,
			displayName: 'OKAZU',
			status: 'active',
			enrolledYear: 2024,
			profile: { full_name: '岡図 太郎', student_id: '1234567' },
		});
		upsertYearRecord(db, { discordId, fiscalYear: 2026, grade: 3, status: 'active', note: null, recordedAt: 1 });
		saveApplyDraft(db, { id: `ad_${discordId}`, discordId, data: {}, ttlMs: 60_000 });
		// 対象ユーザーの承認待ち（本人申請）と、input.user が対象の代理申請
		db.exec(
			`INSERT INTO pending_actions (id, action_id, input_json, summary, requested_by, requested_at, expires_at, state)
			 VALUES (?, 'member.register.execute', ?, 's', ?, 0, ?, 'open')`,
			`pa_self_${discordId}`,
			JSON.stringify({ user: discordId }),
			discordId,
			Date.now() + 60_000,
		);
		db.exec(
			`INSERT INTO pending_actions (id, action_id, input_json, summary, requested_by, requested_at, expires_at, state)
			 VALUES (?, 'member.register.execute', ?, 's', 'admin', 0, ?, 'open')`,
			`pa_proxy_${discordId}`,
			JSON.stringify({ user: discordId }),
			Date.now() + 60_000,
		);
		db.exec(
			`INSERT INTO role_jobs (id, discord_id, role_id, op, state, attempts, not_before, last_error, created_at, updated_at)
			 VALUES (?, ?, 'r1', 'remove', 'queued', 0, 0, NULL, 0, 0)`,
			`rj_${discordId}`,
			discordId,
		);
	}

	it('消えるものを数える', () => {
		seed('u1');
		expect(resetStats(db, 'u1')).toEqual({ profileFields: 2, yearRecords: 1, pending: 2, drafts: 1, queuedRoles: 1 });
	});

	it('登録・個人情報・履歴・承認待ち・下書き・未処理ジョブを消す', () => {
		seed('u1');
		seed('u2');
		const counts = resetMember(db, 'u1');

		expect(counts).toEqual({ profileFields: 2, yearRecords: 1, pending: 2, drafts: 1, queuedRoles: 1 });
		expect(getMember(db, 'u1')).toBeNull();
		expect(getProfile(db, 'u1')).toEqual({});
		expect(getMemberHistory(db, 'u1')).toEqual([]);
		expect(getApplyDraft(db, 'ad_u1')).toBeNull();
		expect(db.exec("SELECT id FROM pending_actions WHERE id IN ('pa_self_u1', 'pa_proxy_u1')").toArray()).toEqual([]);
		expect(db.exec("SELECT id FROM role_jobs WHERE discord_id = 'u1'").toArray()).toEqual([]);

		// 他の部員は残る
		expect(getMember(db, 'u2')).not.toBeNull();
		expect(getApplyDraft(db, 'ad_u2')).not.toBeNull();
	});

	it('二度目は 0 件', () => {
		seed('u1');
		resetMember(db, 'u1');
		expect(resetStats(db, 'u1')).toEqual({ profileFields: 0, yearRecords: 0, pending: 0, drafts: 0, queuedRoles: 0 });
	});
});
