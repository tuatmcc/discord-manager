import { Select as BaseSelect } from '@base-ui/react/select';
import type { ReactNode, Ref } from 'react';

export type SelectOption = {
	value: string;
	label: ReactNode;
};

export function Select({
	id,
	value,
	options,
	onValueChange,
	ariaLabel,
	disabled = false,
	triggerRef,
}: {
	id?: string;
	value: string;
	options: readonly SelectOption[];
	onValueChange: (value: string) => void;
	ariaLabel: string;
	disabled?: boolean;
	triggerRef?: Ref<HTMLButtonElement>;
}) {
	return (
		<BaseSelect.Root
			id={id}
			value={value}
			items={options}
			disabled={disabled}
			onValueChange={(next) => {
				if (next !== null) onValueChange(next);
			}}
		>
			<BaseSelect.Trigger ref={triggerRef} className="select-trigger" aria-label={ariaLabel}>
				<BaseSelect.Value />
				<BaseSelect.Icon className="select-icon">▾</BaseSelect.Icon>
			</BaseSelect.Trigger>
			<BaseSelect.Portal>
				<BaseSelect.Positioner className="select-positioner" sideOffset={4} alignItemWithTrigger={false}>
					<BaseSelect.Popup className="select-popup">
						<BaseSelect.List>
							{options.map((option) => (
								<BaseSelect.Item key={option.value} value={option.value} className="select-item">
									<BaseSelect.ItemText className="select-item-text">{option.label}</BaseSelect.ItemText>
									<BaseSelect.ItemIndicator className="select-item-indicator">✓</BaseSelect.ItemIndicator>
								</BaseSelect.Item>
							))}
						</BaseSelect.List>
					</BaseSelect.Popup>
				</BaseSelect.Positioner>
			</BaseSelect.Portal>
		</BaseSelect.Root>
	);
}
