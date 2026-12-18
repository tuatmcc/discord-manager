import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import type { MemberView, SyncStatus } from '../../api';
import { api } from '../../api';
import { errorMessage, errorText, isAuthStatus, readBody } from '../../api/error';
import { queryKeys, membersQuery, syncStatusQuery } from '../../api/queries';
import { useRequireLogin } from '../../app/auth';
import { useToast } from '../../app/toast';
import { departmentCode, formatJst, gradeText, statusText } from '../../format';
import { Select } from '../../ui/select';
import { gradeChoices } from './grade-choices';
import { MemberDetailPanel } from './member-detail-panel';
import type { MemberFilter } from './members-filter';
import { DEFAULT_MEMBER_SORT, nextMemberSort, sortMembers, type MemberSort, type MemberSortKey } from './members-sort';

function syncSummaryText(status: SyncStatus | undefined): string {
	if (status === undefined) return '';
	if (status.lastSyncedAt === null || status.lastSyncSource === null) return 'まだ同期されていません';
	const source = status.lastSyncSource === 'auto' ? '自動' : '手動';
	const parts = [`最終同期: ${formatJst(status.lastSyncedAt)}（${source}）`];
	const { queue } = status;
	if (queue.resyncing > 0) parts.push(`学年ロール再同期待ち ${queue.resyncing} 人`);
	if (queue.queued > 0) parts.push(`ロール変更待ち ${queue.queued} 件`);
	if (queue.resyncFailed > 0) parts.push(`学年ロール再同期失敗 ${queue.resyncFailed} 人`);
	if (queue.failed > 0) parts.push(`ロール変更失敗 ${queue.failed} 件`);
	return parts.join('・');
}

function memberTimestamp(member: MemberView): string {
	if (member.approvedAt !== null) return `承認 ${formatJst(member.approvedAt)}`;
	if (member.joinedAt !== null) return `参加 ${formatJst(member.joinedAt)}`;
	return '-';
}

function SortableHeader({
	label,
	sortKey,
	sort,
	onSort,
}: {
	label: string;
	sortKey: MemberSortKey;
	sort: MemberSort;
	onSort: (key: MemberSortKey) => void;
}) {
	const active = sort.key === sortKey;
	return (
		<th aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}>
			<button type="button" className="member-sort-button" aria-label={`${label}で並べ替え`} onClick={() => onSort(sortKey)}>
				{label}
				<span aria-hidden="true">{active ? (sort.direction === 'asc' ? '↑' : '↓') : '↕'}</span>
			</button>
		</th>
	);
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
	const [sort, setSort] = useState<MemberSort>(DEFAULT_MEMBER_SORT);
	const { showToast } = useToast();
	const requireLogin = useRequireLogin();
	const membersResult = useQuery(membersQuery);
	const syncStatus = useQuery(syncStatusQuery);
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
				showToast(errorMessage(body, 'Discord と同期できませんでした', response.status), true);
				return;
			}
			const left = typeof body.left === 'number' ? body.left : 0;
			const reactivated = typeof body.reactivated === 'number' ? body.reactivated : 0;
			const enqueued = typeof body.enqueued === 'number' ? body.enqueued : 0;
			const parts = [
				left > 0 ? `脱退 ${left} 人` : null,
				reactivated > 0 ? `在籍に戻した人 ${reactivated} 人` : null,
				enqueued > 0 ? `学年ロールの再同期 ${enqueued} 人（順番に反映）` : null,
			].filter((part): part is string => part !== null);
			showToast(parts.length === 0 ? 'Discord の在籍状況に変更はありませんでした。' : `同期しました（${parts.join('、')}）。`);
			await queryClient.invalidateQueries({ queryKey: queryKeys.all() });
		},
		onError: (error) => showToast(errorText(error), true),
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
	const sorted = sortMembers(filtered, sort);
	const applySort = (key: MemberSortKey) => setSort((current) => nextMemberSort(current, key));

	return (
		<>
			<section aria-label="部員一覧">
				<div className="members-toolbar">
					<div className="members-filters">
						<label className="members-search-label">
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
					</div>
					<div className="members-toolbar-actions">
						<span id="member-count" className="members-count">
							{members === undefined ? '' : `${filtered.length} / ${members.length} 人`}
						</span>
						<button type="button" id="member-sync" disabled={sync.isPending} onClick={() => sync.mutate()}>
							{sync.isPending ? '同期中…' : '今すぐ同期'}
						</button>
					</div>
				</div>
				<div className="members-sync-status">
					<p className="note members-sync-summary">{syncSummaryText(syncStatus.data)}</p>
					<details className="members-sync-help">
						<summary>同期について</summary>
						<p className="note">
							毎日 3:00
							ごろに自動でも同期されます。手動で同期するとユーザー名を更新し、サーバーにいない部員を脱退、戻ってきた部員を在籍に戻し、全員の学年ロールも登録情報に合わせて直します（ロールは順番に反映されます）。
						</p>
					</details>
				</div>
				<div id="members" className="data-table members-table">
					<table>
						<thead>
							<tr>
								<SortableHeader label="部員" sortKey="name" sort={sort} onSort={applySort} />
								<th>本名</th>
								<SortableHeader label="学年" sortKey="grade" sort={sort} onSort={applySort} />
								<th>学科</th>
								<SortableHeader label="状態" sortKey="status" sort={sort} onSort={applySort} />
								<SortableHeader label="承認・参加" sortKey="date" sort={sort} onSort={applySort} />
								<th>詳細</th>
							</tr>
						</thead>
						<tbody>
							{members !== undefined && sorted.length === 0 ? (
								<tr>
									<td colSpan={7} className="data-table-empty">
										{members.length === 0 ? '部員がまだいません。' : '条件に合う部員がいません。'}
									</td>
								</tr>
							) : (
								sorted.map((member) => (
									<tr key={member.discordId} data-selected={member.discordId === selectedId || undefined}>
										<td>
											<span className="member-name">
												<strong>{member.displayName}</strong>
												<small>{member.username ? `@${member.username}` : 'ユーザー名未取得'}</small>
											</span>
										</td>
										<td>{member.fullName ? member.fullName : <span className="member-missing">本名未登録</span>}</td>
										<td>
											<span className="member-grade" data-unknown={member.grade === null || undefined}>
												{gradeText(member.grade)}
											</span>
										</td>
										<td>
											{member.department ? (
												<span className="department" title={member.department}>
													{departmentCode(member.department)}
												</span>
											) : (
												<span className="member-missing">学科未登録</span>
											)}
										</td>
										<td>
											<span className="member-status-badge" data-status={member.status}>
												{statusText(member.status)}
											</span>
										</td>
										<td className="member-date">{memberTimestamp(member)}</td>
										<td className="member-detail-cell">
											<button
												type="button"
												className="member-detail-button"
												aria-label={`${member.displayName} の詳細`}
												aria-current={member.discordId === selectedId || undefined}
												onClick={() => onSelectedIdChange(member.discordId)}
											>
												詳細
											</button>
										</td>
									</tr>
								))
							)}
						</tbody>
					</table>
				</div>
			</section>
			{selectedId === null ? null : (
				<MemberDetailPanel
					key={selectedId}
					discordId={selectedId}
					members={members ?? []}
					onClose={closeDetail}
					onPendingCreated={onPendingCreated}
				/>
			)}
		</>
	);
}
