import { createRootRoute, Outlet } from '@tanstack/react-router';
import { ToastProvider } from '../app/toast';
import { AppShell } from '../app/shell';

export const Route = createRootRoute({ component: RootComponent, notFoundComponent: NotFoundComponent });

function RootComponent() {
	return (
		<ToastProvider>
			<AppShell>
				<Outlet />
			</AppShell>
		</ToastProvider>
	);
}

function NotFoundComponent() {
	return (
		<section className="entry-card auth-message">
			<h2>ページが見つかりません</h2>
			<p className="note">このページは存在しません。</p>
			<div className="auth-message-actions">
				<a className="button primary" href="/">
					ダッシュボードを開く
				</a>
			</div>
		</section>
	);
}
