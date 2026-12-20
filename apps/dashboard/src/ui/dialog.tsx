import { Dialog as BaseDialog, type DialogRoot } from '@base-ui/react/dialog';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

type ViewTransitionHandle = { finished: Promise<void> };
type StartViewTransition = (options: { update: () => void; types: Array<string> }) => ViewTransitionHandle;
type ViewTransitionDocument = { startViewTransition?: StartViewTransition };

const mobileDialogQuery = '(max-width: 30rem)';
const reducedMotionQuery = '(prefers-reduced-motion: reduce)';
const useBrowserLayoutEffect = typeof document === 'undefined' ? useEffect : useLayoutEffect;

function dialogViewTransitionStarter(): StartViewTransition | null {
	if (typeof document === 'undefined' || typeof window === 'undefined') return null;
	const starter = (document as unknown as ViewTransitionDocument).startViewTransition;
	if (typeof starter !== 'function') return null;
	if (!window.matchMedia(mobileDialogQuery).matches) return null;
	if (window.matchMedia(reducedMotionQuery).matches) return null;
	return starter.bind(document);
}

function useDialogPresence(open: boolean, onOpenChangeComplete?: (open: boolean) => void) {
	const [renderedOpen, setRenderedOpen] = useState(false);
	const renderedOpenRef = useRef(false);
	const openRef = useRef(open);
	const completeRef = useRef(onOpenChangeComplete);
	const activeRef = useRef(false);
	const mountedRef = useRef(false);
	const actionsRef = useRef<DialogRoot.Actions | null>(null);
	const reconcileRef = useRef<() => void>(() => {});

	useBrowserLayoutEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	const applyRenderedOpen = (next: boolean, sync: boolean) => {
		renderedOpenRef.current = next;
		if (sync) {
			flushSync(() => setRenderedOpen(next));
		} else {
			setRenderedOpen(next);
		}
	};

	const reconcile = () => {
		if (activeRef.current || !mountedRef.current) return;
		const target = openRef.current;
		if (target === renderedOpenRef.current) return;
		const startViewTransition = dialogViewTransitionStarter();
		if (startViewTransition === null) {
			applyRenderedOpen(target, false);
			return;
		}
		activeRef.current = true;
		let applied = false;
		let transition: ViewTransitionHandle;
		try {
			transition = startViewTransition({
				types: [target ? 'dialog-open' : 'dialog-close'],
				update: () => {
					if (!mountedRef.current) return;
					applyRenderedOpen(target, true);
					if (!target) {
						flushSync(() => {
							actionsRef.current?.unmount();
						});
					}
					applied = true;
				},
			});
		} catch {
			activeRef.current = false;
			applyRenderedOpen(target, false);
			return;
		}
		void transition.finished
			.catch(() => {})
			.then(() => {
				activeRef.current = false;
				if (!mountedRef.current) return;
				if (!applied) {
					const latest = openRef.current;
					if (latest !== renderedOpenRef.current) {
						applyRenderedOpen(latest, true);
						completeRef.current?.(latest);
					}
					return;
				}
				if (renderedOpenRef.current === target && openRef.current === target) {
					completeRef.current?.(target);
					if (!mountedRef.current) return;
				}
				reconcileRef.current();
			});
	};

	useBrowserLayoutEffect(() => {
		openRef.current = open;
		completeRef.current = onOpenChangeComplete;
		reconcileRef.current = reconcile;
	});

	useBrowserLayoutEffect(() => {
		reconcile();
	}, [open]);

	return {
		renderedOpen,
		actionsRef,
		handleOpenChangeComplete: (nextOpen: boolean) => {
			if (activeRef.current) return;
			completeRef.current?.(nextOpen);
		},
	};
}

export function Dialog({
	open,
	onOpenChange,
	onOpenChangeComplete,
	title,
	description,
	children,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onOpenChangeComplete?: (open: boolean) => void;
	title: ReactNode;
	description?: ReactNode;
	children: ReactNode;
}) {
	const { renderedOpen, actionsRef, handleOpenChangeComplete } = useDialogPresence(open, onOpenChangeComplete);

	return (
		<BaseDialog.Root
			open={renderedOpen}
			onOpenChange={onOpenChange}
			onOpenChangeComplete={handleOpenChangeComplete}
			actionsRef={actionsRef}
		>
			<BaseDialog.Portal>
				<BaseDialog.Backdrop className="dialog-backdrop" />
				<BaseDialog.Popup className="dialog-popup">
					<BaseDialog.Title className="dialog-title">{title}</BaseDialog.Title>
					{description === undefined ? null : <BaseDialog.Description className="note">{description}</BaseDialog.Description>}
					<div className="dialog-body">{children}</div>
					<div className="dialog-footer">
						<BaseDialog.Close type="button" className="dialog-close">
							閉じる
						</BaseDialog.Close>
					</div>
				</BaseDialog.Popup>
			</BaseDialog.Portal>
		</BaseDialog.Root>
	);
}
