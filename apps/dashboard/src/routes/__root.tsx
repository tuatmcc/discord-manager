import { QueryClientProvider } from '@tanstack/react-query';
import { HeadContent, Outlet, Scripts, createRootRoute } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import serverIcon from '../../../../assets/server-icon.svg';
import { createQueryClient } from '../api/query-client';
import { NotFoundView } from '../app/not-found-view';
import { ToastProvider } from '../app/toast';
import '../style.css';

export const Route = createRootRoute({
	head: () => ({
		meta: [{ charSet: 'UTF-8' }, { name: 'viewport', content: 'width=device-width, initial-scale=1.0' }, { title: 'Discord Manager' }],
		links: [{ rel: 'icon', type: 'image/svg+xml', href: serverIcon }],
	}),
	component: RootComponent,
	notFoundComponent: NotFoundView,
});

function RootComponent() {
	const [queryClient] = useState(createQueryClient);
	return (
		<RootDocument>
			<QueryClientProvider client={queryClient}>
				<ToastProvider>
					<Outlet />
				</ToastProvider>
			</QueryClientProvider>
		</RootDocument>
	);
}

function RootDocument({ children }: { children: ReactNode }) {
	return (
		<html lang="ja">
			<head>
				<HeadContent />
			</head>
			<body>
				{children}
				<Scripts />
			</body>
		</html>
	);
}
