#!/usr/bin/env node
import { existsSync, readdirSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const scriptsDir = dirname(fileURLToPath(import.meta.url));

function findRepoRoot(start) {
	let dir = start;
	for (;;) {
		if (existsSync(join(dir, 'apps/worker')) && existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
		const parent = dirname(dir);
		if (parent === dir) return resolve(start, '../../../..');
		dir = parent;
	}
}

const repoRoot = findRepoRoot(scriptsDir);

const { values } = parseArgs({
	options: {
		db: { type: 'string' },
	},
});

function discoverDb() {
	if (values.db) return resolve(values.db);
	const dir = join(repoRoot, 'apps/worker/.cloudflare/state/v3/do/discord-manager-Store');
	if (!existsSync(dir)) return null;
	const files = readdirSync(dir)
		.filter((name) => name.endsWith('.sqlite') && name !== 'metadata.sqlite')
		.map((name) => join(dir, name))
		.filter((path) => existsSync(path));
	if (files.length === 0) return null;
	files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
	if (files.length > 1) console.warn(`複数の DO SQLite が見つかりました。更新時刻が最も新しいものを使います: ${files[0]}`);
	return files[0];
}

const dbPath = discoverDb();
if (!dbPath) {
	console.error('DO の SQLite データベースが見つかりません。先に `pnpm dev` を一度起動してDOを作ってください。');
	process.exit(1);
}

console.log('cf dev が起動中だと競合するので、停止してから実行していることを確認してください。');
console.log(`DB: ${dbPath}`);

const now = Date.now();
const fiscalYear = new Date().getFullYear();
const deptA = '知能情報システム工学科(A科)';
const deptB = '生体医用システム工学科(B科)';
const deptC = '応用化学科(C科)';
const deptL = '生命工学科(L科)';
const deptM = '機械システム工学科(M科)';

function profile(name, furigana, department, gender, studentId, emailLocal) {
	return {
		full_name: name,
		furigana,
		department,
		gender,
		student_id: studentId,
		email: `${emailLocal}@example.invalid`,
		emergency_phone: '090-0000-0000',
		insurance: '有',
		note: '開発用ダミーデータ',
	};
}

const activeMembers = [
	{
		discordId: '900000000000000011',
		displayName: '山田太郎',
		username: 'yamada-taro',
		grade: 1,
		profile: profile('山田太郎', 'ヤマダタロウ', deptA, '男性', 'T0000001', 'yamada-taro'),
	},
	{
		discordId: '900000000000000012',
		displayName: '佐藤花子',
		username: 'sato-hanako',
		grade: 2,
		profile: profile('佐藤花子', 'サトウハナコ', deptB, '女性', 'T0000002', 'sato-hanako'),
	},
	{
		discordId: '900000000000000013',
		displayName: '鈴木一郎',
		username: 'suzuki-ichiro',
		grade: 3,
		profile: profile('鈴木一郎', 'スズキイチロウ', deptC, '男性', 'T0000003', 'suzuki-ichiro'),
	},
	{
		discordId: '900000000000000014',
		displayName: '高橋美咲',
		username: 'takahashi-misaki',
		grade: 4,
		profile: profile('高橋美咲', 'タカハシミサキ', deptM, '女性', 'T0000004', 'takahashi-misaki'),
	},
	{
		discordId: '900000000000000015',
		displayName: '田中健一',
		username: 'tanaka-kenichi',
		grade: 5,
		profile: profile('田中健一', 'タナカケンイチ', deptL, '男性', 'T0000005', 'tanaka-kenichi'),
	},
];

const pendingMember = {
	discordId: '900000000000000016',
	displayName: '開発用保留部員',
	username: 'dev-pending',
	grade: 1,
	profile: { full_name: '開発用保留部員', department: deptA },
};

const applicants = [
	{
		id: 'dev-seed-apply-021',
		user: '900000000000000021',
		displayName: '中村葵',
		username: 'nakamura-aoi',
		grade: 1,
		profile: profile('中村葵', 'ナカムラアオイ', deptB, '女性', 'T0000021', 'nakamura-aoi'),
	},
	{
		id: 'dev-seed-apply-022',
		user: '900000000000000022',
		displayName: '小林凛',
		username: 'kobayashi-rin',
		grade: 2,
		profile: profile('小林凛', 'コバヤシリン', deptL, '女性', 'T0000022', 'kobayashi-rin'),
	},
];

const db = new DatabaseSync(dbPath);
try {
	db.exec('BEGIN');
	const configColumns = db
		.prepare('PRAGMA table_info(config)')
		.all()
		.map((row) => row.name);
	if (!configColumns.includes('auto_rollover')) {
		throw new Error(
			'config に auto_rollover 列がありません。マイグレーションが完了していない可能性があります。先に `pnpm dev` を起動して `curl -H "Authorization: Bearer <DASHBOARD_TOKEN>" http://127.0.0.1:8787/api/members` で DO を初期化してから停止し、seed.mjs を再実行してください。',
		);
	}

	const upsertMember = db.prepare(`
		INSERT INTO members (discord_id, display_name, username, status, grade, joined_at, approved_at, left_at, consent_at, source, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, 'dev-seed', ?)
		ON CONFLICT(discord_id) DO UPDATE SET
			display_name = excluded.display_name,
			username = excluded.username,
			status = excluded.status,
			grade = excluded.grade,
			joined_at = excluded.joined_at,
			approved_at = excluded.approved_at,
			left_at = NULL,
			consent_at = excluded.consent_at,
			source = 'dev-seed',
			updated_at = excluded.updated_at
	`);
	const upsertProfile = db.prepare(`
		INSERT INTO member_profile_fields (discord_id, field_key, value, updated_at)
		VALUES (?, ?, ?, ?)
		ON CONFLICT(discord_id, field_key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
	`);
	const upsertYear = db.prepare(`
		INSERT INTO member_year_records (discord_id, fiscal_year, grade, status, note, recorded_at)
		VALUES (?, ?, ?, 'active', NULL, ?)
		ON CONFLICT(discord_id, fiscal_year) DO UPDATE SET grade = excluded.grade, status = 'active', note = NULL, recorded_at = excluded.recorded_at
	`);

	for (const member of activeMembers) {
		upsertMember.run(member.discordId, member.displayName, member.username, 'active', member.grade, now, now, now, now);
		for (const [key, value] of Object.entries(member.profile)) upsertProfile.run(member.discordId, key, value, now);
		upsertYear.run(member.discordId, fiscalYear, member.grade, now);
	}

	upsertMember.run(
		pendingMember.discordId,
		pendingMember.displayName,
		pendingMember.username,
		'pending',
		pendingMember.grade,
		now,
		null,
		now,
		now,
	);
	for (const [key, value] of Object.entries(pendingMember.profile)) upsertProfile.run(pendingMember.discordId, key, value, now);

	db.prepare(`
		INSERT INTO config (id, fiscal_start_month, approval_channel_id, auto_rollover)
		VALUES (1, 4, '900000000000000201', 1)
		ON CONFLICT(id) DO UPDATE SET fiscal_start_month = 4, approval_channel_id = '900000000000000201', auto_rollover = 1
	`).run();

	const upsertGradeRole = db.prepare(`
		INSERT INTO grade_roles (grade, role_id) VALUES (?, ?)
		ON CONFLICT(grade) DO UPDATE SET role_id = excluded.role_id
	`);
	for (const [grade, roleId] of [
		[1, '900000000000000111'],
		[2, '900000000000000112'],
		[3, '900000000000000113'],
		[4, '900000000000000114'],
	]) {
		upsertGradeRole.run(grade, roleId);
	}

	const insertPending = db.prepare(`
		INSERT OR IGNORE INTO pending_actions
			(id, action_id, input_json, input_signature, fields_json, summary, requested_by, requested_at, expires_at, state, resolved_by, resolved_at)
		VALUES (?, ?, ?, NULL, ?, ?, 'dev-seed', ?, ?, 'open', NULL, NULL)
	`);
	const expiresAt = now + 7 * 24 * 60 * 60 * 1000;
	for (const applicant of applicants) {
		const gradeText = `学部${applicant.grade}年`;
		const input = {
			user: applicant.user,
			display_name: applicant.displayName,
			username: applicant.username,
			grade: applicant.grade,
			full_name: applicant.profile.full_name,
			student_id: applicant.profile.student_id,
			profile: applicant.profile,
			activate: true,
		};
		const fields = [
			{ label: '申請の種類', value: '入部申請' },
			{ label: '申請者', value: `<@${applicant.user}>` },
			{ label: '表示名', value: applicant.displayName },
			{ label: '学年', value: gradeText },
		];
		const summary = [`入部申請: <@${applicant.user}>`, `表示名: ${applicant.displayName}`, `学年: ${gradeText}`].join('\n');
		insertPending.run(applicant.id, 'member.register.execute', JSON.stringify(input), JSON.stringify(fields), summary, now, expiresAt);
	}

	insertPending.run(
		'dev-seed-grade-change-011',
		'member.grade',
		JSON.stringify({ user: '900000000000000011', grade: 2 }),
		JSON.stringify([
			{ label: '対象', value: '<@900000000000000011>' },
			{ label: '変更後の学年', value: '学部2年' },
		]),
		'学年の変更（開発用ダミー）\n対象: <@900000000000000011>\n変更後の学年: 学部2年',
		now,
		expiresAt,
	);

	db.prepare(`
		INSERT INTO role_jobs (id, discord_id, role_id, op, state, attempts, not_before, last_error, created_at, updated_at)
		VALUES ('dev-seed-role-job-1', '900000000000000011', '900000000000000114', 'remove', 'queued', 0, ?, NULL, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			discord_id = excluded.discord_id,
			role_id = excluded.role_id,
			op = 'remove',
			state = 'queued',
			attempts = 0,
			not_before = excluded.not_before,
			last_error = NULL,
			updated_at = excluded.updated_at
	`).run(now + 365 * 24 * 60 * 60 * 1000, now, now);

	db.exec('COMMIT');
	console.log(
		`投入完了: members=${activeMembers.length + 1}（active ${activeMembers.length} / pending 1）, pending_actions=3, role_jobs=1, grade_roles=4, config=1`,
	);
} catch (error) {
	try {
		db.exec('ROLLBACK');
	} catch {}
	console.error(`seed に失敗しました: ${error instanceof Error ? error.message : String(error)}`);
	process.exitCode = 1;
} finally {
	db.close();
}
