import { env, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REGISTER_EXECUTE_ACTION_ID } from '../domain/apply';
import type { GuildAgent } from './guild-agent';
import { JOB_QUEUE_BACKOFF_MS } from './job-queue';
import { ROLE_QUEUE_SPACING_MS } from './role-queue';
import { MIGRATIONS } from './legacy-migrations';

let sequence = 0;

/** テストごとに別のギルド ID を使い、Durable Object の保存内容を共有しない。 */
function guildStub(): DurableObjectStub<GuildAgent> {
	sequence += 1;
	const namespace = env.GUILD_AGENT as unknown as DurableObjectNamespace<GuildAgent>;
	return namespace.get(namespace.idFromName(`guild:${Date.now()}${String(sequence).padStart(4, '0')}`));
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

describe('GuildAgent', () => {
	it('初期化時に旧スキーマと Drizzle のマイグレーションを適用する', async () => {
		const result = await runInDurableObject(guildStub(), (_instance, state) => ({
			version: Number(
				state.storage.sql.exec<{ value: string }>("SELECT value FROM schema_meta WHERE key = 'schema_version'").toArray()[0]?.value,
			),
			drizzle: state.storage.sql
				.exec<{ hash: string }>('SELECT hash FROM __drizzle_migrations')
				.toArray()
				.map((row) => row.hash),
		}));

		expect(result.version).toBe(MIGRATIONS.at(-1)?.version);
		expect(result.drizzle).toEqual(['legacy']);
	});

	it('処理するものが無ければ alarm を残さない', async () => {
		const stub = guildStub();
		await runInDurableObject(stub, async (_instance, state) => {
			await state.storage.setAlarm(Date.now());
		});

		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect(await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm())).toBeNull();
	});

	it('alarm はロールジョブを1件だけ処理し、間隔を空けて次を予約する', async () => {
		const stub = guildStub();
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
		const stub = guildStub();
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

	it('入部申請は同時に来ても1件しか作らない', async () => {
		const stub = guildStub();
		const input = {
			user: 'u1',
			actionId: REGISTER_EXECUTE_ACTION_ID,
			input: { user: 'u1' },
			summary: '入部申請',
			requestedBy: 'u1',
		};

		const results = await Promise.all([stub.createApplyPending(input), stub.createApplyPending(input)]);

		expect(results.filter((result) => result.created)).toHaveLength(1);
	});
});
