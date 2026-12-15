import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, type ReactNode } from 'react';
import { authQuery } from '../api/queries';
import { errorText } from '../api/error';
import { Header } from './header';
import { loginNotice } from './login-notice';
import { ToastViewport, useToast } from './toast';

export function AppShell({ children }: { children: ReactNode }) {
	const { showToast, dismissToast } = useToast();
	const authToastRef = useRef<{ id: number; text: string } | null>(null);
	const auth = useQuery(authQuery);

	useEffect(() => {
		const noticeNode = loginNotice();
		if (noticeNode !== null) showToast(noticeNode, true);
	}, [showToast]);

	const authError = auth.error;
	useEffect(() => {
		if (authError !== null) {
			const text = errorText(authError);
			if (authToastRef.current?.text === text) return;
			if (authToastRef.current !== null) dismissToast(authToastRef.current.id);
			authToastRef.current = { id: showToast(text, true), text };
			return;
		}
		if (authToastRef.current !== null) {
			dismissToast(authToastRef.current.id);
			authToastRef.current = null;
		}
	}, [authError, showToast, dismissToast]);

	return (
		<>
			<main>
				<Header
					sessionName={auth.data?.authenticated === true ? (auth.data.user?.username ?? '') : null}
					avatarUrl={auth.data?.authenticated === true ? (auth.data.user?.avatarUrl ?? null) : null}
					canManage={auth.data?.authenticated === true && auth.data.user?.canManage === true}
				/>
				{children}
			</main>
			<ToastViewport />
		</>
	);
}
