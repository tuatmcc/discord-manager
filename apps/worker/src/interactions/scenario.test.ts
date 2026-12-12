import { describe, expect, it } from 'vitest';
import {
	commandInteraction,
	componentInteraction,
	modalSubmitInteraction,
	modalSummary,
	simulateInteraction,
} from '../testing/interaction-harness';
import { FakeGuildStore } from '../testing/fake-guild-store';

const MEMBER_ID = '111111111111111111';
const GUILD_ID = '967510601578446941';

function memberStore() {
	const store = new FakeGuildStore();
	store.seedMember({ id: MEMBER_ID, name: 'okazu', grade: 3, profile: { full_name: 'テスト太郎' } });
	return store;
}

describe('interaction の通し確認', () => {
	it('コマンドを受けて、登録情報を最終メッセージとして編集する', async () => {
		const result = await simulateInteraction(
			commandInteraction({ path: 'member whoami', user: { id: MEMBER_ID, name: 'okazu' }, guildId: GUILD_ID }),
			{ store: memberStore(), guildId: GUILD_ID },
		);

		expect(result.ack).toMatchObject({ status: 200, body: { type: 5, data: { flags: 64 } } });
		expect(result.replies).toHaveLength(1);
		expect(result.replies[0]).toContain('okazu');
		expect(result.replies[0]).toContain('学部3年');
		expect(result.replies[0]).toContain('テスト太郎');
		expect(result.requests.some((request) => request.method === 'PATCH' && request.path.includes('/messages/'))).toBe(true);
	});

	it('管理者コマンドは部員一覧を返す', async () => {
		const store = memberStore();
		store.seedMember({ id: '222222222222222222', name: 'mochi', grade: 2, status: 'pending' });

		const result = await simulateInteraction(
			commandInteraction({ path: 'member list', user: { id: MEMBER_ID, name: 'okazu', admin: true }, guildId: GUILD_ID }),
			{ store, guildId: GUILD_ID },
		);

		expect(result.replies[0]).toContain('部員 2 件');
		expect(result.replies[0]).toContain(`<@${MEMBER_ID}>`);
		expect(result.replies[0]).toContain('<@222222222222222222>');
	});

	it('権限が無いコマンドは案内を返し、部員を書き換えない', async () => {
		const store = memberStore();
		const result = await simulateInteraction(
			commandInteraction({
				path: 'member list',
				user: { id: MEMBER_ID, name: 'okazu', admin: false },
				guildId: GUILD_ID,
			}),
			{ store, guildId: GUILD_ID },
		);

		expect(result.replies[0]).toContain('管理者権限');
		expect(store.audits).toHaveLength(1);
		expect(store.members.size).toBe(1);
	});

	it('承認ボタンを押すと、承認待ちの action が実行される', async () => {
		const store = memberStore();
		const pending = store.seedPending({
			actionId: 'member.grade',
			input: { user: MEMBER_ID, grade: 4 },
			summary: '学年の変更',
			requestedBy: 'admin',
		});

		const result = await simulateInteraction(
			componentInteraction({
				customId: `act:pending.approve:${pending.id}`,
				user: { id: '999999999999999999', name: 'admin', admin: true },
				guildId: GUILD_ID,
			}),
			{ store, guildId: GUILD_ID },
		);

		expect(result.ack.body).toEqual({ type: 6 });
		expect(result.replies[0]).toContain('学部4年');
		expect((await store.getMember(MEMBER_ID))?.grade).toBe(4);
		expect((await store.getPending(pending.id))?.state).toBe('approved');
	});

	it('モーダルを返す action は defer せず type 9 で応答する', async () => {
		const result = await simulateInteraction(
			componentInteraction({ customId: 'act:promotion.correct:2026', user: { id: MEMBER_ID, name: 'okazu' }, guildId: GUILD_ID }),
			{ store: memberStore(), guildId: GUILD_ID },
		);

		expect(result.ack.body).toMatchObject({ type: 9 });
		expect(modalSummary(result.ack.body)?.title).toBe('来年度の学年を教えてくれ');
		expect(result.replies).toHaveLength(0);
	});

	it('モーダル送信の値が action の input に合成される', async () => {
		const store = memberStore();
		await store.startPromotionCampaign(2026, Date.now() + 60_000);

		const result = await simulateInteraction(
			modalSubmitInteraction({
				customId: 'act:promotion.correct.submit:2026',
				values: { grade: '4', note: '' },
				user: { id: MEMBER_ID, name: 'okazu' },
				guildId: GUILD_ID,
			}),
			{ store, guildId: GUILD_ID },
		);

		expect(result.replies[0]).toContain('学部4年');
		expect((await store.getMember(MEMBER_ID))?.grade).toBe(4);
	});
});
