import { beforeEach, describe, expect, it } from 'vitest';
import {
	addPromotionTargets,
	claimModalToken,
	closePromotionCampaign,
	createPromotionCampaign,
	deleteApplyDraft,
	getOpenPromotionCampaign,
	getPromotionTarget,
	resetMember,
	resetStats,
	getApplyDraft,
	listPromotionTargets,
	markPromotionAnswered,
	markPromotionDm,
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
	setMemberGrade,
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

	it('v5 のデータを v6 に上げると、入学年度から学年を埋めて列を落とす', () => {
		const fresh = testDatabase();
		fresh.exec('CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
		for (const migration of MIGRATIONS.filter((item) => item.version <= 5)) {
			for (const statement of migration.statements) fresh.exec(statement);
		}
		fresh.exec("INSERT INTO schema_meta (key, value) VALUES ('schema_version', '5')");
		// 入学年度しか無い人（学年は NULL）と、学年が入っている人
		fresh.exec(
			`INSERT INTO members (discord_id, display_name, status, enrolled_year, grade_override, updated_at)
			 VALUES ('u1', 'OKAZU', 'active', 2024, NULL, 0)`,
		);
		fresh.exec(
			`INSERT INTO members (discord_id, display_name, status, enrolled_year, grade_override, updated_at)
			 VALUES ('u2', 'OKAZU2', 'active', 2020, 4, 0)`,
		);

		migrate(fresh);
		expect(currentSchemaVersion(fresh)).toBe(MIGRATIONS.at(-1)?.version);
		// 入学年度から埋めた学年が入る（2024 入学 → 今の年度から逆算した 1〜10 のどれか）
		const backfilled = getMember(fresh, 'u1');
		expect(backfilled?.grade).toBeGreaterThanOrEqual(1);
		expect(backfilled?.grade).toBeLessThanOrEqual(10);
		// 既存の学年は変わらない
		expect(getMember(fresh, 'u2')?.grade).toBe(4);
		// 入学年度の列は無い
		expect(() => fresh.exec('SELECT enrolled_year FROM members').toArray()).toThrow();
		expect(() => fresh.exec('SELECT grade FROM members').toArray()).not.toThrow();
		fresh.close();
	});
});

describe('台帳と個人情報の分離', () => {
	it('members は個人情報を持たず、値は別テーブルに入る', () => {
		const member = upsertMember(db, {
			discordId: 'u1',
			displayName: 'okazu',
			grade: 3,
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
	it('学年は undefined なら維持、null で不明にする', () => {
		upsertMember(db, { discordId: 'u1', displayName: 'okazu', grade: 3 });
		expect(getMember(db, 'u1')?.grade).toBe(3);

		upsertMember(db, { discordId: 'u1', displayName: 'okazu' });
		expect(getMember(db, 'u1')?.grade).toBe(3);

		upsertMember(db, { discordId: 'u1', displayName: 'okazu', grade: null });
		expect(getMember(db, 'u1')?.grade).toBeNull();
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

	it('一覧は学年の順（不明は最後）', () => {
		upsertMember(db, { discordId: 'a', displayName: 'A', grade: 3 });
		upsertMember(db, { discordId: 'b', displayName: 'B', grade: 1 });
		upsertMember(db, { discordId: 'c', displayName: 'C' });
		expect(listMembers(db).map((m) => m.discordId)).toEqual(['b', 'a', 'c']);
	});

	it('status で絞れる', () => {
		upsertMember(db, { discordId: 'a', displayName: 'A', status: 'active' });
		upsertMember(db, { discordId: 'b', displayName: 'B', status: 'pending' });
		expect(listMembers(db, { status: 'active' }).map((m) => m.discordId)).toEqual(['a']);
	});

	it('setMemberGrade で学年を変えられる', () => {
		upsertMember(db, { discordId: 'u1', displayName: 'okazu' });
		expect(setMemberGrade(db, 'u1', 2)?.grade).toBe(2);
		expect(setMemberGrade(db, 'u1', null)?.grade).toBeNull();
		expect(setMemberGrade(db, 'missing', 1)).toBeNull();
	});
});

describe('guild_settings', () => {
	it('未設定なら既定値', () => {
		expect(readSettings(db)).toEqual(defaultSettings());
	});

	it('key/value で保存して読み出せる', () => {
		writeSetting(db, 'fiscal.start_month', '4');
		writeSetting(db, 'grade.role.1', 'r1');
		writeSetting(db, 'grade.role.2', 'r2');
		writeSetting(db, 'unknown.key', 'ignored');

		expect(readSettings(db)).toEqual({
			fiscalStartMonth: 4,
			gradeRoleIds: { 1: 'r1', 2: 'r2' },
		});
	});

	it('不正な値は既定値に戻す', () => {
		writeSetting(db, 'fiscal.start_month', '0');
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
			grade: 3,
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

describe('進級確認（キャンペーン）', () => {
	function seed() {
		createPromotionCampaign(db, { fiscalYear: 2026, startedAt: 1, deadlineAt: 1_000, closedAt: null });
		addPromotionTargets(db, 2026, [
			{ discordId: 'u1', gradeFrom: 2 },
			{ discordId: 'u2', gradeFrom: 4 },
		]);
	}

	it('対象者を並べ、DM の状態を持つ', () => {
		seed();
		expect(listPromotionTargets(db, 2026)).toHaveLength(2);
		markPromotionDm(db, 2026, 'u1', 'sent');
		expect(getPromotionTarget(db, 2026, 'u1')?.dmState).toBe('sent');
		expect(getPromotionTarget(db, 2026, 'u2')?.dmState).toBe('pending');
	});

	it('回答は1回だけ受け付ける', () => {
		seed();
		expect(markPromotionAnswered(db, 2026, 'u1', 'confirm', 3, null, 10)).toBe(true);
		expect(markPromotionAnswered(db, 2026, 'u1', 'stay', 2, null, 11)).toBe(false);
		expect(getPromotionTarget(db, 2026, 'u1')?.choice).toBe('confirm');
		expect(getPromotionTarget(db, 2026, 'u1')?.gradeTo).toBe(3);
	});

	it('期限で閉じると未回答は据え置き（学年を変えない）', () => {
		seed();
		markPromotionAnswered(db, 2026, 'u1', 'confirm', 3, null, 10);
		expect(closePromotionCampaign(db, 2026, 2_000)).toBe(1);
		expect(getOpenPromotionCampaign(db)).toBeNull();
		const unanswered = getPromotionTarget(db, 2026, 'u2');
		expect(unanswered?.choice).toBe('unanswered');
		expect(unanswered?.gradeTo).toBe(4);
	});
});
