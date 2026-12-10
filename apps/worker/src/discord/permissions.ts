export const ADMINISTRATOR = 1n << 3n;
export const MANAGE_GUILD = 1n << 5n;

const GUILD_MANAGER = ADMINISTRATOR | MANAGE_GUILD;

/** ギルドの管理権限（管理者 or サーバー管理）を持つか。 */
export function canManageGuild(permissions: string | bigint | null | undefined): boolean {
	if (permissions === null || permissions === undefined) return false;
	return (BigInt(permissions) & GUILD_MANAGER) !== 0n;
}
