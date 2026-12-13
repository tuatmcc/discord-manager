import { createFileRoute } from '@tanstack/react-router';
import { DashboardRoute } from '../app/dashboard-route';

export const Route = createFileRoute('/dashboard')({ component: DashboardRoute });
