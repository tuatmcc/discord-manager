import { useQuery } from '@tanstack/react-query';
import { isAuthError } from '../api/error';
import { pendingQuery } from '../api/queries';
import { PendingSection } from '../features/pending/pending-section';
import { useAuthGuard } from './auth';
import { useFailureNotice } from './failure-notice';

export function PendingPage() {
	const pending = useQuery(pendingQuery);
	useAuthGuard(isAuthError(pending.error) ? pending.error : undefined);
	useFailureNotice([{ label: '承認待ち', error: pending.error }]);

	return <PendingSection />;
}
