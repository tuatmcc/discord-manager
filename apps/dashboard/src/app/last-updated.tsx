import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { compactTime } from '../format';

/** 相対表記だけを進めるための再描画間隔。取得は行わない。 */
const LABEL_TICK_MS = 30_000;

export function LastUpdated() {
	const queryClient = useQueryClient();
	const subscribe = useCallback((onChange: () => void) => queryClient.getQueryCache().subscribe(onChange), [queryClient]);
	const getSnapshot = useCallback(() => latestDataUpdatedAt(queryClient), [queryClient]);
	const updatedAt = useSyncExternalStore(subscribe, getSnapshot);
	const now = useLabelClock();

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

function useLabelClock(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), LABEL_TICK_MS);
		return () => clearInterval(timer);
	}, []);
	return now;
}
