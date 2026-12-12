import { app } from './app';
import { getGuildStore } from './guild-store/client';

export { GuildAgent } from './agent/guild-agent';
export { GuildAssistant } from './assistant/guild-assistant';

export default {
	fetch: app.fetch,
	async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext) {
		try {
			await getGuildStore(env, env.DISCORD_GUILD_ID).reconcileMembership();
		} catch (error) {
			console.error('scheduled membership reconcile failed', { error: String(error) });
		}
	},
} satisfies ExportedHandler<Env>;
