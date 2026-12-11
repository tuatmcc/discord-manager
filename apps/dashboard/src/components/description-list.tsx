import { Fragment, type ReactNode } from 'react';

export type DescriptionRow = { label: string; value: ReactNode; className?: string };

export function DescriptionList({ id, rows }: { id?: string; rows: DescriptionRow[] }) {
	return (
		<dl id={id}>
			{rows.map((row, index) => (
				<Fragment key={`${row.label}:${index}`}>
					<dt>{row.label}</dt>
					<dd className={row.className}>{row.value}</dd>
				</Fragment>
			))}
		</dl>
	);
}
