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

export function overviewViewTransitionTypes({
	fromLocation,
	toLocation,
}: {
	fromLocation?: ParsedLocation;
	toLocation: ParsedLocation;
}): Array<string> | false {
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
