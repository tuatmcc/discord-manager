import type { ParsedLocation } from '@tanstack/react-router';

const overviewPath = '/overview';

function syncOriginFromHelpLink() {
	const helpLink = document.querySelector('.brand-help');
	if (helpLink === null) {
		return;
	}
	const { left, top, width, height } = helpLink.getBoundingClientRect();
	const rootStyle = document.documentElement.style;
	rootStyle.setProperty('--overview-vt-x', `${left + width / 2}px`);
	rootStyle.setProperty('--overview-vt-y', `${top + height / 2}px`);
}

/**
 * 「？」リンクを起点に円が広がって overview になり、戻るときは円へ縮む遷移。
 * 遷移タイプの判定時点では旧ページがまだ表示されているため、そこで起点を測る。
 * overview 上では「？」が無いので、入ったときの座標が戻りにも使われる。
 */
export function overviewViewTransitionTypes({
	fromLocation,
	toLocation,
}: {
	fromLocation?: ParsedLocation;
	toLocation: ParsedLocation;
}): Array<string> | false {
	// 初回読み込みや再読み込みでは旧ページが無いので遷移として扱わない
	if (fromLocation === undefined) {
		return false;
	}
	const fromOverview = fromLocation.pathname === overviewPath;
	const toOverview = toLocation.pathname === overviewPath;
	if (toOverview && !fromOverview) {
		syncOriginFromHelpLink();
		return ['to-overview'];
	}
	if (fromOverview && !toOverview) {
		syncOriginFromHelpLink();
		return ['from-overview'];
	}
	return false;
}
