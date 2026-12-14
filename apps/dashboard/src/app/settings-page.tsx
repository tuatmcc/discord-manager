import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';
import { isAuthError } from '../api/error';
import { channelsQuery, roleQueueQuery, rolesQuery, settingsQuery } from '../api/queries';
import { QueueSection } from '../features/queue/queue-section';
import { SettingsSection } from '../features/settings/settings-section';
import { useAuthGuard } from './auth';
import { useFailureNotice } from './failure-notice';

export function SettingsPage() {
	const navigate = useNavigate();
	const roles = useQuery(rolesQuery);
	const settings = useQuery(settingsQuery);
	const queue = useQuery(roleQueueQuery);
	const channels = useQuery(channelsQuery);
	const authError = [roles.error, settings.error, queue.error, channels.error].find(isAuthError);
	useAuthGuard(authError);
	useFailureNotice([
		{ label: 'ロール一覧', error: roles.error },
		{ label: 'ロール同期キュー', error: queue.error },
		{ label: '設定', error: settings.error },
		{ label: 'チャンネル一覧', error: channels.error },
	]);

	const openPending = useCallback(() => {
		void navigate({ to: '/', search: { tab: 'overview' }, hash: 'pending-section' });
	}, [navigate]);
	const openMember = useCallback(
		(discordId: string) => {
			void navigate({ to: '/', search: { tab: 'members', member: discordId } });
		},
		[navigate],
	);

	return (
		<>
			<SettingsSection onPendingCreated={openPending} onOpenMember={openMember} />
			<QueueSection />
		</>
	);
}
