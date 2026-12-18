import { createFileRoute } from '@tanstack/react-router';
import { ApplyPage } from '../apply/apply-page';

export const Route = createFileRoute('/apply')({
	head: () => ({ meta: [{ title: 'MCC 入部フォーム' }] }),
	component: ApplyPage,
});
