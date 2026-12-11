export type RoleOp = 'add' | 'remove';

export type RoleQueueState = 'queued' | 'done' | 'failed';

/** 管理画面向けの1件。メンバーが台帳に居れば表示名を添える。 */
export type RoleJobView = {
	id: string;
	discordId: string;
	displayName: string | null;
	roleId: string;
	op: RoleOp;
	state: RoleQueueState;
	attempts: number;
	notBefore: number;
	lastError: string | null;
	updatedAt: number;
};
