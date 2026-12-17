import type { DiscordRest } from '../discord/rest';
import { DiscordApiError } from '../discord/rest';
import type { Database } from './database';
import * as queries from './queries';

const MEMBERSHIP_CHECK_CONCURRENCY = 8;

export type MembershipReconcileResult = {
	/** Discord への在籍を確認した部員数。 */
	checked: number;
	left: number;
	reactivated: number;
};

/** 全在籍・退会者の在籍を Discord と突き合わせ、登録情報へ反映する。ロールには触らない。 */
export async function reconcileMembership(params: { db: Database; rest: DiscordRest }): Promise<MembershipReconcileResult> {
	const members = queries.listMembers(params.db).filter((member) => member.status === 'active' || member.status === 'left');
	if (members.length === 0) return { checked: 0, left: 0, reactivated: 0 };

	const present = new Set<string>();
	for (let index = 0; index < members.length; index += MEMBERSHIP_CHECK_CONCURRENCY) {
		const chunk = members.slice(index, index + MEMBERSHIP_CHECK_CONCURRENCY);
		const results = await Promise.all(
			chunk.map(async (member) => ({
				discordId: member.discordId,
				present: await isGuildMember(params, member.discordId),
			})),
		);
		for (const result of results) {
			if (result.present) present.add(result.discordId);
		}
	}

	const active = members.filter((member) => member.status === 'active');
	const leaving = active.filter((member) => !present.has(member.discordId));
	const returning = members.filter((member) => member.status === 'left' && present.has(member.discordId));
	if (leaving.length > 1 && leaving.length === active.length) {
		throw new Error('全員がサーバーにいないと判定されたため、同期を中断しました。Discord の接続状態を確認してください。');
	}

	const now = Date.now();
	for (const member of leaving) queries.markMemberLeft(params.db, member.discordId, now);
	for (const member of returning) queries.markMemberPresent(params.db, member.discordId, now);

	return { checked: members.length, left: leaving.length, reactivated: returning.length };
}

/** 1人の在籍だけを Discord と突き合わせる。pending は状態を変えない（承認は別操作）。 */
export async function reconcileMember(params: { db: Database; rest: DiscordRest; discordId: string }): Promise<MembershipReconcileResult> {
	const member = queries.getMember(params.db, params.discordId);
	if (!member) return { checked: 0, left: 0, reactivated: 0 };

	const present = await isGuildMember(params, params.discordId);
	const now = Date.now();
	if (present) {
		queries.markMemberPresent(params.db, params.discordId, now);
		return { checked: 1, left: 0, reactivated: member.status === 'left' ? 1 : 0 };
	}
	queries.markMemberLeft(params.db, params.discordId, now);
	return { checked: 1, left: member.status === 'active' ? 1 : 0, reactivated: 0 };
}

async function isGuildMember(params: { db: Database; rest: DiscordRest }, discordId: string): Promise<boolean> {
	try {
		const member = await params.rest.getMember(discordId);
		queries.setMemberDiscordProfile(params.db, discordId, {
			username: member.user.username,
			avatar: member.user.avatar ?? null,
		});
		return true;
	} catch (error) {
		if (error instanceof DiscordApiError && error.status === 404) return false;
		throw error;
	}
}
