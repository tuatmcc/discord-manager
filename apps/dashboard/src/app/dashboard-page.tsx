import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { ApiError, errorText, isAuthError } from '../api/error';
import { membersQuery, pendingQuery, roleQueueQuery, rolesQuery, settingsQuery } from '../api/queries';
import { useAuthGuard } from './auth';
import { useGuild } from './guild';
import { useNotice } from './notice';
import { AssistantSection } from '../features/assistant/assistant-section';
import { MembersSection } from '../features/members/members-section';
import { PendingSection } from '../features/pending/pending-section';
import { QueueSection } from '../features/queue/queue-section';
import { SettingsSection } from '../features/settings/settings-section';
import { SummarySection } from '../features/summary/summary-section';
import { YearSection } from '../features/year/year-section';

export function DashboardPage() {
	const { guildId } = useGuild();
	const { notice, showNotice } = useNotice();
	const roles = useQuery(rolesQuery(guildId));
	const members = useQuery(membersQuery(guildId));
	const settings = useQuery(settingsQuery(guildId));
	const pending = useQuery(pendingQuery(guildId));
	const queue = useQuery(roleQueueQuery(guildId));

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

	return (
		<>
			<SummarySection />
			<PendingSection />
			<SettingsSection />
			<QueueSection />
			<YearSection />
			<AssistantSection />
			<MembersSection />
		</>
	);
}
