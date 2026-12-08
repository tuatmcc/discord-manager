import { z } from 'zod';
import type { APIGuildMember } from 'discord-api-types/v10';
import { defineAction } from './registry';
import { container, separator, text, truncate } from '../discord/components';
import type { Reply } from './types';
import type { MemberView } from '../agent/types';
import { diffGradeRoles } from '../agent/role-sync';

const snowflake = z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID を渡す');

function describeMember(member: MemberView): string {
	const grade = member.grade === null ? '学年不明' : `${member.grade}年${member.gradeSource === 'override' ? '（上書き）' : ''}`;
	const enrolled = member.enrolledYear === null ? '' : ` / ${member.enrolledYear}年度入学`;
	return `- <@${member.discordId}> ${grade} / ${member.status}${enrolled}`;
}

function memberReply(body: string): Reply {
	return { kind: 'reply', components: [container([text(truncate(body))]), separator()] };
}

export const memberWhoami = defineAction({
	id: 'member.whoami',
	description: '自分の登録情報を表示する',
	permission: 'member',
	input: z.object({}),
	async run(ctx) {
		const detail = await ctx.ledger.getMemberDetail(ctx.actor.id);
		if (!detail) {
			return memberReply('まだ台帳に登録されていない。入部申請を送るか、管理者に確認してくれ。');
		}
		// 個人情報は本人にだけ返す（この応答は ephemeral）
		const profile = Object.entries(detail.profile)
			.map(([key, value]) => `- ${key}: ${value ?? '(未設定)'}`)
			.join('\n');
		const body = [
			`**${detail.member.displayName}**`,
			describeMember(detail.member),
			profile ? `\n登録済みの項目:\n${profile}` : '\n個人情報は未登録。',
		].join('\n');
		return memberReply(body);
	},
});

export const memberList = defineAction({
	id: 'member.list',
	description: '部員一覧を表示する',
	permission: 'admin',
	input: z.object({
		grade: z.coerce.number().int().min(1).max(10).optional(),
		status: z.enum(['pending', 'active', 'left']).optional(),
	}),
	async run(ctx, input) {
		const members = await ctx.ledger.listMembers({ grade: input.grade, status: input.status });
		if (members.length === 0) return memberReply('該当する部員がいない。');

		// 個人情報は出さない。名前は Discord の表示名だけ。
		const body = members.map(describeMember).join('\n');
		const header = `**部員 ${members.length} 件**（grade=${input.grade ?? 'all'}, status=${input.status ?? 'all'}）`;
		return memberReply([header, body].join('\n'));
	},
});

export const memberRegister = defineAction({
	id: 'member.register',
	description: '部員を登録する（個人情報は台帳と別テーブルに入る）',
	permission: 'admin',
	input: z.object({
		user: snowflake,
		display_name: z.string().min(1).max(100),
		// コマンドのオプション名（Discord は小文字のみ許可）に合わせる
		enrolled_year: z.coerce.number().int().min(2000).max(2100).optional(),
		grade: z.coerce.number().int().min(1).max(10).optional(),
		full_name: z.string().min(1).max(100).optional(),
		student_id: z.string().min(1).max(50).optional(),
		activate: z.boolean().optional(),
	}),
	async run(ctx, input) {
		const profile: Record<string, string> = {};
		if (input.full_name !== undefined) profile.full_name = input.full_name;
		if (input.student_id !== undefined) profile.student_id = input.student_id;

		const member = await ctx.ledger.upsertMember({
			discordId: input.user,
			displayName: input.display_name,
			enrolledYear: input.enrolled_year ?? null,
			gradeOverride: input.grade ?? undefined,
			status: input.activate ? 'active' : undefined,
			consentAt: Object.keys(profile).length > 0 ? Date.now() : null,
			source: 'command',
			profile,
		});

		return memberReply(
			['登録した。', describeMember(member), Object.keys(profile).length > 0 ? `個人情報: ${Object.keys(profile).join(', ')}` : '']
				.filter(Boolean)
				.join('\n'),
		);
	},
});

export const memberRoles = defineAction({
	id: 'member.roles',
	description: '台帳の学年と実際のロールのずれを確認する',
	permission: 'admin',
	input: z.object({ user: snowflake.optional() }),
	async run(ctx, input) {
		const userId = input.user ?? ctx.actor.id;
		const detail = await ctx.ledger.getMemberDetail(userId);
		if (!detail) return memberReply(`<@${userId}> は台帳にいない。`);

		const settings = await ctx.ledger.getSettings();
		const discordMember = (await ctx.rest.getMember(ctx.guildId, userId)) as APIGuildMember;
		const drift = diffGradeRoles({ grade: detail.member.grade, settings, actualRoleIds: discordMember.roles });

		const lines = [
			`**<@${userId}>** ${detail.member.grade === null ? '学年不明' : `${detail.member.grade}年`}`,
			`期待ロール: ${drift.expectedRoleId === null ? '(なし)' : `<@&${drift.expectedRoleId}>`}`,
		];
		if (drift.inSync) {
			lines.push('ずれは無い。');
		} else {
			if (drift.missing.length > 0) lines.push(`付いていない: ${drift.missing.map((id) => `<@&${id}>`).join(', ')}`);
			if (drift.unexpected.length > 0) lines.push(`余分に付いている: ${drift.unexpected.map((id) => `<@&${id}>`).join(', ')}`);
		}
		return memberReply(lines.join('\n'));
	},
});
