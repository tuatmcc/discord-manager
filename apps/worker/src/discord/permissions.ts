export const ADMINISTRATOR = 1n << 3n;
export const MANAGE_GUILD = 1n << 5n;

const GUILD_MANAGER = ADMINISTRATOR | MANAGE_GUILD;

export function canManageGuild(permissions: string | bigint | null | undefined): boolean {
	if (permissions === null || permissions === undefined) return false;
	return (BigInt(permissions) & GUILD_MANAGER) !== 0n;
}

/** メンバーが持つロールと @everyone の権限を合成する。 */
export function memberPermissionBits(
	roles: readonly { id: string; permissions: string }[],
	memberRoleIds: readonly string[],
	everyoneRoleId: string,
): bigint {
	const assigned = new Set(memberRoleIds);
	return roles.reduce((bits, role) => (role.id === everyoneRoleId || assigned.has(role.id) ? bits | BigInt(role.permissions) : bits), 0n);
}
