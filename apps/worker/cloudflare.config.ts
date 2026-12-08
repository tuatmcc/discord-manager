import { bindings, defineConfig, defineWorker, exports } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

/**
 * 台帳の Durable Object を自分自身に bind するので、いったん worker 定義を作ってから env で参照する。
 * こうすると `bindings.durableObject({ worker })` が GuildAgent の型まで推論してくれる。
 */
const worker = defineWorker({
	name: 'discord-manager',
	compatibilityDate: '2026-09-25',
	entrypoint,
	observability: {
		enabled: true,
	},
	// dashboard のビルド成果物を同じ Worker から配る（ディレクトリは wrangler.config.ts）。
	// runWorkerFirst: true にして、Hono が全リクエストを受けてから ASSETS に流す。
	assets: {
		runWorkerFirst: true,
		notFoundHandling: 'single-page-application',
	},
	exports: {
		GuildAgent: exports.durableObject({
			storage: 'sqlite',
		}),
	},
});

export default defineConfig({
	worker: {
		...worker,
		env: {
			DISCORD_APPLICATION_ID: bindings.text('1579856792328999015'),
			DISCORD_GUILD_ID: bindings.text('967510601578446941'),
			DISCORD_PUBLIC_KEY: bindings.secret(),
			DISCORD_BOT_TOKEN: bindings.secret(),
			// dashboard の /api を守る仮のトークン（Discord OAuth のセッションに置き換える）
			DASHBOARD_TOKEN: bindings.secret(),
			GUILD_AGENT: bindings.durableObject({
				worker,
				exportName: 'GuildAgent',
			}),
			ASSETS: bindings.assets(),
		},
	},
});
