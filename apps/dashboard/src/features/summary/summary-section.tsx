import { useQuery } from '@tanstack/react-query';
import { membersQuery, pendingQuery } from '../../api/queries';
import { gradeText } from '../../format';
import { gradeChoices } from '../members/grade-choices';
import type { MemberFilter } from '../members/members-filter';

type SummaryStat = {
	label: string;
	ariaLabel: string;
	count: number;
	onClick: () => void;
};

export function SummarySection({
	onOpenMembers,
	onOpenPending,
}: {
	onOpenMembers: (filter: MemberFilter) => void;
	onOpenPending: () => void;
}) {
	const members = useQuery(membersQuery).data;
	const pendingCount = useQuery(pendingQuery).data?.length ?? 0;

	const stats: SummaryStat[] = [];
	if (members !== undefined) {
		const active = members.filter((member) => member.status === 'active');
		stats.push({
			label: '在籍',
			ariaLabel: '在籍の部員一覧を開く',
			count: active.length,
			onClick: () => onOpenMembers({ status: 'active', grade: '' }),
		});
		stats.push({
			label: '承認待ち（申請）',
			ariaLabel: '承認待ちを開く',
			count: pendingCount,
			onClick: onOpenPending,
		});
		stats.push({
			label: '脱退',
			ariaLabel: '脱退の部員一覧を開く',
			count: members.filter((member) => member.status === 'left').length,
			onClick: () => onOpenMembers({ status: 'left', grade: '' }),
		});
		for (const grade of gradeChoices(members)) {
			const value = grade === null ? 'null' : String(grade);
			stats.push({
				label: gradeText(grade),
				ariaLabel: `${gradeText(grade)}の部員一覧を開く`,
				count: active.filter((member) => member.grade === grade).length,
				onClick: () => onOpenMembers({ status: 'active', grade: value }),
			});
		}
	}

	return (
		<section className="summary-section">
			<div className="summary-head">
				<h2>サマリー</h2>
				<p className="note">在籍者の学年別内訳です。人数から部員一覧を開けます。</p>
			</div>
			{stats.length > 0 ? (
				<ul className="summary-stats">
					{stats.map((stat) => (
						<li key={stat.label}>
							<button type="button" className="summary-stat" aria-label={stat.ariaLabel} onClick={stat.onClick}>
								<span className="summary-stat-label">{stat.label}</span>
								<span className="summary-stat-count">{stat.count}</span>
							</button>
						</li>
					))}
				</ul>
			) : null}
		</section>
	);
}
