import type { ProfileFields } from './types';

/**
 * 個人情報のマスク。
 *
 * dashboard の API は既定で値を伏せる（項目の有無だけ分かる）。値を出す導線は
 * Discord OAuth のセッションと管理者判定を入れてからにする。
 */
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
