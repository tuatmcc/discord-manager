import { createFileRoute } from '@tanstack/react-router';
import { NotFoundView } from '../app/not-found-view';

export const Route = createFileRoute('/$')({ component: NotFoundView });
