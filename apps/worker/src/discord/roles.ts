import type { APIRole } from 'discord-api-types/v10';

/**
 * ダッシュボードで学年に割り当てられるロール。
 *
 * @everyone（id がギルド ID）と、連携アプリが管理するロール（`managed`）は
 * 付け替えられないので候補から外す。並びは Discord と同じ「強い順」（position の降順）。
 *
 * ここでは bot のロールより上にあるかは見ない。実際に付けられるかは Discord が決めるので、
 * 失敗はロールキューの `last_error` に出る。
 */
export type AssignableRole = {
	id: string;
	name: string;
	/** ロールの色（0 は無色）。 */
	color: number;
	position: number;
};

export function assignableRoles(roles: readonly APIRole[], guildId: string): AssignableRole[] {
	return [...roles]
		.filter((role) => role.id !== guildId && !role.managed)
		.sort((a, b) => b.position - a.position || a.name.localeCompare(b.name, 'ja'))
		.map((role) => ({ id: role.id, name: role.name, color: role.colors.primary_color, position: role.position }));
}
