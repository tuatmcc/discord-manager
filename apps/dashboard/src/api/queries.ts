import { queryOptions } from '@tanstack/react-query';
import { api } from './client';
import { readJson } from './error';
import type { AuthMe, Channel, MemberDetail, MemberView, PendingAction, Roles, RolloverStatus, Settings, SyncStatus } from './types';

export const authQuery = queryOptions({
	queryKey: ['auth'],
	queryFn: async (): Promise<AuthMe> => {
		const response = await fetch('/auth/me', { credentials: 'include' });
		return readJson(response, 'ログイン状態を取得できませんでした');
	},
	staleTime: 60_000,
});

export const rolesQueryKey = ['dashboard', 'roles'] as const;
export const channelsQueryKey = ['dashboard', 'channels'] as const;

export const queryKeys = {
	all: () => ['dashboard'] as const,
	members: () => ['dashboard', 'members'] as const,
	syncStatus: () => ['dashboard', 'sync-status'] as const,
	memberDetail: (discordId: string) => ['dashboard', 'members', discordId] as const,
	settings: () => ['dashboard', 'settings'] as const,
	pending: () => ['dashboard', 'pending'] as const,
	rollover: (fiscalYear: number) => ['dashboard', 'rollover', fiscalYear] as const,
};

export const rolesQuery = queryOptions({
	queryKey: rolesQueryKey,
	queryFn: async (): Promise<Roles> => readJson<Roles>(await api.roles.$get(), 'ロール一覧を取得できませんでした'),
	staleTime: Number.POSITIVE_INFINITY,
});

export const channelsQuery = queryOptions({
	queryKey: channelsQueryKey,
	queryFn: async (): Promise<Channel[]> => {
		const body = await readJson<{ channels: Channel[] }>(await api.channels.$get(), 'チャンネル一覧を取得できませんでした');
		return body.channels;
	},
	staleTime: Number.POSITIVE_INFINITY,
});

export const membersQuery = queryOptions({
	queryKey: queryKeys.members(),
	queryFn: async (): Promise<MemberView[]> => {
		const body = await readJson<{ members: MemberView[] }>(await api.members.$get(), '部員一覧を取得できませんでした');
		return body.members;
	},
});

const SYNC_STATUS_POLL_INTERVAL_MS = 3_000;

export const syncStatusQuery = queryOptions({
	queryKey: queryKeys.syncStatus(),
	queryFn: async (): Promise<SyncStatus> => readJson<SyncStatus>(await api.members['sync-status'].$get(), '同期状態を取得できませんでした'),
	refetchInterval: (query) => {
		if (query.state.status === 'error') return 30_000;
		const status = query.state.data;
		if (status === undefined) return false;
		return status.queue.resyncing > 0 || status.queue.queued > 0 ? SYNC_STATUS_POLL_INTERVAL_MS : false;
	},
});

export function memberDetailQuery(discordId: string) {
	return queryOptions({
		queryKey: queryKeys.memberDetail(discordId),
		queryFn: async (): Promise<MemberDetail> =>
			readJson<MemberDetail>(await api.members[':discordId'].$get({ param: { discordId } }), '詳細を取得できませんでした'),
	});
}

export const settingsQuery = queryOptions({
	queryKey: queryKeys.settings(),
	queryFn: async (): Promise<Settings> => {
		const body = await readJson<{ settings: Settings }>(await api.settings.$get(), '設定を取得できませんでした');
		return body.settings;
	},
});

export const pendingQuery = queryOptions({
	queryKey: queryKeys.pending(),
	queryFn: async (): Promise<PendingAction[]> => {
		const body = await readJson<{ pending: PendingAction[] }>(await api.pending.$get(), '承認待ちを取得できませんでした');
		return body.pending;
	},
});

export function rolloverStatusQuery(fiscalYear: number) {
	return queryOptions({
		queryKey: queryKeys.rollover(fiscalYear),
		queryFn: async (): Promise<RolloverStatus> =>
			readJson<RolloverStatus>(
				await api.years[':fiscalYear'].rollover.$get({ param: { fiscalYear: String(fiscalYear) } }),
				'一括進級の状態を取得できませんでした',
			),
		staleTime: 30_000,
	});
}
