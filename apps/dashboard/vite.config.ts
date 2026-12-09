import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
	// dashboard（index.html）と入部フォーム（apply.html）の2ページを出す。
	build: {
		rollupOptions: {
			input: {
				main: resolve(import.meta.dirname, 'index.html'),
				apply: resolve(import.meta.dirname, 'apply.html'),
			},
		},
	},
	// 開発中は worker（cf dev）へ /api を流す。本番は同じ Worker に assets として載せる想定。
	server: {
		proxy: {
			'/api': 'http://127.0.0.1:8787',
		},
	},
});
