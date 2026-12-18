import type { InferResponseType } from 'hono/client';
import { applyApi } from './client';
import type { ApiClient } from './client';

export type Settings = InferResponseType<ApiClient['settings']['$get'], 200>['settings'];
export type Roles = InferResponseType<ApiClient['roles']['$get'], 200>;
export type AssignableRole = Roles['roles'][number];
export type MissingGradeRole = Roles['missingGradeRoles'][number];
export type Channel = InferResponseType<ApiClient['channels']['$get'], 200>['channels'][number];
export type MemberView = InferResponseType<ApiClient['members']['$get'], 200>['members'][number];
export type SyncStatus = InferResponseType<ApiClient['members']['sync-status']['$get'], 200>;
export type MemberDetail = InferResponseType<ApiClient['members'][':discordId']['$get'], 200>;
export type PendingAction = InferResponseType<ApiClient['pending']['$get'], 200>['pending'][number];
export type RolloverStatus = InferResponseType<ApiClient['years'][':fiscalYear']['rollover']['$get'], 200>;
export type ApplyState = InferResponseType<typeof applyApi.$get, 200>;

export type AuthMe = {
	authenticated: boolean;
	user: { id: string; username: string; avatarUrl: string | null; name: string; inGuild: boolean | null; canManage: boolean } | null;
};
