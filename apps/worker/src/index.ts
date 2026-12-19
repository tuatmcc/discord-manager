import { app } from './app';
import { discordRestFor } from './discord/rest';
import { logError } from './discord/errors';
import { runAutoRolloverIfDue } from './scheduled';
import { getStore } from './store/client';

export { Store } from './agent/store';

export default {
	fetch: app.fetch,
	async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext) {
		try {
			await getStore(env).syncMembers(undefined, 'auto');
		} catch (error) {
			logError('scheduled member sync failed', error);
		}
		try {
			await runAutoRolloverIfDue({
				store: getStore(env),
				rest: discordRestFor(env),
				scheduledTime: controller.scheduledTime,
			});
		} catch (error) {
			logError('scheduled auto rollover failed', error);
		}
	},
} satisfies ExportedHandler<Env>;
