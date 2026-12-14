import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';
import type { MemberView } from '../../api';
import { api } from '../../api';
import { errorMessage, errorText, isAuthStatus, readBody } from '../../api/error';
import { queryKeys, membersQuery } from '../../api/queries';
import { useRequireLogin } from '../../app/auth';
import { useNotice } from '../../app/notice';
import { departmentCode, formatJst, gradeText, statusText } from '../../format';
import { Select } from '../../ui/select';
import { gradeChoices } from './grade-choices';
import { MemberDetailPanel } from './member-detail-panel';
import type { MemberFilter } from './members-filter';

function memberTimestamp(member: MemberView): string {
	if (member.approvedAt !== null) return `承認 ${formatJst(member.approvedAt)}`;
	if (member.joinedAt !== null) return `参加 ${formatJst(member.joinedAt)}`;
	return '-';
}

export function MembersSection({
	filter,
	onFilterChange,
	search,
	onSearchChange,
	selectedId,
	onSelectedIdChange,
	onPendingCreated,
}: {
	filter: MemberFilter;
	onFilterChange: (filter: MemberFilter) => void;
	search: string;
	onSearchChange: (value: string) => void;
	selectedId: string | null;
	onSelectedIdChange: (discordId: string | null) => void;
	onPendingCreated: () => void;
}) {
	const queryClient = useQueryClient();
	const { showNotice } = useNotice();
	const requireLogin = useRequireLogin();
	const membersResult = useQuery(membersQuery);
	const members = membersResult.data;
	const status = filter.status;
	const grade = filter.grade;
	const setStatus = (value: string) => onFilterChange({ ...filter, status: value });
	const setGrade = (value: string) => onFilterChange({ ...filter, grade: value });

	useEffect(() => {
		if (members === undefined || selectedId === null) return;
		if (!members.some((member) => member.discordId === selectedId)) onSelectedIdChange(null);
	}, [members, selectedId, onSelectedIdChange]);

	useEffect(() => {
		if (grade === '') return;
		const valid = gradeChoices(members ?? []).some((choice) => (choice === null ? 'null' : String(choice)) === grade);
		if (!valid) onFilterChange({ ...filter, grade: '' });
	}, [grade, members, filter, onFilterChange]);

	const closeDetail = useCallback(() => onSelectedIdChange(null), [onSelectedIdChange]);

	const sync = useMutation({
		mutationFn: async () => {
			const response = await api.members.sync.$post();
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
			await queryClient.invalidateQueries({ queryKey: queryKeys.all() });
		},
		onError: (error) => showNotice(errorText(error), true),
	});

	const query = search.trim().toLowerCase();
	const filtered = (members ?? []).filter((member) => {
		if (status !== '' && member.status !== status) return false;
		if (grade !== '') {
			if (grade === 'null' ? member.grade !== null : member.grade !== Number(grade)) return false;
		}
		if (query === '') return true;
		return [member.displayName, member.username ?? '', member.fullName ?? '', member.department ?? ''].some((value) =>
			value.toLowerCase().includes(query),
		);
	});

	return (
		<>
			<section>
				<h2>部員</h2>
				<div className="filters">
					<label>
						検索
						<input
							id="member-search"
							type="search"
							value={search}
							placeholder="表示名・本名など"
							onChange={(event) => onSearchChange(event.target.value)}
						/>
					</label>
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
							<button type="button" aria-label={`${member.displayName} の詳細`} onClick={() => onSelectedIdChange(member.discordId)}>
								詳細
							</button>
						</li>
					))}
				</ul>
			</section>
			<section id="member-detail" hidden={selectedId === null}>
				{selectedId === null ? null : (
					<MemberDetailPanel
						key={selectedId}
						discordId={selectedId}
						members={members ?? []}
						onClose={closeDetail}
						onPendingCreated={onPendingCreated}
					/>
				)}
			</section>
		</>
	);
}
