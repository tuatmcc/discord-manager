import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { StoreApi } from '../store/contract';
import { actionInputSignatureOf } from '../actions/registry';
import { commandInteraction, componentInteraction, simulateInteraction } from '../testing/interaction-harness';

const MEMBER_ID = '111111111111111111';

let sequence = 0;

function uniqueStore(): StoreApi {
	sequence += 1;
	const namespace = env.STORE as unknown as DurableObjectNamespace;
	return namespace.get(namespace.idFromName(`store:${Date.now()}${String(sequence).padStart(4, '0')}`)) as unknown as StoreApi;
}

async function memberStore(): Promise<StoreApi> {
	const store = uniqueStore();
	await store.upsertMember({
		discordId: MEMBER_ID,
		displayName: 'okazu',
		username: 'okazu',
		status: 'active',
		grade: 3,
		consentAt: Date.now(),
		source: 'simulate',
		profile: { full_name: 'テスト太郎' },
	});
	return store;
}

describe('interaction の通し確認', () => {
	it('コマンドを受けて、登録情報を最終メッセージとして編集する', async () => {
		const result = await simulateInteraction(commandInteraction({ path: 'member whoami', user: { id: MEMBER_ID, name: 'okazu' } }), {
			store: await memberStore(),
		});

		expect(result.ack).toMatchObject({ status: 200, body: { type: 5, data: { flags: 64 } } });
		expect(result.replies).toHaveLength(1);
		expect(result.replies[0]).toContain('okazu');
		expect(result.replies[0]).toContain('学部3年');
		expect(result.replies[0]).toContain('テスト太郎');
		expect(result.requests.some((request) => request.method === 'PATCH' && request.path.includes('/messages/'))).toBe(true);
	});

	it('管理者コマンドは登録削除の承認待ちを作る（実行はまだしない）', async () => {
		const store = await memberStore();

		const result = await simulateInteraction(
			commandInteraction({
				path: 'member reset',
				options: { user: MEMBER_ID },
				user: { id: MEMBER_ID, name: 'okazu', admin: true },
			}),
			{ store },
		);

		expect(result.replies[0]).toContain('承認待ち');
		expect(result.replies[0]).toContain('okazu');
		expect(await store.listPending('open')).toHaveLength(1);
		expect(await store.getMember(MEMBER_ID)).not.toBeNull();
	});

	it('権限が無いコマンドは案内を返し、部員を書き換えない', async () => {
		const store = await memberStore();
		const result = await simulateInteraction(
			commandInteraction({
				path: 'member reset',
				options: { user: MEMBER_ID },
				user: { id: MEMBER_ID, name: 'okazu', admin: false },
			}),
			{ store },
		);

		expect(result.replies[0]).toContain('管理者権限');
		expect(await store.listAudit()).toHaveLength(1);
		expect(await store.listMembers()).toHaveLength(1);
		expect(await store.listPending('open')).toHaveLength(0);
	});

	it('承認ボタンを押すと、承認待ちの action が実行される', async () => {
		const store = await memberStore();
		const pending = await store.createPending({
			actionId: 'member.grade',
			input: { user: MEMBER_ID, grade: 4 },
			inputSignature: actionInputSignatureOf('member.grade'),
			fields: [{ label: '対象', value: `<@${MEMBER_ID}>` }],
			summary: '学年の変更',
			requestedBy: 'admin',
		});

		const result = await simulateInteraction(
			componentInteraction({
				customId: `act:pending.approve:${pending.id}`,
				user: { id: '999999999999999999', name: 'admin', admin: true },
			}),
			{ store },
		);

		expect(result.ack.body).toEqual({ type: 6 });
		expect(result.replies[0]).toContain('学部4年');
		expect((await store.getMember(MEMBER_ID))?.grade).toBe(4);
		expect((await store.getPending(pending.id))?.state).toBe('approved');
	});
});
