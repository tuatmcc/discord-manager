import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export type Toast = { id: number; content: ReactNode; isError: boolean };

type ToastContextValue = {
	toasts: readonly Toast[];
	showToast: (content: ReactNode, isError?: boolean) => number;
	dismissToast: (id: number) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

const AUTO_DISMISS_MS = 6000;
const MAX_TOASTS = 5;

export function ToastProvider({ children }: { children: ReactNode }) {
	const [toasts, setToasts] = useState<readonly Toast[]>([]);
	const toastsRef = useRef<readonly Toast[]>([]);
	const timersRef = useRef(new Map<number, ReturnType<typeof setTimeout>>());
	const nextIdRef = useRef(1);

	const dismissToast = useCallback((id: number) => {
		const timer = timersRef.current.get(id);
		if (timer !== undefined) timersRef.current.delete(id);
		clearTimeout(timer);
		toastsRef.current = toastsRef.current.filter((toast) => toast.id !== id);
		setToasts(toastsRef.current);
	}, []);

	const showToast = useCallback(
		(content: ReactNode, isError = false) => {
			if (content === '' || content === null || content === undefined) return -1;
			const existing = toastsRef.current.find((toast) => toast.content === content && toast.isError === isError);
			if (existing !== undefined) return existing.id;
			const id = nextIdRef.current;
			nextIdRef.current += 1;
			const next = [...toastsRef.current, { id, content, isError }];
			for (const toast of next.slice(0, next.length - MAX_TOASTS)) {
				const timer = timersRef.current.get(toast.id);
				if (timer !== undefined) timersRef.current.delete(toast.id);
				clearTimeout(timer);
			}
			toastsRef.current = next.slice(-MAX_TOASTS);
			setToasts(toastsRef.current);
			if (!isError) {
				const timer = setTimeout(() => dismissToast(id), AUTO_DISMISS_MS);
				timersRef.current.set(id, timer);
			}
			return id;
		},
		[dismissToast],
	);

	useEffect(() => {
		const timers = timersRef.current;
		return () => {
			for (const timer of timers.values()) clearTimeout(timer);
			timers.clear();
		};
	}, []);

	const value = useMemo(() => ({ toasts, showToast, dismissToast }), [toasts, showToast, dismissToast]);
	return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>;
}

export function useToast(): ToastContextValue {
	const value = useContext(ToastContext);
	if (value === null) throw new Error('ToastProvider の外で useToast を呼んだ');
	return value;
}

export function ToastViewport() {
	const { toasts, dismissToast } = useToast();
	if (toasts.length === 0) return null;
	return (
		<div className="toast-viewport">
			{toasts.map((toast) => (
				<div key={toast.id} className="toast" data-error={toast.isError} role={toast.isError ? 'alert' : 'status'}>
					<span className="toast-content">{toast.content}</span>
					<button type="button" className="toast-close" aria-label="通知を閉じる" onClick={() => dismissToast(toast.id)}>
						×
					</button>
				</div>
			))}
		</div>
	);
}
