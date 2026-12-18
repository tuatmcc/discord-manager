import { createFileRoute } from '@tanstack/react-router';
import { OverviewPage } from '../../app/overview-page';

export const Route = createFileRoute('/_dashboard/overview')({ component: OverviewPage });
