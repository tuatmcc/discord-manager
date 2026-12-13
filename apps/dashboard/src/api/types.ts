import type { InferResponseType } from 'hono/client';
import { applyApi } from './client';
import type { ApiClient } from './client';

export type Settings = InferResponseType<ApiClient['settings']['$get'], 200>['settings'];
export type Roles = InferResponseType<ApiClient['roles']['$get'], 200>;
export type AssignableRole = Roles['roles'][number];
export type MissingGradeRole = Roles['missingGradeRoles'][number];
export type Channel = InferResponseType<ApiClient['channels']['$get'], 200>['channels'][number];
export type MemberView = InferResponseType<ApiClient['members']['$get'], 200>['members'][number];
export type MemberDetail = InferResponseType<ApiClient['members'][':discordId']['$get'], 200>;
export type PendingAction = InferResponseType<ApiClient['pending']['$get'], 200>['pending'][number];
export type YearRecord = InferResponseType<ApiClient['years'][':fiscalYear']['$get'], 200>['records'][number];
export type RolloverStatus = InferResponseType<ApiClient['years'][':fiscalYear']['rollover']['$get'], 200>;
export type PromotionCampaignView = NonNullable<RolloverStatus['open']>;
export type AssistantActionRecord = InferResponseType<ApiClient['assistant']['$post'], 200>['actions'][number];
export type RoleQueue = InferResponseType<ApiClient['role-queue']['$get'], 200>;
export type ApplyState = InferResponseType<typeof applyApi.$get, 200>;

export type AuthMe = {
	authenticated: boolean;
	user: { id: string; name: string; inGuild: boolean | null; canManage: boolean } | null;
};
