import type { ReactNode } from 'react';

export function EmptyRow({ colSpan, children, className }: { colSpan: number; children: ReactNode; className?: string }) {
	return (
		<tr>
			<td colSpan={colSpan} className={className}>
				{children}
			</td>
		</tr>
	);
}
