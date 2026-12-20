export type AssignableRole = {
	id: string;
	name: string;
	/** ロールの色（0 は無色）。 */
	color: number;
	position: number;
};

export type RoleAssignmentBlocker = 'everyone' | 'managed' | 'above-bot';

export type BlockedRole = {
	id: string;
	name: string;
	reason: RoleAssignmentBlocker;
};

export type GuildRoleCatalog = {
	assignable: AssignableRole[];
	blocked: BlockedRole[];
	/** Discord に実在する全ロール ID（削除済みロールの判定用）。 */
	existingRoleIds: string[];
};
