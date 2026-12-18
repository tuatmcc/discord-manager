import { bindings, defineConfig, defineWorker, exports, triggers } from 'cf/config';
import { DISCORD_API_BASE } from './src/discord/api-base.ts';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

const worker = defineWorker({
	name: 'discord-manager',
	compatibilityDate: '2026-09-25',
	compatibilityFlags: ['nodejs_compat'],
	entrypoint,
	observability: {
		enabled: true,
	},
	assets: {
		runWorkerFirst: true,
		notFoundHandling: 'single-page-application',
	},
	exports: {
		Store: exports.durableObject({
			storage: 'sqlite',
		}),
		// #111 で削除した Assistant の provisioned namespace を retire する tombstone。
		Assistant: exports.durableObject({
			state: 'deleted',
		}),
	},
});

export default defineConfig({
	worker: {
		...worker,
		// 毎日 03:00 JST に Discord の在籍状況を登録情報へ反映する。
		triggers: [triggers.scheduled({ schedule: '0 18 * * *' })],
		env: {
			DISCORD_APPLICATION_ID: bindings.secret(),
			DISCORD_GUILD_ID: bindings.secret(),
			DISCORD_PUBLIC_KEY: bindings.secret(),
			DISCORD_BOT_TOKEN: bindings.secret(),
			// ローカルで偽の Discord API に向けるための差し替え口。本番は既定のまま。
			DISCORD_API_BASE: bindings.text(DISCORD_API_BASE),
			// dashboard の Discord OAuth（identify）。未設定なら /auth/login が 503 を返す。
			DISCORD_CLIENT_SECRET: bindings.secret(),
			// セッション Cookie の HMAC 鍵。未設定なら OAuth ログインは無効。
			SESSION_SECRET: bindings.secret(),
			// スクリプト用の共有トークン（人が使う経路は OAuth セッション）
			DASHBOARD_TOKEN: bindings.secret(),
			STORE: bindings.durableObject({
				worker,
				exportName: 'Store',
			}),
			ASSETS: bindings.assets(),
		},
	},
});
