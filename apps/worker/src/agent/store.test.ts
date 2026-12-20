import { env, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REGISTER_EXECUTE_ACTION_ID } from '../domain/apply';
import { actionInputSignatureOf } from '../actions/registry';
import '../actions/index';
import type { Store } from './store';
import { JOB_QUEUE_BACKOFF_MS } from './job-queue';
import { ROLE_QUEUE_SPACING_MS } from './role-queue';

let sequence = 0;

function storeStub(): DurableObjectStub<Store> {
	sequence += 1;
	const namespace = env.STORE as unknown as DurableObjectNamespace<Store>;
	return namespace.get(namespace.idFromName(`store:${Date.now()}${String(sequence).padStart(4, '0')}`));
}

function insertRoleJob(sql: SqlStorage, input: { id: string; roleId: string; createdAt: number }): void {
	sql.exec(
		`INSERT INTO role_jobs (id, discord_id, role_id, op, state, attempts, not_before, last_error, created_at, updated_at)
			 VALUES (?, 'u1', ?, 'add', 'queued', 0, ?, NULL, ?, ?)`,
		input.id,
		input.roleId,
		input.createdAt,
		input.createdAt,
		input.createdAt,
	);
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('Store', () => {
	it('初期化時にスキーマのマイグレーションを適用する', async () => {
		const hashes = await runInDurableObject(storeStub(), (_instance, state) =>
			state.storage.sql
				.exec<{ hash: string }>('SELECT hash FROM __drizzle_migrations')
				.toArray()
				.map((row) => row.hash),
		);

		expect(hashes).toHaveLength(7);
	});

	it('承認通知メッセージを記録して申請ごとに列挙できる', async () => {
		const messages = await runInDurableObject(storeStub(), (instance) => {
			const created = instance.createPending({
				actionId: 'member.register.execute',
				input: {},
				inputSignature: actionInputSignatureOf('member.register.execute'),
				fields: [{ label: '申請の種類', value: '入部申請' }],
				summary: '入部申請',
				requestedBy: 'u1',
			});
			instance.recordPendingApprovalMessage(created.id, { channelId: 'c1', messageId: 'm1' });
			instance.recordPendingApprovalMessage(created.id, { channelId: 'c1', messageId: 'm1' });
			instance.recordPendingApprovalMessage(created.id, { channelId: 'c2', messageId: 'm2' });
			return instance.listPendingApprovalMessages(created.id);
		});

		expect(messages).toEqual([
			{ channelId: 'c1', messageId: 'm1' },
			{ channelId: 'c2', messageId: 'm2' },
		]);
	});

	it('ロールカタログはロール一覧と bot のロールをキャッシュする', async () => {
		const stub = storeStub();
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.endsWith('/roles')) {
				return Response.json([
					{ id: 'r1', name: '運営', position: 5, managed: false, colors: { primary_color: 1 } },
					{ id: 'r2', name: '管理者', position: 12, managed: false, colors: { primary_color: 0 } },
					{ id: 'bot', name: 'BOT', position: 7, managed: true, colors: { primary_color: 0 } },
				]);
			}
			if (url.endsWith('/users/@me')) return Response.json({ id: 'bot-id' });
			if (url.endsWith('/members/bot-id')) return Response.json({ roles: ['bot'] });
			throw new Error(`unexpected request: ${url}`);
		});

		const first = await runInDurableObject(stub, (instance) => instance.getGuildRoleCatalog());
		const second = await runInDurableObject(stub, (instance) => instance.getGuildRoleCatalog());

		expect(first.assignable).toEqual([{ id: 'r1', name: '運営', color: 1, position: 5 }]);
		expect(first.blocked).toContainEqual({ id: 'r2', name: '管理者', reason: 'above-bot' });
		expect(first.blocked).toContainEqual({ id: 'bot', name: 'BOT', reason: 'managed' });
		expect(second).toEqual(first);
		expect(fetchSpy).toHaveBeenCalledTimes(3);
	});

	it('単発のロール操作をキューに積み、alarm を予約する', async () => {
		const stub = storeStub();
		const first = await runInDurableObject(stub, (instance) => instance.enqueueRoleOp({ discordId: 'u1', roleId: 'r1', op: 'add' }));
		const duplicate = await runInDurableObject(stub, (instance) => instance.enqueueRoleOp({ discordId: 'u1', roleId: 'r1', op: 'add' }));
		const reversed = await runInDurableObject(stub, (instance) => instance.enqueueRoleOp({ discordId: 'u1', roleId: 'r1', op: 'remove' }));
		const { jobs, alarm } = await runInDurableObject(stub, async (_instance, state) => ({
			jobs: state.storage.sql.exec<{ role_id: string; op: string }>('SELECT role_id, op FROM role_jobs').toArray(),
			alarm: await state.storage.getAlarm(),
		}));

		expect(first).toEqual({ queued: true });
		expect(duplicate).toEqual({ queued: false });
		expect(reversed).toEqual({ queued: true });
		expect(jobs).toEqual([{ role_id: 'r1', op: 'remove' }]);
		expect(alarm).not.toBeNull();
	});

	it('処理するものが無ければ alarm を残さない', async () => {
		const stub = storeStub();
		await runInDurableObject(stub, async (_instance, state) => {
			await state.storage.setAlarm(Date.now());
		});

		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect(await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm())).toBeNull();
	});

	it('alarm はロールジョブを1件だけ処理し、間隔を空けて次を予約する', async () => {
		const stub = storeStub();
		const now = Date.now();
		await runInDurableObject(stub, async (_instance, state) => {
			insertRoleJob(state.storage.sql, { id: 'rj1', roleId: 'r1', createdAt: now });
			insertRoleJob(state.storage.sql, { id: 'rj2', roleId: 'r2', createdAt: now + 1 });
			await state.storage.setAlarm(now);
		});

		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		const firedAt = Date.now();

		const { jobs, alarm } = await runInDurableObject(stub, async (_instance, state) => ({
			jobs: state.storage.sql.exec<{ id: string; state: string }>('SELECT id, state FROM role_jobs ORDER BY created_at').toArray(),
			alarm: await state.storage.getAlarm(),
		}));

		expect(jobs).toEqual([
			{ id: 'rj1', state: 'done' },
			{ id: 'rj2', state: 'queued' },
		]);
		expect(alarm).toBeGreaterThan(firedAt);
		expect(alarm).toBeLessThanOrEqual(firedAt + ROLE_QUEUE_SPACING_MS + 100);

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [input, init] = fetchSpy.mock.calls[0]!;
		const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		expect(url).toContain('/members/u1/roles/r1');
		expect(init?.method).toBe('PUT');
	});

	it('alarm は再同期に失敗したら待って積み直す', async () => {
		const stub = storeStub();
		const now = Date.now();
		await runInDurableObject(stub, async (_instance, state) => {
			state.storage.sql.exec(
				`INSERT INTO members (discord_id, display_name, status, grade, joined_at, approved_at, left_at, consent_at, source, updated_at, username)
				 VALUES ('u1', 'u1', 'active', 1, ?, ?, NULL, NULL, NULL, ?, NULL)`,
				now,
				now,
				now,
			);
			state.storage.sql.exec(
				`INSERT INTO role_resync_jobs (discord_id, state, attempts, not_before, last_error, created_at, updated_at)
				 VALUES ('u1', 'queued', 0, ?, NULL, ?, ?)`,
				now,
				now,
				now,
			);
			await state.storage.setAlarm(now);
		});

		// Response は DO のコンテキストで作る必要があるため、呼ばれたときに生成する。
		vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(new Response('boom', { status: 500 })));
		expect(await runDurableObjectAlarm(stub)).toBe(true);

		const job = await runInDurableObject(
			stub,
			(_instance, state) =>
				state.storage.sql
					.exec<{ state: string; attempts: number; last_error: string | null; not_before: number }>(
						'SELECT state, attempts, last_error, not_before FROM role_resync_jobs WHERE discord_id = ?',
						'u1',
					)
					.toArray()[0],
		);

		expect(job?.state).toBe('queued');
		expect(job?.attempts).toBe(1);
		expect(job?.not_before).toBeGreaterThan(now + JOB_QUEUE_BACKOFF_MS - 1_000);
		expect(job?.last_error).toContain('500');
	});

	it('学年ロールの対応を保存すると、その学年の在籍者だけを再同期キューに積む', async () => {
		const stub = storeStub();
		const now = Date.now();
		await runInDurableObject(stub, (_instance, state) => {
			for (const [id, grade, status] of [
				['u1', 2, 'active'],
				['u2', 3, 'active'],
				['u3', 2, 'left'],
			] as const) {
				state.storage.sql.exec(
					`INSERT INTO members (discord_id, display_name, status, grade, joined_at, approved_at, left_at, consent_at, source, updated_at, username)
					 VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, NULL)`,
					id,
					id,
					status,
					grade,
					now,
					now,
					now,
				);
			}
		});

		const result = await runInDurableObject(stub, (instance) => instance.setGradeRole(2, 'r1'));

		expect(result).toMatchObject({ conflictGrade: null, enqueued: 1 });
		const queued = await runInDurableObject(stub, (_instance, state) =>
			state.storage.sql.exec<{ discord_id: string }>('SELECT discord_id FROM role_resync_jobs ORDER BY discord_id').toArray(),
		);
		expect(queued.map((row) => row.discord_id)).toEqual(['u1']);
		expect(await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm())).not.toBeNull();
	});

	it('重複した対応は保存せず、再同期も積まない', async () => {
		const stub = storeStub();
		await runInDurableObject(stub, (instance) => instance.setGradeRole(2, 'r1'));

		const result = await runInDurableObject(stub, (instance) => instance.setGradeRole(3, 'r1'));

		expect(result).toMatchObject({ conflictGrade: 2, enqueued: 0 });
		expect(await runInDurableObject(stub, (instance) => instance.getSettings())).toMatchObject({ gradeRoleIds: { 2: 'r1' } });
	});

	it('対応するロールを変えると、前のロールを外すジョブも積む', async () => {
		const stub = storeStub();
		const now = Date.now();
		await runInDurableObject(stub, (_instance, state) => {
			state.storage.sql.exec(
				`INSERT INTO members (discord_id, display_name, status, grade, joined_at, approved_at, left_at, consent_at, source, updated_at, username)
				 VALUES ('u1', 'u1', 'active', 2, ?, ?, NULL, NULL, NULL, ?, NULL)`,
				now,
				now,
				now,
			);
		});
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (!url.endsWith('/roles')) throw new Error(`unexpected request: ${url}`);
			return new Response(JSON.stringify([{ id: 'r1' }, { id: 'r2' }]), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			});
		});

		await runInDurableObject(stub, (instance) => instance.setGradeRole(2, 'r1'));
		const result = await runInDurableObject(stub, (instance) => instance.setGradeRole(2, 'r2'));

		expect(result).toMatchObject({ enqueued: 1 });
		const jobs = await runInDurableObject(stub, (_instance, state) =>
			state.storage.sql.exec<{ role_id: string; op: string }>('SELECT role_id, op FROM role_jobs ORDER BY role_id').toArray(),
		);
		expect(jobs).toEqual([{ role_id: 'r1', op: 'remove' }]);
	});

	it('再同期の処理中に学年ロールの対応が変わっても、新しい対応で積み直す', async () => {
		const stub = storeStub();
		const now = Date.now();
		await runInDurableObject(stub, (_instance, state) => {
			state.storage.sql.exec(
				`INSERT INTO members (discord_id, display_name, status, grade, joined_at, approved_at, left_at, consent_at, source, updated_at, username)
				 VALUES ('u1', 'u1', 'active', 2, ?, ?, NULL, NULL, NULL, ?, NULL)`,
				now,
				now,
				now,
			);
		});

		const roles = new Set<string>(['r1']);
		let blockMemberFetch = false;
		let memberFetchStarted = false;
		const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			const method = init?.method ?? 'GET';
			if (url.endsWith('/roles') && method === 'GET') {
				return Response.json([{ id: 'r1' }, { id: 'r2' }]);
			}
			if (url.includes('/members/u1') && !url.includes('/roles/')) {
				if (blockMemberFetch) {
					memberFetchStarted = true;
					await sleep(300);
				}
				return Response.json({ user: { username: 'u1' }, roles: [...roles] });
			}
			const match = /\/members\/u1\/roles\/(r\d)$/.exec(url);
			if (match) {
				if (method === 'PUT') roles.add(match[1]!);
				if (method === 'DELETE') roles.delete(match[1]!);
				return new Response(null, { status: 204 });
			}
			throw new Error(`unexpected ${method} ${url}`);
		});

		await runInDurableObject(stub, (instance) => instance.setGradeRole(2, 'r1'));
		for (let i = 0; i < 20; i += 1) {
			if (!(await runDurableObjectAlarm(stub))) break;
		}
		expect([...roles]).toEqual(['r1']);

		// ダッシュボードの保存は DELETE → PUT の順に届く。DELETE の再同期が会員を取得して
		// いる間に PUT が割り込み、その積み込みが queued 判定で弾かれる状況を作る。
		await runInDurableObject(stub, (instance) => instance.clearGradeRole(2));
		blockMemberFetch = true;
		const alarmRun = runDurableObjectAlarm(stub);
		while (!memberFetchStarted) await sleep(5);
		await runInDurableObject(stub, (instance) => instance.setGradeRole(2, 'r2'));
		await alarmRun;

		for (let i = 0; i < 20; i += 1) {
			if (!(await runDurableObjectAlarm(stub))) break;
		}

		expect([...roles]).toEqual(['r2']);
	});

	it('再同期が積んだロールジョブのために次回の alarm を残す', async () => {
		const stub = storeStub();
		const now = Date.now();
		await runInDurableObject(stub, async (_instance, state) => {
			state.storage.sql.exec(
				`INSERT INTO members (discord_id, display_name, status, grade, joined_at, approved_at, left_at, consent_at, source, updated_at, username)
				 VALUES ('u1', 'u1', 'active', 2, ?, ?, NULL, NULL, NULL, ?, NULL)`,
				now,
				now,
				now,
			);
			state.storage.sql.exec("INSERT INTO grade_roles (grade, role_id) VALUES (2, 'r1')");
			state.storage.sql.exec(
				`INSERT INTO role_resync_jobs (discord_id, state, attempts, not_before, last_error, created_at, updated_at)
				 VALUES ('u1', 'queued', 0, ?, NULL, ?, ?)`,
				now,
				now,
				now,
			);
			// alarm 実行中に getAlarm() が見せる「実行中の（過去の）予約」を再現する。
			await state.storage.setAlarm(now - 1_000);
		});

		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.endsWith('/roles') && (init?.method ?? 'GET') === 'GET') {
				return Response.json([{ id: 'r1' }]);
			}
			if (url.includes('/members/u1') && !url.includes('/roles/')) {
				return Response.json({ user: { username: 'u1' }, roles: [] });
			}
			throw new Error(`unexpected request: ${url}`);
		});

		await runInDurableObject(stub, (instance) => instance.alarm());

		const { queued, alarm } = await runInDurableObject(stub, async (_instance, state) => ({
			queued: state.storage.sql.exec<{ op: string }>("SELECT op FROM role_jobs WHERE state = 'queued'").toArray(),
			alarm: await state.storage.getAlarm(),
		}));
		expect(queued).toEqual([{ op: 'add' }]);
		expect(alarm).not.toBeNull();
		expect(alarm!).toBeGreaterThan(Date.now());
	});

	it('対応を削除すると、そのロールを外すジョブを積む', async () => {
		const stub = storeStub();
		const now = Date.now();
		await runInDurableObject(stub, (_instance, state) => {
			state.storage.sql.exec(
				`INSERT INTO members (discord_id, display_name, status, grade, joined_at, approved_at, left_at, consent_at, source, updated_at, username)
				 VALUES ('u1', 'u1', 'active', 2, ?, ?, NULL, NULL, NULL, ?, NULL)`,
				now,
				now,
				now,
			);
			state.storage.sql.exec("INSERT INTO grade_roles (grade, role_id) VALUES (2, 'r1')");
		});
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (!url.endsWith('/roles')) throw new Error(`unexpected request: ${url}`);
			return new Response(JSON.stringify([{ id: 'r1' }]), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			});
		});

		const result = await runInDurableObject(stub, (instance) => instance.clearGradeRole(2));

		expect(result).toMatchObject({ enqueued: 1, settings: { gradeRoleIds: {} } });
		const jobs = await runInDurableObject(stub, (_instance, state) =>
			state.storage.sql.exec<{ role_id: string; op: string }>('SELECT role_id, op FROM role_jobs').toArray(),
		);
		expect(jobs).toEqual([{ role_id: 'r1', op: 'remove' }]);
	});

	it('全員を再同期しても、削除済みロールの対応は変更しない', async () => {
		const stub = storeStub();
		const now = Date.now();
		await runInDurableObject(stub, (_instance, state) => {
			state.storage.sql.exec("INSERT INTO grade_roles (grade, role_id) VALUES (2, 'r-gone')");
			state.storage.sql.exec(
				`INSERT INTO members (discord_id, display_name, status, grade, joined_at, approved_at, left_at, consent_at, source, updated_at, username)
				 VALUES ('u1', 'u1', 'active', 2, ?, ?, NULL, NULL, NULL, ?, NULL)`,
				now,
				now,
				now,
			);
		});
		const fetchSpy = vi.spyOn(globalThis, 'fetch');

		const result = await runInDurableObject(stub, (instance) => instance.enqueueRoleResync());

		expect(result.enqueued).toBe(1);
		expect(fetchSpy).not.toHaveBeenCalled();
		expect(await runInDurableObject(stub, (instance) => instance.getSettings())).toMatchObject({ gradeRoleIds: { 2: 'r-gone' } });
	});

	it('対応先のロールが Discord に無ければ、付与ジョブを積まない', async () => {
		const stub = storeStub();
		const now = Date.now();
		await runInDurableObject(stub, (_instance, state) => {
			state.storage.sql.exec(
				`INSERT INTO members (discord_id, display_name, status, grade, joined_at, approved_at, left_at, consent_at, source, updated_at, username)
				 VALUES ('u1', 'u1', 'active', 2, ?, ?, NULL, NULL, NULL, ?, NULL)`,
				now,
				now,
				now,
			);
			state.storage.sql.exec("INSERT INTO grade_roles (grade, role_id) VALUES (2, 'r-gone')");
		});
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.endsWith('/roles')) {
				return new Response(JSON.stringify([{ id: 'r-keep', name: '在籍' }]), {
					status: 200,
					headers: { 'content-type': 'application/json' },
				});
			}
			if (url.includes('/members/u1')) {
				return new Response(JSON.stringify({ roles: [], user: { username: 'u1' } }), {
					status: 200,
					headers: { 'content-type': 'application/json' },
				});
			}
			throw new Error(`unexpected request: ${url}`);
		});

		const result = await runInDurableObject(stub, (instance) => instance.syncMemberRoles('u1'));

		expect(result).toEqual({ queued: 0, blocker: 'missing-role' });
		const jobs = await runInDurableObject(stub, (_instance, state) =>
			state.storage.sql.exec<{ id: string }>('SELECT id FROM role_jobs').toArray(),
		);
		expect(jobs).toEqual([]);
	});

	it('1人分の学年ロールをその場で付与し、実際の結果を返す', async () => {
		const stub = storeStub();
		const now = Date.now();
		await runInDurableObject(stub, (_instance, state) => {
			state.storage.sql.exec(
				`INSERT INTO members (discord_id, display_name, status, grade, joined_at, approved_at, left_at, consent_at, source, updated_at, username)
				 VALUES ('u1', 'u1', 'active', 2, ?, ?, NULL, NULL, NULL, ?, NULL)`,
				now,
				now,
				now,
			);
			state.storage.sql.exec("INSERT INTO grade_roles (grade, role_id) VALUES (2, 'r2')");
		});
		const calls: string[] = [];
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.endsWith('/roles')) {
				return new Response(JSON.stringify([{ id: 'r2', name: '2年', managed: false }]), {
					status: 200,
					headers: { 'content-type': 'application/json' },
				});
			}
			if (url.includes('/members/u1/roles/r2') && init?.method === 'PUT') {
				calls.push('PUT r2');
				return new Response(null, { status: 204 });
			}
			if (url.includes('/members/u1') && (init?.method ?? 'GET') === 'GET') {
				return new Response(JSON.stringify({ roles: [], user: { username: 'u1' } }), {
					status: 200,
					headers: { 'content-type': 'application/json' },
				});
			}
			throw new Error(`unexpected request: ${init?.method ?? 'GET'} ${url}`);
		});

		const result = await runInDurableObject(stub, (instance) => instance.applyMemberRoles('u1'));

		expect(result).toEqual({ blocker: null, added: ['r2'], removed: [], queued: 0, error: null });
		expect(calls).toEqual(['PUT r2']);
		const jobs = await runInDurableObject(stub, (_instance, state) =>
			state.storage.sql.exec<{ id: string }>('SELECT id FROM role_jobs').toArray(),
		);
		expect(jobs).toEqual([]);
	});

	it('その場の付与に一時的に失敗したら理由を返し、再試行キューに積む', async () => {
		const stub = storeStub();
		const now = Date.now();
		await runInDurableObject(stub, (_instance, state) => {
			state.storage.sql.exec(
				`INSERT INTO members (discord_id, display_name, status, grade, joined_at, approved_at, left_at, consent_at, source, updated_at, username)
				 VALUES ('u1', 'u1', 'active', 2, ?, ?, NULL, NULL, NULL, ?, NULL)`,
				now,
				now,
				now,
			);
			state.storage.sql.exec("INSERT INTO grade_roles (grade, role_id) VALUES (2, 'r2')");
		});
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.endsWith('/roles')) {
				return new Response(JSON.stringify([{ id: 'r2', name: '2年', managed: false }]), {
					status: 200,
					headers: { 'content-type': 'application/json' },
				});
			}
			if (url.includes('/members/u1/roles/r2') && init?.method === 'PUT') {
				return new Response(JSON.stringify({ message: 'server error' }), { status: 500 });
			}
			if (url.includes('/members/u1') && (init?.method ?? 'GET') === 'GET') {
				return new Response(JSON.stringify({ roles: [], user: { username: 'u1' } }), {
					status: 200,
					headers: { 'content-type': 'application/json' },
				});
			}
			throw new Error(`unexpected request: ${init?.method ?? 'GET'} ${url}`);
		});

		const result = await runInDurableObject(stub, (instance) => instance.applyMemberRoles('u1'));

		expect(result).toMatchObject({ blocker: null, added: [], removed: [], queued: 1 });
		expect(result.error).toContain('500');
		const jobs = await runInDurableObject(stub, (_instance, state) =>
			state.storage.sql.exec<{ role_id: string; op: string; state: string }>('SELECT role_id, op, state FROM role_jobs').toArray(),
		);
		expect(jobs).toEqual([{ role_id: 'r2', op: 'add', state: 'queued' }]);
	});

	it('1人を同期すると、在籍を確認して学年ロールの再同期を積む', async () => {
		const stub = storeStub();
		const now = Date.now();
		await runInDurableObject(stub, (_instance, state) => {
			state.storage.sql.exec(
				`INSERT INTO members (discord_id, display_name, status, grade, joined_at, approved_at, left_at, consent_at, source, updated_at, username)
				 VALUES ('u1', 'u1', 'active', 2, ?, ?, NULL, NULL, NULL, ?, NULL)`,
				now,
				now,
				now,
			);
		});
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (!url.includes('/members/u1')) throw new Error(`unexpected request: ${url}`);
			return new Response(JSON.stringify({ roles: [], user: { username: 'u1-new' } }), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			});
		});

		const result = await runInDurableObject(stub, (instance) => instance.syncMembers('u1'));

		expect(result).toEqual({ checked: 1, left: 0, reactivated: 0, enqueued: 1 });
		const member = await runInDurableObject(stub, (instance) => instance.getMember('u1'));
		expect(member?.username).toBe('u1-new');
		const resync = await runInDurableObject(stub, (_instance, state) =>
			state.storage.sql.exec<{ discord_id: string; state: string }>('SELECT discord_id, state FROM role_resync_jobs').toArray(),
		);
		expect(resync).toEqual([{ discord_id: 'u1', state: 'queued' }]);
	});

	it('1人を同期してサーバーにいなければ、退会に遷移して再同期は積まない', async () => {
		const stub = storeStub();
		const now = Date.now();
		await runInDurableObject(stub, (_instance, state) => {
			state.storage.sql.exec(
				`INSERT INTO members (discord_id, display_name, status, grade, joined_at, approved_at, left_at, consent_at, source, updated_at, username)
				 VALUES ('u1', 'u1', 'active', 2, ?, ?, NULL, NULL, NULL, ?, NULL)`,
				now,
				now,
				now,
			);
		});
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (!url.includes('/members/u1')) throw new Error(`unexpected request: ${url}`);
			return new Response(JSON.stringify({ message: 'Unknown Member' }), {
				status: 404,
				headers: { 'content-type': 'application/json' },
			});
		});

		const result = await runInDurableObject(stub, (instance) => instance.syncMembers('u1'));

		expect(result).toEqual({ checked: 1, left: 1, reactivated: 0, enqueued: 0 });
		const member = await runInDurableObject(stub, (instance) => instance.getMember('u1'));
		expect(member?.status).toBe('left');
		const resync = await runInDurableObject(stub, (_instance, state) =>
			state.storage.sql.exec<{ discord_id: string }>('SELECT discord_id FROM role_resync_jobs').toArray(),
		);
		expect(resync).toEqual([]);
	});

	it('全員同期が成功したときだけ最終同期時刻と起点を更新する', async () => {
		const stub = storeStub();
		const now = Date.now();
		await runInDurableObject(stub, (_instance, state) => {
			state.storage.sql.exec(
				`INSERT INTO members (discord_id, display_name, status, grade, joined_at, approved_at, left_at, consent_at, source, updated_at, username)
				 VALUES ('u1', 'u1', 'active', 2, ?, ?, NULL, NULL, NULL, ?, NULL)`,
				now,
				now,
				now,
			);
		});
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (!url.includes('/members/u1')) throw new Error(`unexpected request: ${url}`);
			return new Response(JSON.stringify({ roles: [], user: { username: 'u1' } }), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			});
		});

		expect(await stub.getSyncState()).toEqual({ lastSyncedAt: null, lastSyncSource: null });
		await stub.syncMembers('u1', 'manual');
		expect(await stub.getSyncState()).toEqual({ lastSyncedAt: null, lastSyncSource: null });

		await stub.syncMembers(undefined, 'auto');
		const auto = await stub.getSyncState();
		expect(auto.lastSyncSource).toBe('auto');
		expect(auto.lastSyncedAt).toBeGreaterThanOrEqual(now);

		await stub.syncMembers(undefined, 'manual');
		const manual = await stub.getSyncState();
		expect(manual.lastSyncSource).toBe('manual');
		expect(manual.lastSyncedAt).toBeGreaterThanOrEqual(auto.lastSyncedAt ?? 0);
	});

	it('入部申請は同時に来ても1件しか作らない', async () => {
		const stub = storeStub();
		const input = {
			user: 'u1',
			actionId: REGISTER_EXECUTE_ACTION_ID,
			input: { user: 'u1' },
			inputSignature: actionInputSignatureOf(REGISTER_EXECUTE_ACTION_ID),
			fields: [{ label: '申請の種類', value: '入部申請' }],
			summary: '入部申請',
			requestedBy: 'u1',
		};

		const results = await Promise.all([stub.createApplyPending(input), stub.createApplyPending(input)]);

		expect(results.filter((result) => result.created)).toHaveLength(1);
	});
});
