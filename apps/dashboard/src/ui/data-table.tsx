import type { ReactNode } from 'react';

export type DataTableColumn<Row> = {
	header: ReactNode;
	cell: (row: Row) => ReactNode;
	className?: string;
};

export function DataTable<Row>({
	columns,
	rows,
	rowKey,
	empty,
}: {
	columns: DataTableColumn<Row>[];
	rows: Row[] | undefined;
	rowKey: (row: Row) => string;
	empty?: ReactNode;
}) {
	return (
		<div className="data-table">
			<table>
				<thead>
					<tr>
						{columns.map((column, index) => (
							<th key={index} className={column.className}>
								{column.header}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows !== undefined && rows.length === 0 && empty !== undefined ? (
						<tr>
							<td colSpan={columns.length} className="data-table-empty">
								{empty}
							</td>
						</tr>
					) : (
						rows?.map((row) => (
							<tr key={rowKey(row)}>
								{columns.map((column, index) => (
									<td key={index} className={column.className}>
										{column.cell(row)}
									</td>
								))}
							</tr>
						))
					)}
				</tbody>
			</table>
		</div>
	);
}
