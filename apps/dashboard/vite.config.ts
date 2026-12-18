import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import { defineConfig, type Plugin } from 'vite';

function inlineShellStyle(): Plugin {
	const css = readFileSync(resolve(import.meta.dirname, 'src/shell.css'), 'utf8');
	return {
		name: 'inline-shell-style',
		transformIndexHtml: (html) => html.replace('<!-- shell-style -->', `<style>${css}</style>`),
	};
}

export default defineConfig({
	plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true }), inlineShellStyle(), react()],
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
