import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import type { MemberView } from '../../api';
import { guildApi } from '../../api';
import { errorMessage, errorText, isAuthStatus, readBody } from '../../api/error';
import { guildQueryKeys, membersQuery } from '../../api/queries';
import { useRequireLogin } from '../../app/auth';
import { useGuild } from '../../app/guild';
import { useNotice } from '../../app/notice';
import { departmentCode, formatJst, gradeText, statusText } from '../../format';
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
				<p className="note">同期するとユーザー名を更新し、サーバーにいない部員を脱退、戻ってきた部員を在籍にします。</p>
				{members !== undefined && filtered.length === 0 && (
					<p>{members.length === 0 ? '部員がまだいません。' : '条件に合う部員がいません。'}</p>
				)}
				<ul id="members">
					{filtered.map((member) => (
						<li key={member.discordId}>
							<div>
								<strong>{member.displayName}</strong>
								<small>{member.username ? `@${member.username}` : 'ユーザー名未取得'}</small>
							</div>
							<div className="member-profile">
								<span>{member.fullName || '本名未登録'}</span>
								<span>{gradeText(member.grade)}</span>
								<span className="department" title={member.department ?? undefined}>
									{departmentCode(member.department)}
								</span>
							</div>
							<small className="member-status">
								{statusText(member.status)} · {memberTimestamp(member)}
							</small>
							<button type="button" aria-label={`${member.displayName} の詳細`} onClick={() => setSelectedId(member.discordId)}>
								詳細
							</button>
						</li>
					))}
				</ul>
			</section>
			<section id="member-detail" hidden={selectedId === null}>
				{selectedId === null ? null : (
					<MemberDetailPanel key={selectedId} discordId={selectedId} members={members ?? []} onClose={closeDetail} />
				)}
			</section>
		</>
	);
}
