import type { ParsedLocation } from '@tanstack/react-router';
import { describe, expect, it } from 'vitest';
import { overviewViewTransitionTypes } from './overview-transition';

function location(pathname: string): ParsedLocation {
	return { pathname } as ParsedLocation;
}

describe('overviewViewTransitionTypes', () => {
	it('再読み込みなど旧ページが無いときは遷移しない', () => {
		expect(overviewViewTransitionTypes({ toLocation: location('/overview') })).toBe(false);
	});
});
