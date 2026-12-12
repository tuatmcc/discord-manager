import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import type { MemberView } from '../../api';
import { guildApi } from '../../api';
import { errorMessage, errorText, isAuthStatus, readBody } from '../../api/error';
import { guildQueryKeys, membersQuery } from '../../api/queries';
import { useRequireLogin } from '../../app/auth';
import { useGuild } from '../../app/guild';
import { useNotice } from '../../app/notice';
import { EmptyRow } from '../../components/empty-row';
import { formatJst, gradeText, statusText } from '../../format';
import { Select } from '../../ui/select';
import { gradeChoices } from './grade-choices';
import { MemberDetailPanel } from './member-detail-panel';

function memberTimestamp(member: MemberView): string {
	if (member.approvedAt !== null) return `承認 ${formatJst(member.approvedAt)}`;
	if (member.joinedAt !== null) return `参加 ${formatJst(member.joinedAt)}`;
	return '-';
}

export function MembersSection() {
	const { guildId } = useGuild();
	const queryClient = useQueryClient();
	const { showNotice } = useNotice();
	const requireLogin = useRequireLogin();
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

	const sync = useMutation({
		mutationFn: async () => {
			const response = await guildApi(guildId).members.sync.$post();
			if (isAuthStatus(response.status)) return requireLogin();
			const body = await readBody(response);
			if (!response.ok) {
				showNotice(errorMessage(body, 'Discord と同期できませんでした', response.status), true);
				return;
			}
			const left = typeof body.left === 'number' ? body.left : 0;
			const reactivated = typeof body.reactivated === 'number' ? body.reactivated : 0;
			showNotice(
				left === 0 && reactivated === 0
					? 'Discord の在籍状況に変更はありませんでした。'
					: `脱退 ${left} 人、在籍に戻した人 ${reactivated} 人を反映しました。`,
			);
			await queryClient.invalidateQueries({ queryKey: guildQueryKeys.all(guildId) });
		},
		onError: (error) => showNotice(errorText(error), true),
	});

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
						<Select
							id="member-status"
							ariaLabel="状態"
							value={status}
							onValueChange={setStatus}
							options={[
								{ value: '', label: 'すべて' },
								{ value: 'pending', label: statusText('pending') },
								{ value: 'active', label: statusText('active') },
								{ value: 'left', label: statusText('left') },
							]}
						/>
					</label>
					<label>
						学年
						<Select
							id="member-grade"
							ariaLabel="学年"
							value={grade}
							onValueChange={setGrade}
							options={[
								{ value: '', label: 'すべて' },
								...gradeChoices(members ?? []).map((choice) => ({
									value: choice === null ? 'null' : String(choice),
									label: gradeText(choice),
								})),
							]}
						/>
					</label>
					<span id="member-count" className="note">
						{members === undefined ? '' : `${filtered.length} / ${members.length} 人`}
					</span>
					<button type="button" id="member-sync" disabled={sync.isPending} onClick={() => sync.mutate()}>
						{sync.isPending ? '同期中…' : 'Discord と同期'}
					</button>
				</div>
				<p className="note">Discord サーバーにいない部員は脱退、戻ってきた部員は在籍として扱います。</p>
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
