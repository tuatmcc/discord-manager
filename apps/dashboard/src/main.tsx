import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createRoot } from 'react-dom/client';
import { router } from './router';

const ERROR_RETRY_INTERVAL_MS = 30_000;

const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			retry: false,
			refetchOnWindowFocus: true,
			/** 成功している間は取得しない。失敗している間だけ再試行する。 */
			refetchInterval: (query) => (query.state.status === 'error' ? ERROR_RETRY_INTERVAL_MS : false),
		},
	},
});

const rootElement = document.getElementById('root');
if (rootElement === null) throw new Error('#root がありません');

createRoot(rootElement).render(
	<QueryClientProvider client={queryClient}>
		<RouterProvider router={router} />
	</QueryClientProvider>,
);
