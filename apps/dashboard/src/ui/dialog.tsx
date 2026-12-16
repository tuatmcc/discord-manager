import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import type { ReactNode } from 'react';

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
	return (
		<BaseDialog.Root open={open} onOpenChange={onOpenChange} onOpenChangeComplete={onOpenChangeComplete}>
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
