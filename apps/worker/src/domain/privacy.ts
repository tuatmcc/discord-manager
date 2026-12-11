import type { ProfileFields } from './types';

export function maskValue(value: string | null): string | null {
	if (value === null) return null;
	if (value.length <= 1) return '***';
	return `${value[0]}***`;
}

export function maskProfile(profile: ProfileFields): ProfileFields {
	const masked: ProfileFields = {};
	for (const [key, value] of Object.entries(profile)) masked[key] = maskValue(value);
	return masked;
}
