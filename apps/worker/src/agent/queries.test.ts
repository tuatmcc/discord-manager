import { describe, expect, it } from 'vitest';
import { actionInputSignatureOf } from '../actions/registry';
import '../actions/index';
import {
	addPromotionTargets,
	clearGradeRole,
	closePromotionCampaign,
	createPromotionCampaign,
	getOpenPromotionCampaign,
	getPromotionCampaign,
	startPromotionCampaign,
	getPromotionTarget,
	resetMember,
	resetStats,
	listPromotionTargets,
	markPromotionDm,
	defaultSettings,
	getMember,
	getMemberHistory,
	getProfile,
	listDashboardMembers,
	listMembers,
	markMemberLeft,
	markMemberPresent,
	readSettings,
	setGradeRole,
	setMemberDiscordProfile,
	setMemberGrade,
	setProfileField,
	upsertMember,
	upsertYearRecord,
	setApprovalChannel,
	setAutoRollover,
} from './queries';
import type { TestDatabase } from '../testing/test-database';
import { withTestDatabase } from '../testing/test-database';

describe('スキーマ', () => {
	it('新しい Durable Object の初期化で現在のテーブル一式を作る', () =>
		withTestDatabase((db) => {
			const names = db
				.exec<{ name: string }>(
					"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
				)
				.toArray()
				.map((row) => row.name)
				.sort();
			expect(names).toEqual([
				'__drizzle_migrations',
				'audit_log',
				'config',
				'grade_roles',
				'member_profile_fields',
				'member_year_records',
				'members',
				'pending_actions',
				'pending_approval_messages',
				'promotion_campaigns',
				'promotion_targets',
				'role_jobs',
				'role_resync_jobs',
				'sync_state',
			]);
		}));
});

describe('登録情報と個人情報の分離', () => {
	it('members は個人情報を持たず、値は別テーブルに入る', () =>
		withTestDatabase((db) => {
			const member = upsertMember(db, {
				discordId: 'u1',
				displayName: 'okazu',
				grade: 3,
				profile: { full_name: '岡図 太郎', student_id: '1234567' },
			});

			expect(Object.keys(member)).not.toContain('realName');
			expect(Object.keys(member)).not.toContain('fullName');

			expect(getProfile(db, 'u1')).toEqual({ full_name: '岡図 太郎', student_id: '1234567' });
		}));

	it('項目は後から足せる', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'u1', displayName: 'okazu' });
			setProfileField(db, 'u1', 'email', 'okazu@example.com');
			expect(getProfile(db, 'u1')).toEqual({ email: 'okazu@example.com' });

			setProfileField(db, 'u1', 'email', null);
			expect(getProfile(db, 'u1')).toEqual({});
		}));
});

describe('upsertMember', () => {
	it('ユーザー名は表示名と区別して保存し、省略時は維持する', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'u1', displayName: '表示名', username: 'discord_user', avatar: 'avatar_hash' });
			expect(listMembers(db)[0]).toMatchObject({ displayName: '表示名', username: 'discord_user', avatar: 'avatar_hash' });
			upsertMember(db, { discordId: 'u1', displayName: '変更後' });
			expect(getMember(db, 'u1')?.username).toBe('discord_user');
			expect(getMember(db, 'u1')?.avatar).toBe('avatar_hash');
			upsertMember(db, { discordId: 'u1', displayName: '変更後', username: null, avatar: null });
			expect(getMember(db, 'u1')?.username).toBeNull();
			expect(getMember(db, 'u1')?.avatar).toBeNull();
		}));

	it('既存部員のユーザー名とアバターを補完しても表示名と登録情報を維持する', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'u1', displayName: '登録名', status: 'active', grade: 3 });
			expect(getMember(db, 'u1')?.username).toBeNull();
			expect(getMember(db, 'u1')?.avatar).toBeNull();
			setMemberDiscordProfile(db, 'u1', { username: 'current_username', avatar: 'avatar_hash' });
			expect(getMember(db, 'u1')).toMatchObject({
				username: 'current_username',
				avatar: 'avatar_hash',
				displayName: '登録名',
				status: 'active',
				grade: 3,
			});
		}));

	it('プロフィール保存が失敗したら登録情報と保存済み項目も復元する', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'u1', displayName: '変更前', profile: { nickname: '旧名' } });
			db.exec(`CREATE TRIGGER reject_profile_field BEFORE INSERT ON member_profile_fields
				WHEN NEW.field_key = 'reject'
				BEGIN SELECT RAISE(ABORT, 'profile field rejected'); END`);

			expect(() => upsertMember(db, { discordId: 'u1', displayName: '変更後', profile: { nickname: '新名', reject: '無効' } })).toThrow(
				'profile field rejected',
			);
			expect(getMember(db, 'u1')?.displayName).toBe('変更前');
			expect(getProfile(db, 'u1')).toEqual({ nickname: '旧名' });
		}));

	it('学年は undefined なら維持、null で不明にする', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'u1', displayName: 'okazu', grade: 3 });
			expect(getMember(db, 'u1')?.grade).toBe(3);

			upsertMember(db, { discordId: 'u1', displayName: 'okazu' });
			expect(getMember(db, 'u1')?.grade).toBe(3);

			upsertMember(db, { discordId: 'u1', displayName: 'okazu', grade: null });
			expect(getMember(db, 'u1')?.grade).toBeNull();
		}));

	it('status を active にすると approved_at が入る', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'u1', displayName: 'okazu', status: 'active' });
			expect(getMember(db, 'u1')?.approvedAt).not.toBeNull();
		}));

	it('脱退にすると left_at が入る', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'u1', displayName: 'okazu', status: 'active' });
			markMemberLeft(db, 'u1');
			expect(getMember(db, 'u1')?.status).toBe('left');
			expect(getMember(db, 'u1')?.leftAt).not.toBeNull();
		}));

	it('脱退を2回しても left_at は変わらない', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'u1', displayName: 'okazu', status: 'active' });
			markMemberLeft(db, 'u1', 1000);
			markMemberLeft(db, 'u1', 2000);
			expect(getMember(db, 'u1')?.leftAt).toBe(1000);
		}));

	it('在籍に戻すと left_at が消える', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'u1', displayName: 'okazu', status: 'active' });
			markMemberLeft(db, 'u1', 1000);
			markMemberPresent(db, 'u1', 2000);

			expect(getMember(db, 'u1')?.status).toBe('active');
			expect(getMember(db, 'u1')?.leftAt).toBeNull();
		}));

	it('active で upsert すると left_at が消える', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'u1', displayName: 'okazu', status: 'active' });
			markMemberLeft(db, 'u1', 1000);
			upsertMember(db, { discordId: 'u1', displayName: 'okazu', status: 'active' });

			expect(getMember(db, 'u1')?.status).toBe('active');
			expect(getMember(db, 'u1')?.leftAt).toBeNull();
		}));

	it('管理者一覧だけに本名と学科を追加し、未登録の部員も残す', () =>
		withTestDatabase((db) => {
			const profile = { full_name: 'テスト 太郎', department: '生物生産学科(An科)', student_id: 'secret' };
			upsertMember(db, { discordId: 'a', displayName: 'A', grade: 1, profile });
			upsertMember(db, { discordId: 'b', displayName: 'B', grade: 1 });
			upsertMember(db, { discordId: 'c', displayName: 'C', grade: 2 });
			const [a, b] = listMembers(db);
			expect(a).not.toHaveProperty('fullName');
			expect(listDashboardMembers(db, { grade: 1 })).toEqual([
				{ ...a, fullName: profile.full_name, department: profile.department },
				{ ...b, fullName: null, department: null },
			]);
		}));

	it('一覧は学年の順（不明は最後）', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'a', displayName: 'A', grade: 3 });
			upsertMember(db, { discordId: 'b', displayName: 'B', grade: 1 });
			upsertMember(db, { discordId: 'c', displayName: 'C' });
			expect(listMembers(db).map((m) => m.discordId)).toEqual(['b', 'a', 'c']);
		}));

	it('status で絞れる', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'a', displayName: 'A', status: 'active' });
			upsertMember(db, { discordId: 'b', displayName: 'B', status: 'pending' });
			expect(listMembers(db, { status: 'active' }).map((m) => m.discordId)).toEqual(['a']);
		}));

	it('setMemberGrade で学年を変えられる', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'u1', displayName: 'okazu' });
			expect(setMemberGrade(db, 'u1', 2)?.grade).toBe(2);
			expect(setMemberGrade(db, 'u1', null)?.grade).toBeNull();
			expect(setMemberGrade(db, 'missing', 1)).toBeNull();
		}));
});

describe('サーバー設定', () => {
	it('未設定なら既定値', () =>
		withTestDatabase((db) => {
			expect(readSettings(db)).toEqual(defaultSettings());
		}));

	it('型付きの表から読み出せる', () =>
		withTestDatabase((db) => {
			db.exec('INSERT INTO config (id, fiscal_start_month) VALUES (1, 5)');
			setGradeRole(db, 1, 'r1');
			setGradeRole(db, 2, 'r2');

			expect(readSettings(db)).toEqual({
				fiscalStartMonth: 5,
				gradeRoleIds: { 1: 'r1', 2: 'r2' },
				approvalChannelId: null,
				autoRollover: false,
			});
		}));

	it('承認待ちの通知先を保存して読み出せる', () =>
		withTestDatabase((db) => {
			expect(setApprovalChannel(db, '123456789012345678').approvalChannelId).toBe('123456789012345678');
			expect(readSettings(db).approvalChannelId).toBe('123456789012345678');

			expect(setApprovalChannel(db, null).approvalChannelId).toBeNull();
		}));

	it('自動更新フラグを保存して読み出せる', () =>
		withTestDatabase((db) => {
			expect(setAutoRollover(db, true).autoRollover).toBe(true);
			expect(readSettings(db).autoRollover).toBe(true);

			expect(setAutoRollover(db, false).autoRollover).toBe(false);
			expect(readSettings(db).autoRollover).toBe(false);
		}));

	it('不正な通知先は既定値に戻す', () =>
		withTestDatabase((db) => {
			db.exec("UPDATE config SET approval_channel_id = 'not-a-channel' WHERE id = 1");

			expect(readSettings(db).approvalChannelId).toBeNull();
		}));

	it('不正な年度開始月は既定値に戻す', () =>
		withTestDatabase((db) => {
			db.exec('UPDATE config SET fiscal_start_month = 0 WHERE id = 1');

			expect(readSettings(db)).toEqual(defaultSettings());
		}));
});

describe('setGradeRole', () => {
	it('別の学年が同じロールを使っていたら書かずに相手の学年を返す', () =>
		withTestDatabase((db) => {
			setGradeRole(db, 2, 'r1');
			const result = setGradeRole(db, 3, 'r1');

			expect(result.conflictGrade).toBe(2);
			expect(result.settings.gradeRoleIds).toEqual({ 2: 'r1' });
			expect(readSettings(db).gradeRoleIds).toEqual({ 2: 'r1' });
		}));

	it('同じ学年の再設定は通る', () =>
		withTestDatabase((db) => {
			setGradeRole(db, 2, 'r1');
			const result = setGradeRole(db, 2, 'r1');

			expect(result.conflictGrade).toBeNull();
			expect(result.settings.gradeRoleIds).toEqual({ 2: 'r1' });
		}));

	it('別のロールなら通る', () =>
		withTestDatabase((db) => {
			setGradeRole(db, 2, 'r1');
			const result = setGradeRole(db, 3, 'r2');

			expect(result.conflictGrade).toBeNull();
			expect(readSettings(db).gradeRoleIds).toEqual({ 2: 'r1', 3: 'r2' });
		}));

	it('外してからなら同じロールを付けられる', () =>
		withTestDatabase((db) => {
			setGradeRole(db, 2, 'r1');
			clearGradeRole(db, 2);
			const result = setGradeRole(db, 3, 'r1');

			expect(result.conflictGrade).toBeNull();
			expect(readSettings(db).gradeRoleIds).toEqual({ 3: 'r1' });
		}));
});

describe('clearGradeRole', () => {
	it('指定した学年の対応だけを削除する', () =>
		withTestDatabase((db) => {
			setGradeRole(db, 2, 'r2');
			setGradeRole(db, 3, 'r3');

			clearGradeRole(db, 2);

			expect(readSettings(db).gradeRoleIds).toEqual({ 3: 'r3' });
		}));

	it('登録情報に残った使用しない学年（7）も削除できる', () =>
		withTestDatabase((db) => {
			setGradeRole(db, 7, 'r7');

			clearGradeRole(db, 7);

			expect(readSettings(db)).toEqual(defaultSettings());
		}));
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

	it('同じ年度の記録は上書きされる（1人1年度1行）', () =>
		withTestDatabase((db) => {
			upsertYearRecord(db, record({ grade: 2 }));
			upsertYearRecord(db, record({ grade: 3 }));

			const rows = getMemberHistory(db, 'u1');
			expect(rows).toHaveLength(1);
			expect(rows[0]?.grade).toBe(3);
		}));

	it('note は渡さなければ残る', () =>
		withTestDatabase((db) => {
			upsertYearRecord(db, record({ note: '初回' }));
			upsertYearRecord(db, record({ grade: 4 }));
			expect(getMemberHistory(db, 'u1')[0]?.note).toBe('初回');
		}));

	it('人の履歴を年度の新しい順で返す', () =>
		withTestDatabase((db) => {
			upsertYearRecord(db, record({ fiscalYear: 2025, grade: 2 }));
			upsertYearRecord(db, record({ fiscalYear: 2026, grade: 3 }));
			expect(getMemberHistory(db, 'u1').map((r) => r.fiscalYear)).toEqual([2026, 2025]);
		}));
});

describe('resetStats / resetMember', () => {
	function seed(db: TestDatabase, discordId: string) {
		upsertMember(db, {
			discordId,
			displayName: 'OKAZU',
			status: 'active',
			grade: 3,
			profile: { full_name: '岡図 太郎', student_id: '1234567' },
		});
		upsertYearRecord(db, { discordId, fiscalYear: 2026, grade: 3, status: 'active', note: null, recordedAt: 1 });
		const signature = actionInputSignatureOf('member.register.execute');
		const fieldsJson = JSON.stringify([{ label: '申請の種類', value: '入部申請' }]);
		db.exec(
			`INSERT INTO pending_actions (id, action_id, input_json, input_signature, fields_json, summary, requested_by, requested_at, expires_at, state)
				 VALUES (?, 'member.register.execute', ?, ?, ?, 's', ?, 0, ?, 'open')`,
			`pa_self_${discordId}`,
			JSON.stringify({ user: discordId }),
			signature,
			fieldsJson,
			discordId,
			Date.now() + 60_000,
		);
		db.exec(
			`INSERT INTO pending_actions (id, action_id, input_json, input_signature, fields_json, summary, requested_by, requested_at, expires_at, state)
				 VALUES (?, 'member.register.execute', ?, ?, ?, 's', 'admin', 0, ?, 'open')`,
			`pa_proxy_${discordId}`,
			JSON.stringify({ user: discordId }),
			signature,
			fieldsJson,
			Date.now() + 60_000,
		);
		db.exec(
			`INSERT INTO role_jobs (id, discord_id, role_id, op, state, attempts, not_before, last_error, created_at, updated_at)
				 VALUES (?, ?, 'r1', 'remove', 'queued', 0, 0, NULL, 0, 0)`,
			`rj_${discordId}`,
			discordId,
		);
		db.exec(
			`INSERT INTO promotion_targets (fiscal_year, discord_id, grade_from, dm_state, reminders)
				 VALUES (2026, ?, 3, 'sent', 0)`,
			discordId,
		);
	}

	it('削除されるものを数える', () =>
		withTestDatabase((db) => {
			seed(db, 'u1');
			expect(resetStats(db, 'u1')).toEqual({ profileFields: 2, yearRecords: 1, pending: 2, promotionTargets: 1, queuedRoles: 1 });
		}));

	it('登録・個人情報・履歴・承認待ち・未処理ジョブを削除する', () =>
		withTestDatabase((db) => {
			seed(db, 'u1');
			seed(db, 'u2');
			const counts = resetMember(db, 'u1');

			expect(counts).toEqual({ profileFields: 2, yearRecords: 1, pending: 2, promotionTargets: 1, queuedRoles: 1 });
			expect(getMember(db, 'u1')).toBeNull();
			expect(getProfile(db, 'u1')).toEqual({});
			expect(getMemberHistory(db, 'u1')).toEqual([]);
			expect(db.exec("SELECT id FROM pending_actions WHERE id IN ('pa_self_u1', 'pa_proxy_u1')").toArray()).toEqual([]);
			expect(db.exec("SELECT * FROM promotion_targets WHERE discord_id = 'u1'").toArray()).toEqual([]);
			expect(db.exec("SELECT id FROM role_jobs WHERE discord_id = 'u1'").toArray()).toEqual([]);

			expect(getMember(db, 'u2')).not.toBeNull();
		}));

	it('二度目は 0 件', () =>
		withTestDatabase((db) => {
			seed(db, 'u1');
			resetMember(db, 'u1');
			expect(resetStats(db, 'u1')).toEqual({ profileFields: 0, yearRecords: 0, pending: 0, promotionTargets: 0, queuedRoles: 0 });
		}));

	it('途中で削除に失敗しても、先に削除した行を復元する', () =>
		withTestDatabase((db) => {
			seed(db, 'u1');
			const before = resetStats(db, 'u1');
			db.exec(`CREATE TRIGGER reject_role_job_delete BEFORE DELETE ON role_jobs
				BEGIN SELECT RAISE(ABORT, 'role job deletion rejected'); END`);

			expect(() => resetMember(db, 'u1')).toThrow('role job deletion rejected');
			expect(getMember(db, 'u1')?.displayName).toBe('OKAZU');
			expect(resetStats(db, 'u1')).toEqual(before);
		}));
});

describe('一括進級（キャンペーン）', () => {
	const ORIGIN = 'https://example.com';

	function seed(db: TestDatabase) {
		createPromotionCampaign(db, { fiscalYear: 2026, startedAt: 1, deadlineAt: 1_000, closedAt: null, origin: ORIGIN });
		addPromotionTargets(db, 2026, [
			{ discordId: 'u1', gradeFrom: 2, gradeTo: 3, choice: 'auto', answeredAt: 1 },
			{ discordId: 'u2', gradeFrom: 4, gradeTo: 5, choice: 'auto', answeredAt: 1 },
		]);
	}

	it('対象者を並べ、DM の状態を持つ', () =>
		withTestDatabase((db) => {
			seed(db);
			expect(listPromotionTargets(db, 2026)).toHaveLength(2);
			markPromotionDm(db, 2026, 'u1', 'sent');
			expect(getPromotionTarget(db, 2026, 'u1')?.dmState).toBe('sent');
			expect(getPromotionTarget(db, 2026, 'u2')?.dmState).toBe('pending');
		}));

	it('期限で閉じても進級済みの対象は据え置き扱いにしない', () =>
		withTestDatabase((db) => {
			seed(db);
			expect(closePromotionCampaign(db, 2026, 2_000)).toBe(0);
			expect(getOpenPromotionCampaign(db)).toBeNull();
			const target = getPromotionTarget(db, 2026, 'u2');
			expect(target?.choice).toBe('auto');
			expect(target?.gradeTo).toBe(5);
		}));

	it('対象者の学年を進め、履歴と対象者を残す', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'u1', displayName: 'OKAZU', status: 'active', grade: 2 });
			upsertMember(db, { discordId: 'u2', displayName: 'KOME', status: 'active', grade: 6 });
			upsertMember(db, { discordId: 'u3', displayName: 'OB', status: 'active', grade: 10 });

			const first = startPromotionCampaign(db, { fiscalYear: 2026, startedAt: 1, deadlineAt: 1_000, origin: ORIGIN });
			expect(first.created).toBe(true);
			expect(first.targets.map((target) => target.discordId).sort()).toEqual(['u1', 'u2']);
			expect(getMember(db, 'u1')?.grade).toBe(3);
			expect(getMember(db, 'u2')?.grade).toBe(10);
			expect(getMember(db, 'u3')?.grade).toBe(10);
			expect(getMemberHistory(db, 'u2').find((record) => record.fiscalYear === 2026)?.note).toBe('卒業');
			expect(first.campaign.origin).toBe(ORIGIN);

			const second = startPromotionCampaign(db, { fiscalYear: 2027, startedAt: 2, deadlineAt: 2_000, origin: ORIGIN });
			expect(second.created).toBe(false);
			expect(second.campaign).toEqual(first.campaign);
			expect(second.targets.map((target) => target.discordId).sort()).toEqual(['u1', 'u2']);
			expect(getPromotionCampaign(db, 2027)).toBeNull();
		}));

	it('同じ年度のキャンペーンは閉じていても作り直さない', () =>
		withTestDatabase((db) => {
			createPromotionCampaign(db, { fiscalYear: 2026, startedAt: 1, deadlineAt: 1_000, closedAt: 2_000, origin: ORIGIN });
			const result = startPromotionCampaign(db, { fiscalYear: 2026, startedAt: 3, deadlineAt: 4_000, origin: ORIGIN });
			expect(result.created).toBe(false);
			expect(result.campaign.closedAt).toBe(2_000);
		}));
});
