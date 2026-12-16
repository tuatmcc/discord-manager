import { createFileRoute } from '@tanstack/react-router';
import { OverviewPage } from '../app/overview-page';

export const Route = createFileRoute('/overview')({ component: OverviewPage });
