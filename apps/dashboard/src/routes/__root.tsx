import { createRootRoute, Outlet } from '@tanstack/react-router';
import { NoticeProvider } from '../app/notice';
import { AppShell } from '../app/shell';

export const Route = createRootRoute({ component: RootComponent });

function RootComponent() {
	return (
		<NoticeProvider>
			<AppShell>
				<Outlet />
			</AppShell>
		</NoticeProvider>
	);
}
