import { Popover } from '@base-ui/react/popover';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import type { MemberView, SyncStatus } from '../../api';
import { api } from '../../api';
import { errorMessage, errorText, isAuthStatus, readBody } from '../../api/error';
import { queryKeys, membersQuery, syncStatusQuery } from '../../api/queries';
import { useRequireLogin } from '../../app/auth';
import { useToast } from '../../app/toast';
import { compactTimeAgo, departmentCode, formatJst, gradeText, statusText } from '../../format';
import { Select } from '../../ui/select';
import { gradeChoices } from './grade-choices';
import { MemberDetailPanel } from './member-detail-panel';
import { activeMemberFilters, clearMemberFilter, type MemberFilter } from './members-filter';
import { DEFAULT_MEMBER_SORT, nextMemberSort, sortMembers, type MemberSort, type MemberSortKey } from './members-sort';

type SyncIndicatorState = 'unknown' | 'synced' | 'pending' | 'failed';

type SyncIndicator = { state: SyncIndicatorState; label: string; title?: string };
type SyncBadge = { label: string; tone: 'pending' | 'failed' };

function syncIndicator(status: SyncStatus | undefined): SyncIndicator | null {
	if (status === undefined) return null;
	if (status.lastSyncedAt === null || status.lastSyncSource === null) {
		return { state: 'unknown', label: 'まだ同期されていません' };
	}
	const { queue } = status;
	const state: SyncIndicatorState =
		queue.resyncFailed > 0 || queue.failed > 0 ? 'failed' : queue.resyncing > 0 || queue.queued > 0 ? 'pending' : 'synced';
	const source = status.lastSyncSource === 'auto' ? '自動' : '手動';
	return {
		state,
		label: `最終同期: ${compactTimeAgo(Date.now() - status.lastSyncedAt)}（${source}）`,
		title: `${formatJst(status.lastSyncedAt)} に同期`,
	};
}

function syncBadges(status: SyncStatus | undefined): SyncBadge[] {
	if (status === undefined) return [];
	const { queue } = status;
	const badges: SyncBadge[] = [];
	if (queue.resyncing > 0) badges.push({ label: `学年ロール再同期待ち ${queue.resyncing} 人`, tone: 'pending' });
	if (queue.queued > 0) badges.push({ label: `ロール変更待ち ${queue.queued} 件`, tone: 'pending' });
	if (queue.resyncFailed > 0) badges.push({ label: `学年ロール再同期失敗 ${queue.resyncFailed} 人`, tone: 'failed' });
	if (queue.failed > 0) badges.push({ label: `ロール変更失敗 ${queue.failed} 件`, tone: 'failed' });
	return badges;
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
	const indicator = syncIndicator(syncStatus.data);
	const badges = syncBadges(syncStatus.data);
	const activeFilters = activeMemberFilters(filter);
	const clearAllFilters = () => onFilterChange({ status: '', grade: '' });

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
						<Popover.Root>
							<Popover.Trigger
								className="members-filter-trigger"
								data-active={activeFilters.length > 0 ? '' : undefined}
								aria-label={activeFilters.length > 0 ? `絞り込み（${activeFilters.length} 件適用中）` : '絞り込み'}
							>
								絞り込み
								{activeFilters.length > 0 ? (
									<span className="members-filter-count" aria-hidden="true">
										{activeFilters.length}
									</span>
								) : null}
							</Popover.Trigger>
							<Popover.Portal>
								<Popover.Positioner align="start" sideOffset={6} className="members-filter-positioner">
									<Popover.Popup className="members-filter-popup" aria-label="絞り込み条件">
										<div className="members-filter-fields">
											<label className="members-filter-field">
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
											<label className="members-filter-field">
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
										{activeFilters.length > 0 ? (
											<div className="members-filter-popup-footer">
												<button type="button" className="members-filter-clear" onClick={clearAllFilters}>
													すべて解除
												</button>
											</div>
										) : null}
									</Popover.Popup>
								</Popover.Positioner>
							</Popover.Portal>
						</Popover.Root>
					</div>
					<div className="members-toolbar-actions">
						<span id="member-count" className="members-count">
							{members === undefined ? '' : `${filtered.length} / ${members.length} 人`}
						</span>
					</div>
				</div>
				{activeFilters.length > 0 ? (
					<div className="members-filter-chips" aria-label="適用中の絞り込み">
						{activeFilters.map((chip) => (
							<span key={chip.key} className="members-filter-chip">
								{chip.label}: {chip.value}
								<button
									type="button"
									aria-label={`${chip.label}「${chip.value}」の絞り込みを解除`}
									onClick={() => onFilterChange(clearMemberFilter(filter, chip.key))}
								>
									<span aria-hidden="true">×</span>
								</button>
							</span>
						))}
						<button type="button" className="members-filter-chips-clear" onClick={clearAllFilters}>
							すべて解除
						</button>
					</div>
				) : null}
				<section className="members-sync-bar" data-state={indicator?.state ?? 'unknown'} aria-label="Discord との同期状態">
					<div className="members-sync-main">
						<span className="members-sync-dot" aria-hidden="true" />
						<div className="members-sync-text">
							<p className="members-sync-label" title={indicator?.title}>
								{indicator?.label ?? '同期状態を確認中…'}
							</p>
							{badges.length > 0 ? (
								<span className="members-sync-badges">
									{badges.map((badge) => (
										<span key={badge.label} className="members-sync-badge" data-tone={badge.tone}>
											{badge.label}
										</span>
									))}
								</span>
							) : null}
						</div>
						<button
							type="button"
							id="member-sync"
							className="members-sync-button"
							disabled={sync.isPending}
							aria-busy={sync.isPending || undefined}
							onClick={() => sync.mutate()}
						>
							<svg
								width="16"
								height="16"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								strokeWidth="2"
								strokeLinecap="round"
								strokeLinejoin="round"
								aria-hidden="true"
							>
								<path d="M21 12a9 9 0 1 1-2.64-6.36" />
								<path d="M21 3v6h-6" />
							</svg>
							{sync.isPending ? '同期中…' : '今すぐ同期'}
						</button>
					</div>
				</section>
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
