import { Tabs } from '@base-ui/react/tabs';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, errorText, isAuthError } from '../api/error';
import { membersQuery, pendingQuery, roleQueueQuery, rolesQuery, settingsQuery } from '../api/queries';
import { useAuthGuard } from './auth';
import { dashboardTabOf, type DashboardTab } from './dashboard-tab';
import { useNotice } from './notice';
import { MembersSection } from '../features/members/members-section';
import { PendingSection } from '../features/pending/pending-section';
import { QueueSection } from '../features/queue/queue-section';
import { SettingsSection } from '../features/settings/settings-section';
import { SummarySection } from '../features/summary/summary-section';
import type { MemberFilter } from '../features/members/members-filter';

export function DashboardPage() {
	const { notice, showNotice } = useNotice();
	const roles = useQuery(rolesQuery);
	const members = useQuery(membersQuery);
	const settings = useQuery(settingsQuery);
	const pending = useQuery(pendingQuery);
	const queue = useQuery(roleQueueQuery);

	const authError = [roles.error, members.error, settings.error, pending.error, queue.error].find(isAuthError);
	useAuthGuard(authError);

	const failures = [
		{ label: 'ロール一覧', error: roles.error },
		{ label: '承認待ち', error: pending.error },
		{ label: '部員一覧', error: members.error },
		{ label: '設定', error: settings.error },
		{ label: 'ロール同期キュー', error: queue.error },
	].filter((failure) => failure.error !== null && !isAuthError(failure.error));
	const failureText = failures
		.map(({ label, error }) => (error instanceof ApiError ? `${label}: ${error.status}` : `${label}: ${errorText(error)}`))
		.join(' / ');
	const lastFailure = useRef<string | null>(null);

	useEffect(() => {
		if (failureText === '') {
			const previous = lastFailure.current;
			lastFailure.current = null;
			if (previous !== null && notice.isError && notice.content === previous) showNotice('');
			return;
		}
		if (lastFailure.current === failureText) return;
		lastFailure.current = failureText;
		showNotice(failureText, true);
	}, [failureText, notice, showNotice]);

	const pendingCount = pending.data?.length ?? 0;
	const { tab } = useSearch({ from: '/dashboard' });
	const navigate = useNavigate({ from: '/dashboard' });
	const navigateToTab = useCallback(
		(value: DashboardTab) => {
			void navigate({ search: (prev) => ({ ...prev, tab: value }) });
		},
		[navigate],
	);
	const [memberFilter, setMemberFilter] = useState<MemberFilter>({ status: '', grade: '' });
	const [memberSearch, setMemberSearch] = useState('');
	const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
	const openPending = useCallback(() => {
		navigateToTab('overview');
		requestAnimationFrame(() => document.getElementById('pending-section')?.scrollIntoView({ block: 'start' }));
	}, [navigateToTab]);
	const openMembers = useCallback(
		(filter: MemberFilter) => {
			setMemberFilter(filter);
			setSelectedMemberId(null);
			navigateToTab('members');
		},
		[navigateToTab],
	);
	const openMemberDetail = useCallback(
		(discordId: string) => {
			setSelectedMemberId(discordId);
			navigateToTab('members');
			requestAnimationFrame(() =>
				requestAnimationFrame(() => document.getElementById('member-detail')?.scrollIntoView({ block: 'start' })),
			);
		},
		[navigateToTab],
	);

	return (
		<Tabs.Root className="dashboard-tabs" value={tab} onValueChange={(value) => navigateToTab(dashboardTabOf(value))}>
			<Tabs.List className="tabs-list" aria-label="ダッシュボードメニュー">
				<Tabs.Tab className="tabs-tab" value="overview">
					概要
					{pendingCount > 0 ? <span className="tabs-badge">{pendingCount}</span> : null}
				</Tabs.Tab>
				<Tabs.Tab className="tabs-tab" value="members">
					部員
				</Tabs.Tab>
				<Tabs.Tab className="tabs-tab" value="settings">
					設定
				</Tabs.Tab>
				<Tabs.Indicator className="tabs-indicator" />
			</Tabs.List>

			<Tabs.Panel className="tabs-panel" value="overview">
				<SummarySection onOpenMembers={openMembers} onOpenPending={openPending} />
				<PendingSection />
			</Tabs.Panel>
			<Tabs.Panel className="tabs-panel" value="members">
				<MembersSection
					filter={memberFilter}
					onFilterChange={setMemberFilter}
					search={memberSearch}
					onSearchChange={setMemberSearch}
					selectedId={selectedMemberId}
					onSelectedIdChange={setSelectedMemberId}
					onPendingCreated={openPending}
				/>
			</Tabs.Panel>
			<Tabs.Panel className="tabs-panel" value="settings">
				<SettingsSection onPendingCreated={openPending} onOpenMember={openMemberDetail} />
				<QueueSection />
			</Tabs.Panel>
		</Tabs.Root>
	);
}
