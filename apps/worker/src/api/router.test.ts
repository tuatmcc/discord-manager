import { Hono } from 'hono';
import { ChannelType } from 'discord-api-types/v10';
import { describe, expect, it, vi } from 'vitest';
import type { StoreApi } from '../store/contract';
import type { Member } from '../domain/types';
import type { ActionErrorCode } from '../actions/error';
import type { ActionOutcome } from '../actions/outcome';
import type { DiscordRest } from '../discord/rest';
import { actionInputSignatureOf } from '../actions/registry';
import '../actions/index';
import { api, type RunAction } from './router';

const GUILD_ID = '900000000000000001';
const DISCORD_ID = '111111111111111111';
const ROLE_ID = '123456789012345678';

const settings = { fiscalStartMonth: 4, gradeRoleIds: {}, approvalChannelId: null, autoRollover: false };
const member: Member = {
	discordId: DISCORD_ID,
	displayName: 'OKAZU',
	status: 'active',
	grade: 3,
	joinedAt: 1,
	approvedAt: 2,
	leftAt: null,
	consentAt: 1,
	source: 'command',
	updatedAt: 3,
};

function testApp(runAction: RunAction, agent: Partial<StoreApi> = {}, rest: Record<string, unknown> = {}) {
	const app = new Hono<{
		Variables: {
			store: StoreApi;
			rest: DiscordRest;
			runAction: RunAction;
		};
	}>();
	app.use('/*', async (c, next) => {
		c.set('store', {
			getSettings: async () => settings,
			getMember: async () => member,
			roleQueueStatus: async () => ({ queued: 0, done: 0, failed: 0, resyncing: 0, resyncFailed: 0 }),
			...agent,
		} as unknown as StoreApi);
		c.set('rest', rest as unknown as DiscordRest);
		c.set('runAction', runAction);
		await next();
	});
	app.route('/', api);
	return app;
}

function actionMock(implementation: (actionId: string, input: Record<string, unknown>) => Promise<ActionOutcome>): RunAction {
	return vi.fn(implementation) as unknown as RunAction;
}

function mockRunAction(message = 'ok', pendingId: string | null = null, data: unknown = null): RunAction {
	return actionMock(async () => ({ status: 'done', message, pendingId, code: null, data }));
}

function failedRunAction(code: ActionErrorCode | null, message = '失敗した。'): RunAction {
	return actionMock(async () => ({ status: 'error', message, pendingId: null, code, data: null }));
}

function gradeRoleApp() {
	const current = { fiscalStartMonth: 4, gradeRoleIds: {} as Record<number, string>, approvalChannelId: null, autoRollover: false };
	const runAction = actionMock(async (actionId, input) => {
		if (actionId === 'gradeRole.set') current.gradeRoleIds[input.grade as number] = input.roleId as string;
		return { status: 'done', message: 'ok', pendingId: null, code: null, data: { settings: current } };
	});
	const app = testApp(runAction, { getSettings: async () => current });
	return { app, runAction, saved: current };
}

function putGrade(app: ReturnType<typeof testApp>, grade: unknown) {
	return app.request(`/members/${DISCORD_ID}/grade`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ grade }),
	});
}

describe('GET /pending', () => {
	it('承認待ちの入力から個人情報の実値だけを profile として返す', async () => {
		const field = { label: '本名', value: '入力あり', emphasis: true };
		const row = {
			id: 'pa_apply',
			actionId: 'member.register.execute',
			input: { user: DISCORD_ID, profile: { full_name: 'サンプル太郎', student_id: '12345678' } },
			inputSignature: actionInputSignatureOf('member.register.execute'),
			summary: '入部申請',
			requestedBy: DISCORD_ID,
			requestedAt: 1,
			expiresAt: 2,
			state: 'open' as const,
			resolvedBy: null,
			resolvedAt: null,
			fields: [{ ...field, rawValue: 'サンプル太郎' }],
		};
		const listPendingDetails = vi.fn<StoreApi['listPendingDetails']>(async () => [row]);
		const app = testApp(mockRunAction(), { listPendingDetails });

		const response = await app.request(`/pending`);

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({
			pending: [
				{
					id: 'pa_apply',
					actionId: 'member.register.execute',
					fields: [field],
					profile: { full_name: 'サンプル太郎', student_id: '12345678' },
					summary: '入部申請',
					requestedBy: DISCORD_ID,
					requestedAt: 1,
					expiresAt: 2,
					state: 'open',
					resolvedBy: null,
					resolvedAt: null,
				},
			],
		});
		expect(listPendingDetails).toHaveBeenCalledWith('open');
	});
});

describe('POST /pending/:id/notify', () => {
	it('pending.notify action を呼び、結果を返す', async () => {
		const runAction = mockRunAction('承認依頼を送り直しました。', null, { id: 'pa_test' });
		const response = await testApp(runAction).request(`/pending/pa_test/notify`, { method: 'POST' });

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ ok: true, message: '承認依頼を送り直しました。' });
		expect(runAction).toHaveBeenCalledWith('pending.notify', { id: 'pa_test' });
	});

	it('通知先が未設定なら 400', async () => {
		const response = await testApp(failedRunAction('invalid', '承認依頼の通知先が設定されていません。')).request(
			`/pending/pa_test/notify`,
			{ method: 'POST' },
		);

		expect(response.status).toBe(400);
		await expect(response.json()).resolves.toEqual({ error: '承認依頼の通知先が設定されていません。' });
	});

	it('承認待ちでない申請は 409', async () => {
		const response = await testApp(failedRunAction('conflict', '承認待ちの申請ではありません。')).request(`/pending/pa_test/notify`, {
			method: 'POST',
		});

		expect(response.status).toBe(409);
	});

	it('Discord に送信できなければ 502', async () => {
		const response = await testApp(failedRunAction('unavailable', 'Discord に送信できませんでした。')).request(`/pending/pa_test/notify`, {
			method: 'POST',
		});

		expect(response.status).toBe(502);
	});
});

describe('PUT /members/:discordId/grade', () => {
	it('grade=null は grade キーを渡さずに member.grade を呼ぶ', async () => {
		const runAction = mockRunAction('学年を不明に戻した。', null, { member });
		const response = await putGrade(testApp(runAction), null);

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ member, message: '学年を不明に戻した。' });
		expect(runAction).toHaveBeenCalledWith('member.grade', { user: DISCORD_ID });
	});

	it('学年を渡すとそのまま action に渡す', async () => {
		const runAction = mockRunAction('ok', null, { member });
		const response = await putGrade(testApp(runAction), 3);

		expect(response.status).toBe(200);
		expect(runAction).toHaveBeenCalledWith('member.grade', { user: DISCORD_ID, grade: 3 });
	});

	it('1〜6 と 10 以外の学年は 400', async () => {
		const runAction = mockRunAction();
		const app = testApp(runAction);
		for (const grade of [0, 7, 8, 9, 11, 2.5, '3', undefined]) {
			const response = await putGrade(app, grade);
			expect(response.status, String(grade)).toBe(400);
		}
		expect(runAction).not.toHaveBeenCalled();
	});

	it('JSON null は 400', async () => {
		const runAction = mockRunAction();
		const response = await testApp(runAction).request(`/members/${DISCORD_ID}/grade`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: 'null',
		});

		expect(response.status).toBe(400);
		await expect(response.json()).resolves.toEqual({ error: 'grade must be one of 1-6, 10, or null' });
		expect(runAction).not.toHaveBeenCalled();
	});

	it('Discord ID が 17〜20 桁の数字でなければ 400', async () => {
		const runAction = mockRunAction();
		const app = testApp(runAction);
		for (const discordId of ['abc', '1', '123456789012345678901']) {
			const response = await app.request(`/members/${discordId}/grade`, {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ grade: 3 }),
			});
			expect(response.status, discordId).toBe(400);
		}
		expect(runAction).not.toHaveBeenCalled();
	});

	it('action が invalid を返したら 400 で error を返す', async () => {
		const response = await putGrade(testApp(failedRunAction('invalid', '登録されていない。')), 3);

		expect(response.status).toBe(400);
		await expect(response.json()).resolves.toEqual({ error: '登録されていない。' });
	});
});

describe('POST /members/export-csv', () => {
	it('member.exportCsv を action 経由で呼び、CSV を返す', async () => {
		const data = { csv: 'Discord ID\r\n111111111111111111\r\n', filename: 'members-20261222-120000.csv', count: 1 };
		const runAction = mockRunAction('ok', null, data);
		const response = await testApp(runAction).request('/members/export-csv', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ users: [DISCORD_ID] }),
		});

		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('private, no-store');
		await expect(response.json()).resolves.toEqual(data);
		expect(runAction).toHaveBeenCalledWith('member.exportCsv', { users: [DISCORD_ID] });
	});

	it('users が空や不正な Discord ID なら action を呼ばずに 400', async () => {
		const runAction = mockRunAction();
		const app = testApp(runAction);
		for (const body of [{}, { users: [] }, { users: ['abc'] }, { users: [DISCORD_ID, 1] }, { users: 'x' }]) {
			const response = await app.request('/members/export-csv', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(body),
			});
			expect(response.status, JSON.stringify(body)).toBe(400);
		}
		expect(runAction).not.toHaveBeenCalled();
	});

	it('action が invalid を返したら 400 で error を返す', async () => {
		const response = await testApp(failedRunAction('invalid', '未登録のユーザーです。')).request('/members/export-csv', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ users: [DISCORD_ID] }),
		});

		expect(response.status).toBe(400);
		await expect(response.json()).resolves.toEqual({ error: '未登録のユーザーです。' });
	});
});

describe('POST /members/sync', () => {
	it('member.sync を action 経由で呼んで件数とキュー状態を返す', async () => {
		const runAction = mockRunAction('ok', null, { checked: 3, left: 1, reactivated: 2, enqueued: 1 });
		const response = await testApp(runAction).request(`/members/sync`, { method: 'POST' });

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({
			checked: 3,
			left: 1,
			reactivated: 2,
			enqueued: 1,
			status: { queued: 0, done: 0, failed: 0, resyncing: 0, resyncFailed: 0 },
		});
		expect(runAction).toHaveBeenCalledWith('member.sync', {});
	});

	it('action が unavailable を返したら 502 で error を返す', async () => {
		const message = 'Discord との同期に失敗しました。時間をおいてもう一度試してください。';
		const response = await testApp(failedRunAction('unavailable', message)).request(`/members/sync`, { method: 'POST' });

		expect(response.status).toBe(502);
		await expect(response.json()).resolves.toEqual({ error: message });
	});
});

describe('学年ロールの設定 API', () => {
	it('PUT は gradeRole.set を action 経由で呼ぶ', async () => {
		const { app, runAction, saved } = gradeRoleApp();
		const response = await app.request(`/settings/grade-roles/2`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ roleId: ROLE_ID }),
		});

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ settings: saved });
		expect(runAction).toHaveBeenCalledWith('gradeRole.set', { grade: 2, roleId: ROLE_ID });
	});

	it('action が forbidden を返したら 403 で error を返す', async () => {
		const response = await testApp(failedRunAction('forbidden', '管理者権限が必要です。')).request(`/settings/grade-roles/2`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ roleId: ROLE_ID }),
		});

		expect(response.status).toBe(403);
		await expect(response.json()).resolves.toEqual({ error: '管理者権限が必要です。' });
	});

	it('action が conflict を返したら 409 で error を返す', async () => {
		const message = '学部2年はすでにこのロールを使っています。先にそちらを外してください。';
		const app = testApp(failedRunAction('conflict', message));
		const response = await app.request(`/settings/grade-roles/3`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ roleId: ROLE_ID }),
		});

		expect(response.status).toBe(409);
		await expect(response.json()).resolves.toEqual({ error: message });
	});

	it('action が invalid を返したら 400 で error を返す', async () => {
		const message = 'ロール `123456789012345678` はこのサーバーに無い。';
		const app = testApp(failedRunAction('invalid', message));
		const response = await app.request(`/settings/grade-roles/3`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ roleId: ROLE_ID }),
		});

		expect(response.status).toBe(400);
		await expect(response.json()).resolves.toEqual({ error: message });
	});

	it('action が unavailable を返したら 502 で error を返す', async () => {
		const app = testApp(failedRunAction('unavailable'));
		const response = await app.request(`/settings/grade-roles/2`, { method: 'DELETE' });

		expect(response.status).toBe(502);
		await expect(response.json()).resolves.toEqual({ error: '失敗した。' });
	});

	it('action 成功時は保存後の settings を返す', async () => {
		const otherRoleId = '987654321098765432';
		const current = {
			fiscalStartMonth: 4,
			gradeRoleIds: { 2: otherRoleId } as Record<number, string>,
			approvalChannelId: null,
			autoRollover: false,
		};
		const runAction = actionMock(async () => ({
			status: 'done',
			message: 'ok',
			pendingId: null,
			code: null,
			data: { settings: current },
		}));
		const app = testApp(runAction, { getSettings: async () => current });
		const response = await app.request(`/settings/grade-roles/2`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ roleId: ROLE_ID }),
		});

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ settings: current });
	});

	it('PUT /settings/auto-rollover は boolean を action 経由で保存する', async () => {
		const saved = { ...settings, autoRollover: true };
		const runAction = actionMock(async () => ({
			status: 'done',
			message: 'ok',
			pendingId: null,
			code: null,
			data: { settings: saved },
		}));
		const response = await testApp(runAction).request(`/settings/auto-rollover`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ autoRollover: true }),
		});

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ settings: saved });
		expect(runAction).toHaveBeenCalledWith('settings.autoRollover.set', { autoRollover: true });
	});

	it('PUT /settings/auto-rollover に boolean 以外は 400', async () => {
		const runAction = mockRunAction();
		const response = await testApp(runAction).request(`/settings/auto-rollover`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ autoRollover: 'yes' }),
		});

		expect(response.status).toBe(400);
		expect(runAction).not.toHaveBeenCalled();
	});

	it('@everyone も router では弾かず、action の invalid を 400 にする', async () => {
		const runAction = failedRunAction('invalid', '@everyone は学年ロールに割り当てられない。');
		const response = await testApp(runAction).request(`/settings/grade-roles/2`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ roleId: GUILD_ID }),
		});

		expect(response.status).toBe(400);
		expect(runAction).toHaveBeenCalledWith('gradeRole.set', { grade: 2, roleId: GUILD_ID });
	});

	it('PUT の JSON null は 400', async () => {
		const runAction = mockRunAction();
		const response = await testApp(runAction).request(`/settings/grade-roles/2`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: 'null',
		});

		expect(response.status).toBe(400);
		await expect(response.json()).resolves.toEqual({ error: 'roleId must be a 17-20 digit string' });
		expect(runAction).not.toHaveBeenCalled();
	});

	it('DELETE は gradeRole.clear を action 経由で呼ぶ', async () => {
		const runAction = mockRunAction('ok', null, { settings });
		const response = await testApp(runAction).request(`/settings/grade-roles/2`, { method: 'DELETE' });

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ settings });
		expect(runAction).toHaveBeenCalledWith('gradeRole.clear', { grade: 2 });
	});

	it('action が code なしで失敗したら 500 で error を返す', async () => {
		const runAction = failedRunAction(null);
		const app = testApp(runAction);
		const requests = [
			() => putGrade(app, 3),
			() =>
				app.request(`/settings/grade-roles/2`, {
					method: 'PUT',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ roleId: ROLE_ID }),
				}),
			() => app.request(`/settings/grade-roles/2`, { method: 'DELETE' }),
		];

		for (const request of requests) {
			const response = await request();
			expect(response.status).toBe(500);
			await expect(response.json()).resolves.toEqual({ error: '失敗した。' });
		}
	});

	it('DELETE の学年は 1〜6 と 10 だけ', async () => {
		const runAction = mockRunAction();
		const app = testApp(runAction);
		for (const grade of ['0', '7', '8', '9', '11', '99', '100', '2.5', 'abc']) {
			const response = await app.request(`/settings/grade-roles/${grade}`, { method: 'DELETE' });
			expect(response.status, grade).toBe(400);
		}
		const put = await app.request(`/settings/grade-roles/7`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ roleId: ROLE_ID }),
		});
		expect(put.status).toBe(400);
		expect(runAction).not.toHaveBeenCalled();
	});
});

describe('承認依頼チャンネル API', () => {
	it('GET /channels はテキストとアナウンスだけを並び順で返す', async () => {
		const voiceId = '222222222222222222';
		const channels = [
			{ id: voiceId, name: 'vc', type: ChannelType.GuildVoice, position: 0 },
			{ id: ROLE_ID, name: 'general', type: ChannelType.GuildText, position: 2 },
			{ id: DISCORD_ID, name: 'news', type: ChannelType.GuildAnnouncement, position: 1 },
		];
		const app = testApp(mockRunAction(), {}, { getGuildChannels: async () => channels });

		const response = await app.request(`/channels`);

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({
			channels: [
				{ id: DISCORD_ID, name: 'news', position: 1 },
				{ id: ROLE_ID, name: 'general', position: 2 },
			],
		});
	});

	it('PUT は pending.channel.set を呼び、保存後の settings を返す', async () => {
		const runAction = mockRunAction('ok', null, { settings });
		const response = await testApp(runAction).request(`/settings/approval-channel`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ channelId: ROLE_ID }),
		});

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ settings });
		expect(runAction).toHaveBeenCalledWith('pending.channel.set', { channelId: ROLE_ID });
	});

	it('PUT の channelId が不正なら 400', async () => {
		const runAction = mockRunAction();
		const response = await testApp(runAction).request(`/settings/approval-channel`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ channelId: 'abc' }),
		});

		expect(response.status).toBe(400);
		expect(runAction).not.toHaveBeenCalled();
	});

	it('DELETE は pending.channel.clear を呼ぶ', async () => {
		const runAction = mockRunAction('ok', null, { settings });
		const response = await testApp(runAction).request(`/settings/approval-channel`, { method: 'DELETE' });

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ settings });
		expect(runAction).toHaveBeenCalledWith('pending.channel.clear', {});
	});
});

describe('POST /members/:discordId/reset', () => {
	it('member.reset を呼び、承認待ちの id を返す', async () => {
		const runAction = mockRunAction('承認待ちに追加しました。', 'pa_reset');
		const response = await testApp(runAction).request(`/members/${DISCORD_ID}/reset`, { method: 'POST' });

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ message: '承認待ちに追加しました。', pendingId: 'pa_reset' });
		expect(runAction).toHaveBeenCalledWith('member.reset', { user: DISCORD_ID });
	});

	it('Discord ID が 17〜20 桁の数字でなければ 400', async () => {
		const runAction = mockRunAction();
		const app = testApp(runAction);
		for (const discordId of ['abc', '1', '123456789012345678901']) {
			const response = await app.request(`/members/${discordId}/reset`, { method: 'POST' });
			expect(response.status, discordId).toBe(400);
		}
		expect(runAction).not.toHaveBeenCalled();
	});

	it('action が失敗したら 500 で error を返す', async () => {
		const runAction = failedRunAction(null);
		const response = await testApp(runAction).request(`/members/${DISCORD_ID}/reset`, { method: 'POST' });

		expect(response.status).toBe(500);
		await expect(response.json()).resolves.toEqual({ error: '失敗した。' });
	});
});

describe('POST /years/:fiscalYear/rollover', () => {
	it('year.rollover を年度つきで呼び、承認待ちの id を返す', async () => {
		const runAction = mockRunAction('承認待ちに追加しました。', 'pa_rollover');
		const response = await testApp(runAction).request(`/years/2027/rollover`, { method: 'POST' });

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ message: '承認待ちに追加しました。', pendingId: 'pa_rollover' });
		expect(runAction).toHaveBeenCalledWith('year.rollover', { fiscal_year: 2027 });
	});

	it('2000〜2100 の整数でなければ 400', async () => {
		const runAction = mockRunAction();
		const app = testApp(runAction);
		for (const fiscalYear of ['1999', '2101', '2026.5', 'abc']) {
			const response = await app.request(`/years/${fiscalYear}/rollover`, { method: 'POST' });
			expect(response.status, fiscalYear).toBe(400);
		}
		expect(runAction).not.toHaveBeenCalled();
	});

	it('action が invalid を返したら 400 で error を返す', async () => {
		const response = await testApp(failedRunAction('invalid', '対象者がいません。')).request(`/years/2027/rollover`, {
			method: 'POST',
		});

		expect(response.status).toBe(400);
		await expect(response.json()).resolves.toEqual({ error: '対象者がいません。' });
	});

	it('action が conflict を返したら 409 で error を返す', async () => {
		const response = await testApp(failedRunAction('conflict', '実行中。')).request(`/years/2027/rollover`, {
			method: 'POST',
		});

		expect(response.status).toBe(409);
		await expect(response.json()).resolves.toEqual({ error: '実行中。' });
	});

	it('action が失敗したら 500 で error を返す', async () => {
		const runAction = failedRunAction(null);
		const response = await testApp(runAction).request(`/years/2027/rollover`, { method: 'POST' });

		expect(response.status).toBe(500);
		await expect(response.json()).resolves.toEqual({ error: '失敗した。' });
	});
});

describe('GET /years/:fiscalYear/rollover', () => {
	it('実行中のキャンペーンと、その年度のキャンペーンを返す', async () => {
		const open = { fiscalYear: 2026, startedAt: 1, deadlineAt: 2, closedAt: null, origin: 'https://example.com' };
		const campaign = { fiscalYear: 2027, startedAt: 3, deadlineAt: 4, closedAt: null, origin: 'https://example.com' };
		const target = {
			fiscalYear: 2027,
			discordId: DISCORD_ID,
			gradeFrom: 3,
			gradeTo: 4,
			dmState: 'sent' as const,
			dmError: null,
			answeredAt: 5,
			choice: 'auto' as const,
			note: null,
		};
		const response = await testApp(mockRunAction(), {
			getOpenPromotionCampaign: async () => open,
			getPromotionCampaign: async () => campaign,
			listPromotionTargets: async () => [target],
		}).request(`/years/2027/rollover`);

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({
			open: { fiscalYear: 2026, startedAt: 1, deadlineAt: 2, closedAt: null },
			campaign: { fiscalYear: 2027, startedAt: 3, deadlineAt: 4, closedAt: null },
			previewTargets: [],
			transitions: [],
			excludedCount: 0,
			targets: [
				{
					discordId: DISCORD_ID,
					gradeFrom: 3,
					gradeTo: 4,
					dmState: 'sent',
					dmError: null,
					answeredAt: 5,
					choice: 'auto',
					note: null,
				},
			],
		});
	});

	it('キャンペーンがなければ、在籍者の進級プレビューと対象外人数を返す', async () => {
		const response = await testApp(mockRunAction(), {
			getOpenPromotionCampaign: async () => null,
			getPromotionCampaign: async () => null,
			listMembers: async () => [
				member,
				{ ...member, discordId: '222222222222222222', grade: 10 },
				{ ...member, discordId: '333333333333333333', grade: null },
			],
		}).request(`/years/2027/rollover`);

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({
			open: null,
			campaign: null,
			previewTargets: [{ discordId: DISCORD_ID, gradeFrom: 3, gradeTo: 4 }],
			transitions: [{ from: 3, to: 4, count: 1 }],
			excludedCount: 2,
			targets: [],
		});
	});

	it('部員詳細は個人情報をそのまま返し、キャッシュさせない', async () => {
		const response = await testApp(mockRunAction(), {
			getMemberDetail: async () => ({ member, profile: { full_name: '山田太郎', student_id: '12345678' }, history: [] }),
		}).request(`/members/${DISCORD_ID}`);

		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toContain('no-store');
		await expect(response.json()).resolves.toMatchObject({
			profile: { full_name: '山田太郎', student_id: '12345678' },
			avatarUrl: `https://cdn.discordapp.com/embed/avatars/${(BigInt(DISCORD_ID) >> 22n) % 6n}.png`,
		});
	});

	it('部員詳細のアバター URL は保存したハッシュから作る', async () => {
		const response = await testApp(mockRunAction(), {
			getMemberDetail: async () => ({ member: { ...member, avatar: 'a_avatar_hash' }, profile: {}, history: [] }),
		}).request(`/members/${DISCORD_ID}`);

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toMatchObject({
			avatarUrl: `https://cdn.discordapp.com/avatars/${DISCORD_ID}/a_avatar_hash.gif?size=64`,
		});
	});

	it('2000〜2100 の整数でなければ 400', async () => {
		const response = await testApp(mockRunAction()).request(`/years/1999/rollover`);
		expect(response.status).toBe(400);
	});
});

describe('GET /members', () => {
	it('status と grade を store に渡す', async () => {
		const listDashboardMembers = vi.fn<StoreApi['listDashboardMembers']>(async () => []);
		const response = await testApp(mockRunAction(), { listDashboardMembers }).request('/members?status=active&grade=3');

		expect(response.status).toBe(200);
		expect(listDashboardMembers).toHaveBeenCalledWith({ status: 'active', grade: 3 });
	});

	it('不正な grade は 400 で store を呼ばない', async () => {
		const listDashboardMembers = vi.fn<StoreApi['listDashboardMembers']>(async () => []);
		const app = testApp(mockRunAction(), { listDashboardMembers });
		for (const grade of ['', 'abc', '2.5', '-1', '3x', '7', '99']) {
			const response = await app.request(`/members?grade=${grade}`);
			expect(response.status, grade).toBe(400);
		}
		expect(listDashboardMembers).not.toHaveBeenCalled();
	});

	it('grade 未指定なら grade を undefined で渡す', async () => {
		const listDashboardMembers = vi.fn<StoreApi['listDashboardMembers']>(async () => []);
		const response = await testApp(mockRunAction(), { listDashboardMembers }).request('/members');

		expect(response.status).toBe(200);
		expect(listDashboardMembers).toHaveBeenCalledWith({ status: undefined, grade: undefined });
	});

	it('不正な status は 400 で store を呼ばない', async () => {
		const listDashboardMembers = vi.fn<StoreApi['listDashboardMembers']>(async () => []);
		for (const status of ['unknown', '', 'ACTIVE']) {
			const response = await testApp(mockRunAction(), { listDashboardMembers }).request(`/members?status=${status}`);
			expect(response.status, status).toBe(400);
		}
		expect(listDashboardMembers).not.toHaveBeenCalled();
	});

	it('Discord ID が 17〜20 桁の数字でなければ 400 で store を呼ばない', async () => {
		const getMemberDetail = vi.fn<StoreApi['getMemberDetail']>(async () => null);
		const app = testApp(mockRunAction(), { getMemberDetail });
		for (const discordId of ['abc', '1', '123456789012345678901']) {
			const response = await app.request(`/members/${discordId}`);
			expect(response.status, discordId).toBe(400);
		}
		expect(getMemberDetail).not.toHaveBeenCalled();
	});
});
