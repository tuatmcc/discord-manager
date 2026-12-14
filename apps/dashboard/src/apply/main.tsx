import { createRoot } from 'react-dom/client';
import { ToastProvider } from '../app/toast';
import { ApplyPage } from './apply-page';

const rootElement = document.getElementById('root');
if (rootElement === null) throw new Error('#root がありません');

createRoot(rootElement).render(
	<ToastProvider>
		<ApplyPage />
	</ToastProvider>,
);
