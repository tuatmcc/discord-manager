import { useEffect, useRef } from 'react';
import { ApiError, errorText, isAuthError } from '../api/error';
import { useToast } from './toast';

export function useFailureNotice(failures: readonly { label: string; error: unknown }[]): void {
	const { showToast, dismissToast } = useToast();
	const failureText = failures
		.filter((failure) => failure.error !== null && failure.error !== undefined && !isAuthError(failure.error))
		.map(({ label, error }) => (error instanceof ApiError ? `${label}: ${error.status}` : `${label}: ${errorText(error)}`))
		.join(' / ');
	const toastRef = useRef<number | null>(null);

	useEffect(() => {
		if (failureText === '') {
			if (toastRef.current !== null) {
				dismissToast(toastRef.current);
				toastRef.current = null;
			}
			return;
		}
		if (toastRef.current !== null) return;
		toastRef.current = showToast(failureText, true);
		const toastId = toastRef.current;
		return () => {
			dismissToast(toastId);
			if (toastRef.current === toastId) toastRef.current = null;
		};
	}, [failureText, showToast, dismissToast]);
}
