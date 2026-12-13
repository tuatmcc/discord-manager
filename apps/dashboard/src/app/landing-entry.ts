import type { AuthMe } from '../api/types';

export type AdminEntry = { kind: 'login' } | { kind: 'dashboard'; name: string } | { kind: 'no-permission'; name: string };

export function adminEntryOf(auth: AuthMe | undefined): AdminEntry {
	if (auth === undefined || !auth.authenticated || auth.user === null) return { kind: 'login' };
	if (auth.user.canManage) return { kind: 'dashboard', name: auth.user.name };
	return { kind: 'no-permission', name: auth.user.name };
}
