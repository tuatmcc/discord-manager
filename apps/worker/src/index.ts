import { app } from './app';
import { getStore } from './store/client';

export { Store } from './agent/store';
export { Assistant } from './assistant/assistant';

export default {
	fetch: app.fetch,
	async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext) {
		try {
			await getStore(env).reconcileMembership();
		} catch (error) {
			console.error('scheduled membership reconcile failed', { error: String(error) });
		}
	},
} satisfies ExportedHandler<Env>;
