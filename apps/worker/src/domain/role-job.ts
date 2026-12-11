export type RoleOp = 'add' | 'remove';

export type RoleQueueState = 'queued' | 'done' | 'failed';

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
