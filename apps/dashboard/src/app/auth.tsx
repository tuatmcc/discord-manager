import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { isAuthError } from '../api/error';

type AuthContextValue = { requireLogin: () => void };

const AuthContext = createContext<AuthContextValue | null>(null);

export function RequireLoginProvider({ requireLogin, children }: { requireLogin: () => void; children: ReactNode }) {
	const value = useMemo(() => ({ requireLogin }), [requireLogin]);
	return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useRequireLogin(): () => void {
	const value = useContext(AuthContext);
	if (value === null) throw new Error('RequireLoginProvider の外で useRequireLogin を呼んだ');
	return value.requireLogin;
}

export function useAuthGuard(error: unknown): void {
	const requireLogin = useRequireLogin();
	useEffect(() => {
		if (isAuthError(error)) requireLogin();
	}, [error, requireLogin]);
}

export async function logout(): Promise<void> {
	await fetch('/auth/logout', { method: 'POST', credentials: 'include' });
	location.reload();
}
