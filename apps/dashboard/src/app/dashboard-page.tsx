import { Tabs } from '@base-ui/react/tabs';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isAuthError } from '../api/error';
import { membersQuery, pendingQuery, rolesQuery } from '../api/queries';
import { useAuthGuard } from './auth';
import { dashboardTabOf, type DashboardTab } from './dashboard-tab';
import { useFailureNotice } from './failure-notice';
import { MembersSection } from '../features/members/members-section';
import { PendingSection } from '../features/pending/pending-section';
import type { MemberFilter } from '../features/members/members-filter';

export function DashboardPage() {
	const roles = useQuery(rolesQuery);
	const members = useQuery(membersQuery);
	const pending = useQuery(pendingQuery);

	const authError = [roles.error, members.error, pending.error].find(isAuthError);
	useAuthGuard(authError);

	useFailureNotice([
		{ label: 'ロール一覧', error: roles.error },
		{ label: '承認待ち', error: pending.error },
		{ label: '部員一覧', error: members.error },
	]);

	const pendingCount = pending.data?.length ?? 0;
	const { tab, member } = useSearch({ from: '/' });
	const { hash } = useLocation();
	const navigate = useNavigate({ from: '/' });
	const navigateToTab = useCallback(
		(value: DashboardTab) => {
			void navigate({ search: (prev) => ({ ...prev, tab: value, member: undefined }), hash: '' });
		},
		[navigate],
	);
	const [memberFilter, setMemberFilter] = useState<MemberFilter>({ status: '', grade: '' });
	const [memberSearch, setMemberSearch] = useState('');
	const [selectedMemberId, setSelectedMemberId] = useState<string | null>(member ?? null);
	const selectMember = useCallback(
		(discordId: string | null) => {
			setSelectedMemberId(discordId);
			void navigate({ search: (prev) => ({ ...prev, member: discordId ?? undefined }), hash: '', replace: true });
		},
		[navigate],
	);
	const openPending = useCallback(() => {
		navigateToTab('overview');
		requestAnimationFrame(() => document.getElementById('pending-section')?.scrollIntoView({ block: 'start' }));
	}, [navigateToTab]);

	const mountedWithMember = useRef(member !== undefined);
	useEffect(() => {
		setSelectedMemberId(member ?? null);
		if (!mountedWithMember.current || members.data === undefined) return;
		mountedWithMember.current = false;
		requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById('member-detail')?.scrollIntoView({ block: 'start' })));
	}, [member, members.data]);

	useEffect(() => {
		if (hash !== 'pending-section') return;
		requestAnimationFrame(() =>
			requestAnimationFrame(() => document.getElementById('pending-section')?.scrollIntoView({ block: 'start' })),
		);
	}, [hash]);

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
				<Tabs.Indicator className="tabs-indicator" />
			</Tabs.List>

			<Tabs.Panel className="tabs-panel" value="overview">
				<PendingSection />
			</Tabs.Panel>
			<Tabs.Panel className="tabs-panel" value="members">
				<MembersSection
					filter={memberFilter}
					onFilterChange={setMemberFilter}
					search={memberSearch}
					onSearchChange={setMemberSearch}
					selectedId={selectedMemberId}
					onSelectedIdChange={selectMember}
					onPendingCreated={openPending}
				/>
			</Tabs.Panel>
		</Tabs.Root>
	);
}
