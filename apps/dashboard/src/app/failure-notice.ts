import { useEffect, useRef } from 'react';
import { ApiError, errorText, isAuthError } from '../api/error';
import { useNotice } from './notice';

export function useFailureNotice(failures: readonly { label: string; error: unknown }[]): void {
	const { notice, showNotice } = useNotice();
	const failureText = failures
		.filter((failure) => failure.error !== null && failure.error !== undefined && !isAuthError(failure.error))
		.map(({ label, error }) => (error instanceof ApiError ? `${label}: ${error.status}` : `${label}: ${errorText(error)}`))
		.join(' / ');
	const lastFailure = useRef<string | null>(null);
	const noticeRef = useRef(notice);

	useEffect(() => {
		noticeRef.current = notice;
	}, [notice]);

	useEffect(() => {
		if (failureText === '') {
			const previous = lastFailure.current;
			lastFailure.current = null;
			if (previous !== null && noticeRef.current.isError && noticeRef.current.content === previous) showNotice('');
			return;
		}
		if (lastFailure.current === failureText) return;
		lastFailure.current = failureText;
		showNotice(failureText, true);
	}, [failureText, showNotice]);

	useEffect(
		() => () => {
			const previous = lastFailure.current;
			if (previous !== null && noticeRef.current.isError && noticeRef.current.content === previous) showNotice('');
		},
		[showNotice],
	);
}
