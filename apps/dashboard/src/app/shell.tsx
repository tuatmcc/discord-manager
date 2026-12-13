import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, type ReactNode } from 'react';
import { authQuery } from '../api/queries';
import { errorText } from '../api/error';
import { Header } from './header';
import { loginNotice } from './login-notice';
import { NoticeText, useNotice } from './notice';

export function AppShell({ children }: { children: ReactNode }) {
	const { notice, showNotice } = useNotice();
	const noticeRef = useRef(notice);
	const lastAuthFailure = useRef<string | null>(null);
	const auth = useQuery(authQuery);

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

	return (
		<main>
			<Header sessionName={auth.data?.authenticated === true ? (auth.data.user?.name ?? '') : null} />
			<NoticeText notice={notice} />
			{children}
		</main>
	);
}
