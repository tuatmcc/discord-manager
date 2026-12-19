export function SearchInput({
	id,
	value,
	onValueChange,
	ariaLabel,
	placeholder,
}: {
	id?: string;
	value: string;
	onValueChange: (value: string) => void;
	ariaLabel: string;
	placeholder?: string;
}) {
	return (
		<div className="search-input">
			<svg
				className="search-input-icon"
				width="16"
				height="16"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
				aria-hidden="true"
			>
				<circle cx="11" cy="11" r="8" />
				<path d="m21 21-4.3-4.3" />
			</svg>
			<input
				id={id}
				type="search"
				value={value}
				placeholder={placeholder}
				aria-label={ariaLabel}
				onChange={(event) => onValueChange(event.target.value)}
			/>
		</div>
	);
}
