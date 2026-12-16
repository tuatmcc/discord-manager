import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true }), react()],
	build: {
		rollupOptions: {
			input: {
				main: resolve(import.meta.dirname, 'index.html'),
				apply: resolve(import.meta.dirname, 'apply.html'),
			},
		},
	},
	server: {
		proxy: {
			'/api': 'http://127.0.0.1:8787',
		},
	},
});
