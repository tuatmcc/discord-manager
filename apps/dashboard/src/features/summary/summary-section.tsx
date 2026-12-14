import { useQuery } from '@tanstack/react-query';
import { membersQuery, pendingQuery } from '../../api/queries';
import { DescriptionList, type DescriptionRow } from '../../components/description-list';
import { gradeText } from '../../format';
import { gradeChoices } from '../members/grade-choices';
import type { MemberFilter } from '../members/members-filter';

export function SummarySection({
	onOpenMembers,
	onOpenPending,
}: {
	onOpenMembers: (filter: MemberFilter) => void;
	onOpenPending: () => void;
}) {
	const members = useQuery(membersQuery).data;
	const pendingCount = useQuery(pendingQuery).data?.length ?? 0;

	const countButton = (label: string, count: number, onClick: () => void) => (
		<button type="button" className="summary-link" aria-label={label} onClick={onClick}>
			{count}
		</button>
	);

	const rows: DescriptionRow[] = [];
	if (members !== undefined) {
		const active = members.filter((member) => member.status === 'active');
		rows.push({
			label: '在籍',
			value: countButton('在籍の部員一覧を開く', active.length, () => onOpenMembers({ status: 'active', grade: '' })),
		});
		rows.push({
			label: '承認待ち（申請）',
			value: countButton('承認待ちを開く', pendingCount, onOpenPending),
		});
		rows.push({
			label: '脱退',
			value: countButton('脱退の部員一覧を開く', members.filter((member) => member.status === 'left').length, () =>
				onOpenMembers({ status: 'left', grade: '' }),
			),
		});
		for (const grade of gradeChoices(members)) {
			const value = grade === null ? 'null' : String(grade);
			rows.push({
				label: gradeText(grade),
				value: countButton(`${gradeText(grade)}の部員一覧を開く`, active.filter((member) => member.grade === grade).length, () =>
					onOpenMembers({ status: 'active', grade: value }),
				),
			});
		}
	}

	return (
		<section>
			<h2>サマリー</h2>
			<p className="note">在籍者の学年別内訳です。人数から部員一覧を開けます。</p>
			<DescriptionList id="summary" rows={rows} />
		</section>
	);
}
