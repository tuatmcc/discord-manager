import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import type { MemberView } from '../../api';
import { membersQuery } from '../../api/queries';
import { useGuild } from '../../app/guild';
import { EmptyRow } from '../../components/empty-row';
import { formatJst, gradeText, statusText } from '../../format';
import { gradeChoices } from './grade-choices';
import { MemberDetailPanel } from './member-detail-panel';

function memberTimestamp(member: MemberView): string {
	if (member.approvedAt !== null) return `承認 ${formatJst(member.approvedAt)}`;
	if (member.joinedAt !== null) return `参加 ${formatJst(member.joinedAt)}`;
	return '-';
}

export function MembersSection() {
	const { guildId } = useGuild();
	const membersResult = useQuery(membersQuery(guildId));
	const members = membersResult.data;
	const [status, setStatus] = useState('');
	const [grade, setGrade] = useState('');
	const [selectedId, setSelectedId] = useState<string | null>(null);

	useEffect(() => {
		if (members === undefined || selectedId === null) return;
		if (!members.some((member) => member.discordId === selectedId)) setSelectedId(null);
	}, [members, selectedId]);

	useEffect(() => {
		if (grade === '') return;
		const valid = gradeChoices(members ?? []).some((choice) => (choice === null ? 'null' : String(choice)) === grade);
		if (!valid) setGrade('');
	}, [grade, members]);

	const closeDetail = useCallback(() => setSelectedId(null), []);

	const filtered = (members ?? []).filter((member) => {
		if (status !== '' && member.status !== status) return false;
		if (grade === '') return true;
		if (grade === 'null') return member.grade === null;
		return member.grade === Number(grade);
	});

	return (
		<>
			<section>
				<h2>部員</h2>
				<div className="filters">
					<label>
						状態
						<select id="member-status" value={status} onChange={(event) => setStatus(event.target.value)}>
							<option value="">すべて</option>
							<option value="pending">{statusText('pending')}</option>
							<option value="active">{statusText('active')}</option>
							<option value="left">{statusText('left')}</option>
						</select>
					</label>
					<label>
						学年
						<select id="member-grade" value={grade} onChange={(event) => setGrade(event.target.value)}>
							<option value="">すべて</option>
							{gradeChoices(members ?? []).map((choice) => (
								<option key={choice === null ? 'none' : choice} value={choice === null ? 'null' : String(choice)}>
									{gradeText(choice)}
								</option>
							))}
						</select>
					</label>
					<span id="member-count" className="note">
						{members === undefined ? '' : `${filtered.length} / ${members.length} 人`}
					</span>
				</div>
				<table id="members">
					<thead>
						<tr>
							<th>表示名</th>
							<th>学年</th>
							<th>状態</th>
							<th>承認日 / 参加日</th>
							<th>操作</th>
						</tr>
					</thead>
					<tbody>
						{members === undefined ? null : filtered.length === 0 ? (
							<EmptyRow colSpan={5}>{members.length === 0 ? '部員がまだいません。' : '条件に合う部員がいません。'}</EmptyRow>
						) : (
							filtered.map((member) => (
								<tr key={member.discordId}>
									<td>{member.displayName}</td>
									<td>{gradeText(member.grade)}</td>
									<td>{statusText(member.status)}</td>
									<td>{memberTimestamp(member)}</td>
									<td className="actions">
										<button type="button" onClick={() => setSelectedId(member.discordId)}>
											詳細
										</button>
									</td>
								</tr>
							))
						)}
					</tbody>
				</table>
			</section>
			<section id="member-detail" hidden={selectedId === null}>
				{selectedId === null ? null : (
					<MemberDetailPanel key={selectedId} discordId={selectedId} members={members ?? []} onClose={closeDetail} />
				)}
			</section>
		</>
	);
}
