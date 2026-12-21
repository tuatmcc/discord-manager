import { describe, expect, it, vi } from 'vitest';
import type { StoreApi } from '../store/contract';
import type { PendingAction } from '../domain/types';
import type { DiscordRest } from '../discord/rest';
import { plainText } from '../discord/components';
import type { ActionContext } from './types';
import { pendingNotify } from './pending';

const PENDING: PendingAction = {
	id: 'pa_12345678',
	actionId: 'member.reset.execute',
	input: { user: '111111111111111111' },
	inputSignature: 'sig',
	fields: [{ label: '申請の種類', value: '登録の削除' }],
	summary: '**登録の削除: <@111111111111111111>**',
	requestedBy: '111111111111111111',
	requestedAt: 1,
	expiresAt: Date.now() + 60_000,
	state: 'open',
	resolvedBy: null,
	resolvedAt: null,
};

function context(options: { pending?: PendingAction | null; channelId?: string | null; sendError?: Error } = {}) {
	const recordPendingApprovalMessage = vi.fn(async () => {});
	const getPending = vi.fn(async () => (options.pending === undefined ? PENDING : options.pending));
	const getSettings = vi.fn(async () => ({
		fiscalStartMonth: 4,
		gradeRoleIds: {},
		approvalChannelId: options.channelId === undefined ? '999999999999999999' : options.channelId,
		autoRollover: false,
	}));
	const sendMessage = vi.fn(async () => {
		if (options.sendError) throw options.sendError;
		return { id: 'm-resent' };
	});
	const ctx: ActionContext = {
		actor: { id: 'admin', name: 'admin', isAdmin: true },
		store: { getPending, getSettings, recordPendingApprovalMessage } as unknown as StoreApi,
		rest: { sendMessage } as unknown as DiscordRest,
		approval: null,
	};
	return { ctx, recordPendingApprovalMessage, sendMessage };
}

describe('pending.notify', () => {
	it('通知先チャンネルに承認依頼を送り直し、メッセージを記録する', async () => {
		const { ctx, recordPendingApprovalMessage, sendMessage } = context();
		const result = await pendingNotify.run(ctx, { id: PENDING.id });

		expect(result.kind).toBe('reply');
		if (result.kind !== 'reply') return;
		expect(plainText(result.components)).toContain('承認依頼を送り直しました。');
		expect(result.data).toEqual({ id: PENDING.id });
		expect(sendMessage).toHaveBeenCalledWith('999999999999999999', expect.anything());
		expect(recordPendingApprovalMessage).toHaveBeenCalledWith(PENDING.id, {
			channelId: '999999999999999999',
			messageId: 'm-resent',
		});
	});

	it('対象が無ければ invalid', async () => {
		const { ctx } = context({ pending: null });
		const result = await pendingNotify.run(ctx, { id: PENDING.id });
		expect(result).toMatchObject({ kind: 'error', code: 'invalid' });
	});

	it('開いている申請でなければ conflict', async () => {
		const { ctx, sendMessage } = context({ pending: { ...PENDING, state: 'approved' } });
		const result = await pendingNotify.run(ctx, { id: PENDING.id });
		expect(result).toMatchObject({ kind: 'error', code: 'conflict' });
		expect(sendMessage).not.toHaveBeenCalled();
	});

	it('通知先が未設定なら invalid で送らない', async () => {
		const { ctx, sendMessage } = context({ channelId: null });
		const result = await pendingNotify.run(ctx, { id: PENDING.id });
		expect(result).toMatchObject({ kind: 'error', code: 'invalid' });
		expect(sendMessage).not.toHaveBeenCalled();
	});

	it('Discord への送信に失敗したら unavailable で記録しない', async () => {
		const { ctx, recordPendingApprovalMessage } = context({ sendError: new Error('boom') });
		const result = await pendingNotify.run(ctx, { id: PENDING.id });
		expect(result).toMatchObject({ kind: 'error', code: 'unavailable' });
		expect(recordPendingApprovalMessage).not.toHaveBeenCalled();
	});
});
