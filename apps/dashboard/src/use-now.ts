import { useEffect, useState } from 'react';

/** 相対表記を進めるための再描画間隔。データの取得は行わない。 */
const RELATIVE_TIME_TICK_MS = 30_000;

/** 30秒ごとに進む現在時刻。相対表記の再描画に使う。 */
export function useNow(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), RELATIVE_TIME_TICK_MS);
		return () => clearInterval(timer);
	}, []);
	return now;
}
