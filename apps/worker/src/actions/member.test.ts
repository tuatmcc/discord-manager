import { describe, expect, it, vi } from 'vitest';
import type { GuildStoreApi } from '../guild-store/contract';
import type { Member, NewMember } from '../domain/types';
import type { DiscordRest } from '../discord/rest';
import { plainText } from '../discord/components';
import type { ActionContext, ActionResult } from './types';
import { memberRegisterExecute } from './member';

const TARGET = '111111111111111111';

function replyText(result: ActionResult): string {
	if (result.kind !== 'reply') throw new Error('reply を期待した');
	return plainText(result.components);
}

function context(options: { syncError?: Error } = {}) {
	const upsertMember = vi.fn(async (input: NewMember): Promise<Member> => ({
		discordId: input.discordId,
		displayName: input.displayName,
		status: input.status ?? 'pending',
		grade: input.grade ?? null,
		joinedAt: 1,
		approvedAt: null,
		leftAt: null,
		consentAt: input.consentAt ?? null,
		source: input.source ?? null,
		updatedAt: 1,
	}));
	const syncMemberRoles = vi.fn(async () => {
		if (options.syncError) throw options.syncError;
		return { queued: 1 };
	});
	const guildStore = { upsertMember, syncMemberRoles } as unknown as GuildStoreApi;
	const ctx: ActionContext = {
		env: {} as Env,
		guildId: 'g',
		actor: { id: 'admin', name: 'admin', isAdmin: true },
		guildStore,
		rest: {} as DiscordRest,
		approval: { approvedBy: 'admin' },
	};
	return { ctx, upsertMember, syncMemberRoles };
}

describe('member.register.execute', () => {
	it('承認済み申請を在籍として登録し、ロール付与キューに追加する', async () => {
		const { ctx, upsertMember, syncMemberRoles } = context();
		const reply = await memberRegisterExecute.run(ctx, {
			user: TARGET,
			username: 'okazu',
			display_name: 'OKAZU',
			grade: 3,
			full_name: '岡図 太郎',
			student_id: '1234567',
			activate: true,
		});
		expect(replyText(reply)).toContain('登録しました。');
		expect(replyText(reply)).toContain('学年ロール: 1 件をキューに追加しました。');
		expect(upsertMember).toHaveBeenCalledWith(
			expect.objectContaining({
				discordId: TARGET,
				username: 'okazu',
				displayName: 'OKAZU',
				grade: 3,
				status: 'active',
				profile: { full_name: '岡図 太郎', student_id: '1234567' },
			}),
		);
		expect(syncMemberRoles).toHaveBeenCalledWith(TARGET);
	});

	it('ロール同期が失敗しても登録自体は成立させる', async () => {
		const { ctx, upsertMember, syncMemberRoles } = context({ syncError: new Error('boom') });
		const reply = await memberRegisterExecute.run(ctx, {
			user: TARGET,
			display_name: 'OKAZU',
			activate: true,
		});
		expect(replyText(reply)).toContain('登録しました。');
		expect(replyText(reply)).toContain('同期に失敗しました');
		expect(upsertMember).toHaveBeenCalled();
		expect(syncMemberRoles).toHaveBeenCalledWith(TARGET);
	});

	it('学年が未設定ならその場で知らせる', async () => {
		const { ctx } = context();
		const reply = await memberRegisterExecute.run(ctx, { user: TARGET, display_name: 'OKAZU', activate: true });
		expect(replyText(reply)).toContain('学年が未設定');
	});
});
