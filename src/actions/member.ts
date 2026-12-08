import { z } from 'zod';
import { defineAction } from './registry';
import { container, separator, text, truncate } from '../discord/components';
import type { Reply } from './types';
import type { Member } from '../agent/types';

function describeMember(member: Member): string {
	const grade = member.grade === null ? '学年未設定' : `${member.grade}年`;
	const realName = member.realName === null ? '（本名未登録）' : member.realName;
	return `- <@${member.discordId}> ${grade} / ${realName} / ${member.status}`;
}

function memberReply(body: string): Reply {
	return { kind: 'reply', components: [container([text(body)]), separator()] };
}

export const memberWhoami = defineAction({
	id: 'member.whoami',
	description: '自分の登録情報を表示する',
	permission: 'member',
	input: z.object({}),
	async run(ctx) {
		const member = await ctx.ledger.getMember(ctx.actor.id);
		if (!member) {
			return memberReply('まだ台帳に登録されていない。入部申請を送るか、管理者に確認してくれ。');
		}
		return memberReply([`**${member.displayName}**`, describeMember(member)].join('\n'));
	},
});

export const memberList = defineAction({
	id: 'member.list',
	description: '部員一覧を表示する',
	permission: 'admin',
	input: z.object({
		grade: z.coerce.number().int().min(1).max(6).optional(),
		status: z.enum(['pending', 'active', 'left']).optional(),
	}),
	async run(ctx, input) {
		const members = await ctx.ledger.listMembers({ grade: input.grade, status: input.status });
		if (members.length === 0) return memberReply('該当する部員がいない。');

		// 台帳の学年は「現在の学年」。並べ替えは Durable Object 側で済ませてある。
		const body = members.map(describeMember).join('\n');
		const header = `**部員 ${members.length} 件**（grade=${input.grade ?? 'all'}, status=${input.status ?? 'all'}）`;
		return memberReply(truncate([header, body].join('\n')));
	},
});
