import { app } from './app';
import { discordRestFor } from './discord/rest';
import { runAutoRolloverIfDue } from './scheduled';
import { getStore } from './store/client';

export { Store } from './agent/store';

export default {
	fetch: app.fetch,
	async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext) {
		try {
			await getStore(env).reconcileMembership();
		} catch (error) {
			console.error('scheduled membership reconcile failed', { error: String(error) });
		}
		try {
			await runAutoRolloverIfDue({
				store: getStore(env),
				rest: discordRestFor(env),
				scheduledTime: controller.scheduledTime,
			});
		} catch (error) {
			console.error('scheduled auto rollover failed', { error: String(error) });
		}
	},
} satisfies ExportedHandler<Env>;
