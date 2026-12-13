import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { authQuery } from '../api/queries';
import { errorText } from '../api/error';
import { RequireLoginProvider } from './auth';
import { Header } from './header';
import { LastUpdated } from './last-updated';
import { loginNotice } from './login-notice';
import { LoginView } from './login-view';
import { NoticeText, useNotice } from './notice';

export function AppShell({ children }: { children: ReactNode }) {
	const { notice, showNotice } = useNotice();
	const noticeRef = useRef(notice);
	const lastAuthFailure = useRef<string | null>(null);
	const auth = useQuery(authQuery);
	const [revoked, setRevoked] = useState(false);
	const [revokedAt, setRevokedAt] = useState<number | null>(null);
	const requireLogin = useCallback(() => {
		setRevoked(true);
		setRevokedAt(Date.now());
	}, []);

	useEffect(() => {
		noticeRef.current = notice;
	}, [notice]);

	useEffect(() => {
		const noticeNode = loginNotice();
		if (noticeNode !== null) showNotice(noticeNode);
	}, [showNotice]);

	const authError = auth.error;
	useEffect(() => {
		if (authError !== null) {
			const text = errorText(authError);
			if (lastAuthFailure.current === text) return;
			lastAuthFailure.current = text;
			showNotice(text, true);
			return;
		}
		const previous = lastAuthFailure.current;
		lastAuthFailure.current = null;
		if (previous !== null && noticeRef.current.isError && noticeRef.current.content === previous) showNotice('');
	}, [authError, showNotice]);

	useEffect(() => {
		if (!revoked || revokedAt === null || auth.isFetching) return;
		if (auth.data?.authenticated === true && auth.dataUpdatedAt > revokedAt) setRevoked(false);
	}, [revoked, revokedAt, auth.data, auth.dataUpdatedAt, auth.isFetching]);

	const hasSession = !revoked && auth.data?.authenticated === true;
	const canUseDashboard = hasSession && auth.data?.user?.canManage === true;
	const showLogin = auth.data !== undefined && !canUseDashboard;
	const sessionName = auth.data?.authenticated === true ? (auth.data.user?.name ?? '') : null;

	return (
		<RequireLoginProvider requireLogin={requireLogin}>
			<main>
				<Header sessionName={sessionName} />
				<NoticeText notice={notice} />
				{showLogin ? <LoginView signedIn={auth.data?.authenticated === true} sessionName={sessionName} /> : null}
				{canUseDashboard ? children : null}
				{canUseDashboard ? <LastUpdated /> : null}
			</main>
		</RequireLoginProvider>
	);
}
