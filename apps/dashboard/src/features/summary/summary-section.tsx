import { useQuery } from '@tanstack/react-query';
import { membersQuery, pendingQuery } from '../../api/queries';
import { useGuild } from '../../app/guild';
import { DescriptionList, type DescriptionRow } from '../../components/description-list';
import { gradeText } from '../../format';
import { gradeChoices } from '../members/grade-choices';

export function SummarySection() {
	const { guildId } = useGuild();
	const members = useQuery(membersQuery(guildId)).data;
	const pendingCount = useQuery(pendingQuery(guildId)).data?.length ?? 0;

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
			<p className="note">在籍者の学年別内訳です。30秒ごとに自動で更新します。</p>
			<DescriptionList id="summary" rows={rows} />
		</section>
	);
}
