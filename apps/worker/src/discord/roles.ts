import type { APIRole } from 'discord-api-types/v10';
import type { AssignableRole, BlockedRole, GuildRoleCatalog } from '../domain/role-catalog';

/**
 * ロール一覧から割り当て可能・不可能を分類する。
 * `roles` は Discord の GET /guilds/{id}/roles の結果。
 *
 * @everyone（id がサーバー ID）と、連携アプリが管理するロール（`managed`）は
 * 付け替えられないので候補から外す。bot は自分の最高位のロール以上のロールを
 * 付与できないため、`botRoleIds` から求めた最高位以上のロールも外す。
 * 並びは Discord と同じ「強い順」（position の降順）。
 */
export function guildRoleCatalog(roles: readonly APIRole[], guildId: string, botRoleIds: readonly string[]): GuildRoleCatalog {
	const botRoles = new Set(botRoleIds);
	const botHighestPosition = roles.reduce((highest, role) => (botRoles.has(role.id) ? Math.max(highest, role.position) : highest), 0);
	const assignable: AssignableRole[] = [];
	const blocked: BlockedRole[] = [];

	for (const role of roles) {
		if (role.id === guildId) {
			blocked.push({ id: role.id, name: role.name, reason: 'everyone' });
		} else if (role.managed) {
			blocked.push({ id: role.id, name: role.name, reason: 'managed' });
		} else if (role.position >= botHighestPosition) {
			blocked.push({ id: role.id, name: role.name, reason: 'above-bot' });
		} else {
			assignable.push({ id: role.id, name: role.name, color: role.colors.primary_color, position: role.position });
		}
	}

	assignable.sort((a, b) => b.position - a.position || a.name.localeCompare(b.name, 'ja'));
	return { assignable, blocked, existingRoleIds: roles.map((role) => role.id) };
}

export function assignableRoles(roles: readonly APIRole[], guildId: string, botRoleIds: readonly string[]): AssignableRole[] {
	return guildRoleCatalog(roles, guildId, botRoleIds).assignable;
}
