import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		tanstackStart({
			prerender: {
				enabled: true,
				autoSubfolderIndex: false,
				crawlLinks: false,
			},
			pages: [
				{ path: '/', prerender: { enabled: true } },
				{ path: '/overview', prerender: { enabled: true } },
				{ path: '/pending', prerender: { enabled: true } },
				{ path: '/settings', prerender: { enabled: true } },
				{ path: '/apply', prerender: { enabled: true } },
				{ path: '/404', prerender: { enabled: true, outputPath: '/404.html' } },
			],
		}),
		react(),
	],
	server: {
		proxy: {
			'/api': 'http://127.0.0.1:8787',
		},
	},
});
