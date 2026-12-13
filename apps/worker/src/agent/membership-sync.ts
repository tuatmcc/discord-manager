import type { DiscordRest } from '../discord/rest';
import { DiscordApiError } from '../discord/rest';
import type { MembershipReconcileResult } from '../guild-store/contract';
import type { Database } from './database';
import * as queries from './queries';
import { syncMemberRoles } from './role-sync-service';

const MEMBERSHIP_CHECK_CONCURRENCY = 8;

/**
 * Discord の在籍（外部が正）を、登録情報の写しへ反映する。
 * サーバーにいない在籍者を脱退にし、戻ってきた脱退者を在籍に戻す。
 */
export async function reconcileMembership(params: {
	db: Database;
	guildId: string;
	rest: DiscordRest;
}): Promise<MembershipReconcileResult> {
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

	const existingRoleIds = returning.length > 0 ? await guildRoleIds(params) : undefined;
	for (const member of returning) {
		try {
			await syncMemberRoles({ ...params, discordId: member.discordId, existingRoleIds });
		} catch (error) {
			console.error('role sync failed after reactivation', { discordId: member.discordId, error: String(error) });
		}
	}

	return { checked: members.length, left: leaving.length, reactivated: returning.length };
}

/** ロール一覧が引けなくても、存在確認なしで同期を続ける。 */
async function guildRoleIds(params: { guildId: string; rest: DiscordRest }): Promise<ReadonlySet<string> | undefined> {
	try {
		const roles = await params.rest.getGuildRoles(params.guildId);
		return new Set(roles.map((role) => role.id));
	} catch (error) {
		console.error('membership sync: failed to fetch guild roles', { guildId: params.guildId, error: String(error) });
		return undefined;
	}
}

async function isGuildMember(params: { db: Database; guildId: string; rest: DiscordRest }, discordId: string): Promise<boolean> {
	try {
		const member = await params.rest.getMember(params.guildId, discordId);
		queries.setMemberUsername(params.db, discordId, member.user.username);
		return true;
	} catch (error) {
		if (error instanceof DiscordApiError && error.status === 404) return false;
		throw error;
	}
}
