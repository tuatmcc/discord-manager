import { bindings, defineConfig, defineWorker, exports, triggers } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

/**
 * ギルドの登録情報を持つ Durable Object を自分自身にバインドするので、いったん worker 定義を作ってから env で参照する。
 * こうすると `bindings.durableObject({ worker })` が GuildAgent の型まで推論される。
 */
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
		GuildAgent: exports.durableObject({
			storage: 'sqlite',
		}),
		GuildAssistant: exports.durableObject({
			storage: 'sqlite',
		}),
	},
});

export default defineConfig({
	worker: {
		...worker,
		// 毎日 03:00 JST に Discord の在籍状況を登録情報へ反映する。
		triggers: [triggers.scheduled({ schedule: '0 18 * * *' })],
		env: {
			DISCORD_APPLICATION_ID: bindings.text('1579856792328999015'),
			DISCORD_GUILD_ID: bindings.text('967510601578446941'),
			DISCORD_PUBLIC_KEY: bindings.secret(),
			DISCORD_BOT_TOKEN: bindings.secret(),
			// ローカルで偽の Discord API に向けるための差し替え口。本番は既定のまま。
			DISCORD_API_BASE: bindings.text('https://discord.com/api/v10'),
			// dashboard の Discord OAuth（identify + guilds）。未設定なら /auth/login が 503 を返す。
			DISCORD_CLIENT_SECRET: bindings.secret(),
			// セッション Cookie の HMAC 鍵。未設定なら OAuth ログインは無効。
			SESSION_SECRET: bindings.secret(),
			// スクリプト用の共有トークン（人が使う経路は OAuth セッション）
			DASHBOARD_TOKEN: bindings.secret(),
			GUILD_AGENT: bindings.durableObject({
				worker,
				exportName: 'GuildAgent',
			}),
			GUILD_ASSISTANT: bindings.durableObject({
				worker,
				exportName: 'GuildAssistant',
			}),
			AI: bindings.ai(),
			// 既定は Free プランでも使えるモデル。Paid 専用のモデルを既定にしない。
			ASSISTANT_MODEL: bindings.text('@cf/zai-org/glm-4.7-flash'),
			ASSETS: bindings.assets(),
		},
	},
});
