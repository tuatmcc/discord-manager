import { defineConfig } from 'vite';

export default defineConfig({
	// 開発中は worker（cf dev）へ /api を流す。本番は同じ Worker に assets として載せる想定。
	server: {
		proxy: {
			'/api': 'http://127.0.0.1:8787',
		},
	},
});
