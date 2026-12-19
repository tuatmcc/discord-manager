import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import { isAuthError } from '../api/error';
import { membersQuery, rolesQuery } from '../api/queries';
import { useAuthGuard } from './auth';
import { useFailureNotice } from './failure-notice';
import { MembersSection } from '../features/members/members-section';
import type { MemberFilter } from '../features/members/members-filter';

export function DashboardPage() {
	const roles = useQuery(rolesQuery);
	const members = useQuery(membersQuery);

	const authError = [roles.error, members.error].find(isAuthError);
	useAuthGuard(authError);

	useFailureNotice([
		{ label: 'ロール一覧', error: roles.error },
		{ label: '部員一覧', error: members.error },
	]);

	const { member } = useSearch({ from: '/_dashboard/' });
	const navigate = useNavigate({ from: '/' });
	const [memberFilter, setMemberFilter] = useState<MemberFilter>({ status: '', grade: '' });
	const [memberSearch, setMemberSearch] = useState('');
	const selectMember = useCallback(
		(discordId: string | null) => {
			// 開くときは履歴に積み「戻る」で閉じられるようにし、閉じるときは現在の履歴を置き換える。
			void navigate({ search: (prev) => ({ ...prev, member: discordId ?? undefined }), hash: '', replace: discordId === null });
		},
		[navigate],
	);
	const openPending = useCallback(() => {
		void navigate({ to: '/pending' });
	}, [navigate]);

	return (
		<MembersSection
			filter={memberFilter}
			onFilterChange={setMemberFilter}
			search={memberSearch}
			onSearchChange={setMemberSearch}
			selectedId={member ?? null}
			onSelectedIdChange={selectMember}
			onPendingCreated={openPending}
		/>
	);
}
