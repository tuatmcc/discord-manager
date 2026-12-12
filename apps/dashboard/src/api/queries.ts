import { queryOptions } from '@tanstack/react-query';
import { guildApi, guildsApi } from './client';
import { readJson } from './error';
import type {
	AssignableRole,
	AuthMe,
	GuildChannel,
	GuildSettings,
	GuildSummary,
	MemberDetail,
	MemberView,
	PendingAction,
	RoleQueue,
	YearRecord,
} from './types';

export const REFRESH_INTERVAL_MS = 30_000;

export const authQuery = queryOptions({
	queryKey: ['auth'],
	queryFn: async (): Promise<AuthMe> => {
		const response = await fetch('/auth/me', { credentials: 'include' });
		return readJson(response, 'ログイン状態を取得できませんでした');
	},
	staleTime: 60_000,
	refetchInterval: REFRESH_INTERVAL_MS,
});

export const guildsQuery = queryOptions({
	queryKey: ['guilds'],
	queryFn: async (): Promise<GuildSummary[]> => {
		const body = await readJson<{ guilds: GuildSummary[] }>(await guildsApi.guilds.$get(), 'サーバー一覧を取得できませんでした');
		return body.guilds;
	},
	refetchInterval: REFRESH_INTERVAL_MS,
});

export const rolesQueryKey = (guildId: string) => ['guild-roles', guildId] as const;
export const channelsQueryKey = (guildId: string) => ['guild-channels', guildId] as const;

export const guildQueryKeys = {
	all: (guildId: string) => ['guild', guildId] as const,
	members: (guildId: string) => ['guild', guildId, 'members'] as const,
	memberDetail: (guildId: string, discordId: string) => ['guild', guildId, 'members', discordId] as const,
	settings: (guildId: string) => ['guild', guildId, 'settings'] as const,
	pending: (guildId: string) => ['guild', guildId, 'pending'] as const,
	roleQueue: (guildId: string) => ['guild', guildId, 'role-queue'] as const,
	year: (guildId: string, fiscalYear: number) => ['guild', guildId, 'year', fiscalYear] as const,
};

export function rolesQuery(guildId: string) {
	return queryOptions({
		queryKey: rolesQueryKey(guildId),
		queryFn: async (): Promise<AssignableRole[]> => {
			const body = await readJson<{ roles: AssignableRole[] }>(await guildApi(guildId).roles.$get(), 'ロール一覧を取得できませんでした');
			return body.roles;
		},
		staleTime: Number.POSITIVE_INFINITY,
		refetchInterval: (query) => (query.state.status === 'error' ? REFRESH_INTERVAL_MS : false),
	});
}

export function channelsQuery(guildId: string) {
	return queryOptions({
		queryKey: channelsQueryKey(guildId),
		queryFn: async (): Promise<GuildChannel[]> => {
			const body = await readJson<{ channels: GuildChannel[] }>(
				await guildApi(guildId).channels.$get(),
				'チャンネル一覧を取得できませんでした',
			);
			return body.channels;
		},
		staleTime: Number.POSITIVE_INFINITY,
		refetchInterval: (query) => (query.state.status === 'error' ? REFRESH_INTERVAL_MS : false),
	});
}

export function membersQuery(guildId: string) {
	return queryOptions({
		queryKey: guildQueryKeys.members(guildId),
		queryFn: async (): Promise<MemberView[]> => {
			const body = await readJson<{ members: MemberView[] }>(await guildApi(guildId).members.$get(), '部員一覧を取得できませんでした');
			return body.members;
		},
		refetchInterval: REFRESH_INTERVAL_MS,
	});
}

export function memberDetailQuery(guildId: string, discordId: string) {
	return queryOptions({
		queryKey: guildQueryKeys.memberDetail(guildId, discordId),
		queryFn: async (): Promise<MemberDetail> => {
			return readJson<MemberDetail>(
				await guildApi(guildId).members[':discordId'].$get({ param: { discordId } }),
				'詳細を取得できませんでした',
			);
		},
		refetchInterval: REFRESH_INTERVAL_MS,
	});
}

export function settingsQuery(guildId: string) {
	return queryOptions({
		queryKey: guildQueryKeys.settings(guildId),
		queryFn: async (): Promise<GuildSettings> => {
			const body = await readJson<{ settings: GuildSettings }>(await guildApi(guildId).settings.$get(), '設定を取得できませんでした');
			return body.settings;
		},
		refetchInterval: REFRESH_INTERVAL_MS,
	});
}

export function pendingQuery(guildId: string) {
	return queryOptions({
		queryKey: guildQueryKeys.pending(guildId),
		queryFn: async (): Promise<PendingAction[]> => {
			const body = await readJson<{ pending: PendingAction[] }>(await guildApi(guildId).pending.$get(), '承認待ちを取得できませんでした');
			return body.pending;
		},
		refetchInterval: REFRESH_INTERVAL_MS,
	});
}

export function roleQueueQuery(guildId: string) {
	return queryOptions({
		queryKey: guildQueryKeys.roleQueue(guildId),
		queryFn: async (): Promise<RoleQueue> => {
			return readJson<RoleQueue>(await guildApi(guildId)['role-queue'].$get(), 'ロール同期キューを取得できませんでした');
		},
		refetchInterval: REFRESH_INTERVAL_MS,
	});
}

export function yearQuery(guildId: string, fiscalYear: number) {
	return queryOptions({
		queryKey: guildQueryKeys.year(guildId, fiscalYear),
		queryFn: async (): Promise<YearRecord[]> => {
			const body = await readJson<{ records: YearRecord[] }>(
				await guildApi(guildId).years[':fiscalYear'].$get({ param: { fiscalYear: String(fiscalYear) } }),
				'年度を取得できませんでした',
			);
			return body.records;
		},
		refetchInterval: REFRESH_INTERVAL_MS,
	});
}
