import { useQuery } from '@tanstack/react-query';
import { membersQuery, pendingQuery } from '../../api/queries';
import { DescriptionList, type DescriptionRow } from '../../components/description-list';
import { gradeText } from '../../format';
import { gradeChoices } from '../members/grade-choices';

export function SummarySection() {
	const members = useQuery(membersQuery).data;
	const pendingCount = useQuery(pendingQuery).data?.length ?? 0;

	const rows: DescriptionRow[] = [];
	if (members !== undefined) {
		const active = members.filter((member) => member.status === 'active');
		rows.push({ label: '在籍', value: String(active.length) });
		rows.push({ label: '承認待ち（申請）', value: String(pendingCount) });
		rows.push({ label: '脱退', value: String(members.filter((member) => member.status === 'left').length) });
		for (const grade of gradeChoices(members)) {
			rows.push({ label: gradeText(grade), value: String(active.filter((member) => member.grade === grade).length) });
		}
	}

	return (
		<section>
			<h2>サマリー</h2>
			<p className="note">在籍者の学年別内訳です。</p>
			<DescriptionList id="summary" rows={rows} />
		</section>
	);
}
