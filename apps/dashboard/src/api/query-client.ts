import { QueryClient } from '@tanstack/react-query';
import { authQuery } from './queries';
import type { AuthMe } from './types';

const ERROR_RETRY_INTERVAL_MS = 30_000;

const UNAUTHENTICATED_AUTH: AuthMe = { authenticated: false, user: null };

export function createQueryClient(): QueryClient {
	const queryClient = new QueryClient({
		defaultOptions: {
			queries: {
				retry: false,
				refetchOnWindowFocus: true,
				refetchInterval: (query) => (query.state.status === 'error' ? ERROR_RETRY_INTERVAL_MS : false),
			},
		},
	});
	// プリレンダーとハイドレーション初回を同じ未ログイン表示に揃え、直後に /auth/me を取り直す。
	queryClient.setQueryData(authQuery.queryKey, UNAUTHENTICATED_AUTH, { updatedAt: 0 });
	return queryClient;
}
