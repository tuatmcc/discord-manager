import type { APIRole } from 'discord-api-types/v10';

/**
 * ダッシュボードで学年に割り当てられるロール。
 *
 * @everyone（id がサーバー ID）と、連携アプリが管理するロール（`managed`）は
 * 付け替えられないので候補から外す。bot は自分の最高位のロール以上のロールを
 * 付与できないため、`botRoleIds` から求めた最高位以上のロールも外す。
 * 並びは Discord と同じ「強い順」（position の降順）。
 */
export type AssignableRole = {
	id: string;
	name: string;
	/** ロールの色（0 は無色）。 */
	color: number;
	position: number;
};

export function assignableRoles(roles: readonly APIRole[], guildId: string, botRoleIds: readonly string[]): AssignableRole[] {
	const botRoles = new Set(botRoleIds);
	const botHighestPosition = roles.reduce((highest, role) => (botRoles.has(role.id) ? Math.max(highest, role.position) : highest), 0);

	return [...roles]
		.filter((role) => role.id !== guildId && !role.managed && role.position < botHighestPosition)
		.sort((a, b) => b.position - a.position || a.name.localeCompare(b.name, 'ja'))
		.map((role) => ({ id: role.id, name: role.name, color: role.colors.primary_color, position: role.position }));
}
