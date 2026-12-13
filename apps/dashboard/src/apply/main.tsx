import { createRoot } from 'react-dom/client';
import { NoticeProvider } from '../app/notice';
import { ApplyPage } from './apply-page';

const rootElement = document.getElementById('root');
if (rootElement === null) throw new Error('#root がありません');

createRoot(rootElement).render(
	<NoticeProvider>
		<ApplyPage />
	</NoticeProvider>,
);
