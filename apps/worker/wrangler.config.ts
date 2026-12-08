import { defineWranglerConfig } from 'wrangler/experimental-config';

/**
 * cf の Wrangler バンドラ用のツール設定。アセットのディレクトリだけをここに置く
 * （binding や SPA フォールバックなどの挙動は cloudflare.config.ts の worker.assets）。
 */
export default defineWranglerConfig({
	assetsDirectory: '../dashboard/dist',
});
