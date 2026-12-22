import { Popover } from '@base-ui/react/popover';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MemberView } from '../../api';
import { api } from '../../api';
import { errorMessage, errorText, isAuthStatus, readBody } from '../../api/error';
import { queryKeys, membersQuery, syncStatusQuery } from '../../api/queries';
import { useRequireLogin } from '../../app/auth';
import { useToast } from '../../app/toast';
import { departmentCode, formatJst, gradeText, statusText } from '../../format';
import { SearchInput } from '../../ui/search-input';
import { Select } from '../../ui/select';
import { useNow } from '../../use-now';
import { gradeChoices } from './grade-choices';
import { MemberDetailPanel } from './member-detail-panel';
import { activeMemberFilters, clearMemberFilter, type MemberFilter } from './members-filter';
import { retainMemberSelection, toggleMemberSelection, toggleVisibleMemberSelection, visibleMemberSelection } from './members-selection';
import { DEFAULT_MEMBER_SORT, nextMemberSort, sortMembers, type MemberSort, type MemberSortKey } from './members-sort';
import { syncBadges, syncButtonLabel, syncIndicator, syncQueuePending } from './members-sync';

function memberTimestamp(member: MemberView): string {
	if (member.approvedAt !== null) return `承認 ${formatJst(member.approvedAt)}`;
	if (member.joinedAt !== null) return `参加 ${formatJst(member.joinedAt)}`;
	return '-';
}

function downloadCsvFile(csv: string, filename: string) {
	const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = filename;
	document.body.append(link);
	link.click();
	link.remove();
	URL.revokeObjectURL(url);
}

function SortableHeader({
	label,
	sortKey,
	sort,
	onSort,
	className,
}: {
	label: string;
	sortKey: MemberSortKey;
	sort: MemberSort;
	onSort: (key: MemberSortKey) => void;
	className?: string;
}) {
	const active = sort.key === sortKey;
	return (
		<th className={className} aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}>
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
	const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
	const selectAllRef = useRef<HTMLInputElement>(null);
	const { showToast } = useToast();
	const requireLogin = useRequireLogin();
	const membersResult = useQuery(membersQuery);
	const syncStatus = useQuery(syncStatusQuery);
	const members = membersResult.data;
	const now = useNow();
	const gradeOptions = gradeChoices(members ?? []);
	const status = filter.status;
	const gradeValid = filter.grade === '' || gradeOptions.some((choice) => (choice === null ? 'null' : String(choice)) === filter.grade);
	const grade = gradeValid ? filter.grade : '';
	const activeFilter: MemberFilter = { status, grade };
	const setStatus = (value: string) => onFilterChange({ ...activeFilter, status: value });
	const setGrade = (value: string) => onFilterChange({ ...activeFilter, grade: value });

	useEffect(() => {
		if (members === undefined || selectedId === null) return;
		if (!members.some((member) => member.discordId === selectedId)) onSelectedIdChange(null);
	}, [members, selectedId, onSelectedIdChange]);

	useEffect(() => {
		if (members === undefined) return;
		setSelectedIds((current) =>
			retainMemberSelection(
				current,
				members.map((member) => member.discordId),
			),
		);
	}, [members]);

	const [detailId, setDetailId] = useState<string | null>(selectedId);
	const [lastSelectedId, setLastSelectedId] = useState<string | null>(selectedId);
	if (selectedId !== lastSelectedId) {
		setLastSelectedId(selectedId);
		if (selectedId !== null) setDetailId(selectedId);
	}

	const closeDetail = useCallback(() => {
		setDetailId(null);
		if (selectedId !== null) onSelectedIdChange(null);
	}, [selectedId, onSelectedIdChange]);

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

	const exportCsv = useMutation({
		mutationFn: async () => {
			const users = (members ?? []).filter((member) => selectedIds.has(member.discordId)).map((member) => member.discordId);
			const response = await api.members['export-csv'].$post({ json: { users } });
			if (isAuthStatus(response.status)) return requireLogin();
			if (!response.ok) {
				const body = await readBody(response);
				showToast(errorMessage(body, 'CSV をエクスポートできませんでした', response.status), true);
				return;
			}
			const data = await response.json();
			downloadCsvFile(data.csv, data.filename);
			showToast(`${data.count} 人分の CSV をエクスポートしました。`);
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
	const visibleIds = sorted.map((member) => member.discordId);
	const visibleSelection = visibleMemberSelection(selectedIds, visibleIds);
	const applySort = (key: MemberSortKey) => setSort((current) => nextMemberSort(current, key));

	useEffect(() => {
		if (selectAllRef.current !== null) selectAllRef.current.indeterminate = visibleSelection.some && !visibleSelection.all;
	}, [visibleSelection.some, visibleSelection.all]);
	const indicator = syncIndicator(syncStatus.data, now);
	const badges = syncBadges(syncStatus.data);
	const queuePending = syncQueuePending(syncStatus.data);
	const syncDisabled = sync.isPending || queuePending;
	const activeFilters = activeMemberFilters(activeFilter);
	const clearAllFilters = () => onFilterChange({ status: '', grade: '' });

	return (
		<>
			<section aria-label="部員一覧">
				<div className="members-toolbar">
					<div className="members-filters">
						<SearchInput id="member-search" ariaLabel="検索" value={search} placeholder="表示名・本名など" onValueChange={onSearchChange} />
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
														...gradeOptions.map((choice) => ({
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
							{members === undefined ? '' : `${filtered.length} 人`}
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
									onClick={() => onFilterChange(clearMemberFilter(activeFilter, chip.key))}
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
				{selectedIds.size > 0 ? (
					<div className="members-bulk-bar" role="region" aria-label="選択した部員の一括操作">
						<span className="members-bulk-count">{selectedIds.size} 人選択中</span>
						<button type="button" className="members-bulk-clear" onClick={() => setSelectedIds(new Set())}>
							選択を解除
						</button>
						<button
							type="button"
							className="button primary members-bulk-export"
							disabled={exportCsv.isPending}
							aria-busy={exportCsv.isPending || undefined}
							onClick={() => exportCsv.mutate()}
						>
							{exportCsv.isPending ? 'CSV を書き出し中…' : 'CSV エクスポート'}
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
							disabled={syncDisabled}
							aria-busy={syncDisabled || undefined}
							title={queuePending ? 'ロールを反映中のため、終わるまで同期できません' : undefined}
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
							{syncButtonLabel(syncStatus.data, sync.isPending)}
						</button>
					</div>
				</section>
				<div id="members" className="data-table members-table">
					<table>
						<thead>
							<tr>
								<th className="member-select-cell">
									<input
										ref={selectAllRef}
										type="checkbox"
										className="member-select-checkbox"
										aria-label={visibleSelection.all ? '表示中の部員の選択を解除' : '表示中の部員をすべて選択'}
										aria-controls="members"
										checked={visibleSelection.all}
										disabled={sorted.length === 0}
										onChange={() => setSelectedIds((current) => toggleVisibleMemberSelection(current, visibleIds))}
									/>
								</th>
								<SortableHeader label="部員" sortKey="name" sort={sort} onSort={applySort} />
								<th className="members-col-full-name">本名</th>
								<SortableHeader label="学年" sortKey="grade" sort={sort} onSort={applySort} />
								<th>学科</th>
								<SortableHeader label="状態" sortKey="status" sort={sort} onSort={applySort} />
								<SortableHeader className="members-col-date" label="承認・参加" sortKey="date" sort={sort} onSort={applySort} />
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
									<tr
										key={member.discordId}
										data-selected={member.discordId === selectedId || undefined}
										data-checked={selectedIds.has(member.discordId) || undefined}
									>
										<td className="member-select-cell">
											<input
												type="checkbox"
												className="member-select-checkbox"
												aria-label={`${member.displayName} を選択`}
												checked={selectedIds.has(member.discordId)}
												onChange={() => setSelectedIds((current) => toggleMemberSelection(current, member.discordId))}
											/>
										</td>
										<td>
											<button
												type="button"
												className="member-row-button"
												aria-label={`${member.displayName} の詳細を開く`}
												aria-current={member.discordId === selectedId || undefined}
												onClick={() => onSelectedIdChange(member.discordId)}
											>
												<span className="member-name">
													<strong>{member.displayName}</strong>
													<small>{member.username ? `@${member.username}` : 'ユーザー名未取得'}</small>
												</span>
											</button>
										</td>
										<td className="members-col-full-name">
											{member.fullName ? member.fullName : <span className="member-missing">本名未登録</span>}
										</td>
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
										<td className="member-date members-col-date">{memberTimestamp(member)}</td>
									</tr>
								))
							)}
						</tbody>
					</table>
				</div>
			</section>
			{detailId === null ? null : (
				<MemberDetailPanel
					key={detailId}
					discordId={detailId}
					open={selectedId === detailId}
					members={members ?? []}
					onClose={closeDetail}
					onPendingCreated={onPendingCreated}
				/>
			)}
		</>
	);
}
