import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';
import { compactTime } from '../format';
import { useNow } from '../use-now';

export function LastUpdated() {
	const queryClient = useQueryClient();
	const subscribe = useCallback((onChange: () => void) => queryClient.getQueryCache().subscribe(onChange), [queryClient]);
	const getSnapshot = useCallback(() => latestDataUpdatedAt(queryClient), [queryClient]);
	const updatedAt = useSyncExternalStore(subscribe, getSnapshot);
	const now = useNow();

	if (updatedAt === null) return null;
	return <p className="last-updated">最終更新: {compactTime(updatedAt - now)}</p>;
}

/** キャッシュ内で最後にデータが更新された時刻。 */
function latestDataUpdatedAt(queryClient: QueryClient): number | null {
	let latest: number | null = null;
	for (const query of queryClient.getQueryCache().getAll()) {
		const updatedAt = query.state.dataUpdatedAt;
		if (updatedAt === 0) continue;
		if (latest === null || updatedAt > latest) latest = updatedAt;
	}
	return latest;
}
