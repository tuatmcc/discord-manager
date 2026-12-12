import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { getGuildStore } from '../guild-store/client';
import type { GuildStoreApi } from '../guild-store/contract';
import { commandInteraction, componentInteraction, simulateInteraction } from '../testing/interaction-harness';

const MEMBER_ID = '111111111111111111';

let sequence = 0;

/** テストごとに別のギルド ID を使い、Durable Object の保存内容を共有しない。 */
function nextGuildId(): string {
	sequence += 1;
	return `${Date.now()}${String(sequence).padStart(4, '0')}`;
}

async function memberStore(guildId: string): Promise<GuildStoreApi> {
	const store = getGuildStore(env, guildId);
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
		const guildId = nextGuildId();
		const result = await simulateInteraction(
			commandInteraction({ path: 'member whoami', user: { id: MEMBER_ID, name: 'okazu' }, guildId }),
			{ store: await memberStore(guildId), guildId },
		);

		expect(result.ack).toMatchObject({ status: 200, body: { type: 5, data: { flags: 64 } } });
		expect(result.replies).toHaveLength(1);
		expect(result.replies[0]).toContain('okazu');
		expect(result.replies[0]).toContain('学部3年');
		expect(result.replies[0]).toContain('テスト太郎');
		expect(result.requests.some((request) => request.method === 'PATCH' && request.path.includes('/messages/'))).toBe(true);
	});

	it('管理者コマンドは部員一覧を返す', async () => {
		const guildId = nextGuildId();
		const store = await memberStore(guildId);
		await store.upsertMember({ discordId: '222222222222222222', displayName: 'mochi', status: 'pending', grade: 2 });

		const result = await simulateInteraction(
			commandInteraction({ path: 'member list', user: { id: MEMBER_ID, name: 'okazu', admin: true }, guildId }),
			{ store, guildId },
		);

		expect(result.replies[0]).toContain('部員 2 人');
		expect(result.replies[0]).toContain(`<@${MEMBER_ID}>`);
		expect(result.replies[0]).toContain('<@222222222222222222>');
	});

	it('権限が無いコマンドは案内を返し、部員を書き換えない', async () => {
		const guildId = nextGuildId();
		const store = await memberStore(guildId);
		const result = await simulateInteraction(
			commandInteraction({
				path: 'member list',
				user: { id: MEMBER_ID, name: 'okazu', admin: false },
				guildId,
			}),
			{ store, guildId },
		);

		expect(result.replies[0]).toContain('管理者権限');
		expect(await store.listAudit()).toHaveLength(1);
		expect(await store.listMembers()).toHaveLength(1);
	});

	it('承認ボタンを押すと、承認待ちの action が実行される', async () => {
		const guildId = nextGuildId();
		const store = await memberStore(guildId);
		const pending = await store.createPending({
			actionId: 'member.grade',
			input: { user: MEMBER_ID, grade: 4 },
			summary: '学年の変更',
			requestedBy: 'admin',
		});

		const result = await simulateInteraction(
			componentInteraction({
				customId: `act:pending.approve:${pending.id}`,
				user: { id: '999999999999999999', name: 'admin', admin: true },
				guildId,
			}),
			{ store, guildId },
		);

		expect(result.ack.body).toEqual({ type: 6 });
		expect(result.replies[0]).toContain('学部4年');
		expect((await store.getMember(MEMBER_ID))?.grade).toBe(4);
		expect((await store.getPending(pending.id))?.state).toBe('approved');
	});
});
