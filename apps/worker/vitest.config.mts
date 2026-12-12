import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [
		cloudflareTest({
			config: true,
			remoteBindings: false,
			miniflare: {
				// 本番の secret を要求させず、テストでは固定値で起動する。
				bindings: {
					DISCORD_PUBLIC_KEY: 'test-public-key',
					DISCORD_BOT_TOKEN: 'test-bot-token',
					DISCORD_CLIENT_SECRET: 'test-client-secret',
					SESSION_SECRET: 'test-session-secret',
					DASHBOARD_TOKEN: 'test-dashboard-token',
				},
			},
		}),
	],
	test: {
		include: ['src/**/*.test.ts'],
		deps: {
			optimizer: {
				ssr: {
					enabled: true,
					// CJS の named export を workerd でも解決できるように事前変換する。
					include: ['discord-api-types/v10'],
				},
			},
		},
	},
});
