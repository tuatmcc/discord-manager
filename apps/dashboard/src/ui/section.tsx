import type { ReactNode } from 'react';

export function Section({ title, description, children }: { title: ReactNode; description?: ReactNode; children: ReactNode }) {
	return (
		<section>
			<h2>{title}</h2>
			{description === undefined ? null : <p className="note">{description}</p>}
			{children}
		</section>
	);
}
