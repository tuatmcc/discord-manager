import type { InferResponseType } from 'hono/client';
import { applyApi, guildApi, guildsApi } from './client';

type GuildApiClient = ReturnType<typeof guildApi>;

export type GuildSummary = InferResponseType<typeof guildsApi.guilds.$get, 200>['guilds'][number];
export type GuildSettings = InferResponseType<GuildApiClient['settings']['$get'], 200>['settings'];
export type GuildRoles = InferResponseType<GuildApiClient['roles']['$get'], 200>;
export type AssignableRole = GuildRoles['roles'][number];
export type MissingGradeRole = GuildRoles['missingGradeRoles'][number];
export type GuildChannel = InferResponseType<GuildApiClient['channels']['$get'], 200>['channels'][number];
export type MemberView = InferResponseType<GuildApiClient['members']['$get'], 200>['members'][number];
export type MemberDetail = InferResponseType<GuildApiClient['members'][':discordId']['$get'], 200>;
export type PendingAction = InferResponseType<GuildApiClient['pending']['$get'], 200>['pending'][number];
export type YearRecord = InferResponseType<GuildApiClient['years'][':fiscalYear']['$get'], 200>['records'][number];
export type RolloverStatus = InferResponseType<GuildApiClient['years'][':fiscalYear']['rollover']['$get'], 200>;
export type PromotionCampaignView = NonNullable<RolloverStatus['open']>;
export type AssistantActionRecord = InferResponseType<GuildApiClient['assistant']['$post'], 200>['actions'][number];
export type RoleQueue = InferResponseType<GuildApiClient['role-queue']['$get'], 200>;
export type ApplyState = InferResponseType<typeof applyApi.$get, 200>;

export type AuthMe = {
	authenticated: boolean;
	user: { id: string; name: string; inGuild: boolean; managedGuildIds: string[] } | null;
};
