import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

let running = false;
let pending = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function rebuild(): void {
	if (running) {
		pending = true;
		return;
	}
	running = true;
	const child = spawn('vite', ['build'], { cwd: root, stdio: 'inherit' });
	const finish = () => {
		running = false;
		if (pending) {
			pending = false;
			rebuild();
		}
	};
	child.on('exit', finish);
	child.on('error', (error) => {
		console.error(error);
		finish();
	});
}

function schedule(): void {
	clearTimeout(timer);
	timer = setTimeout(rebuild, 100);
}

watch(resolve(root, 'src'), { recursive: true }, schedule);
watch(resolve(root, 'vite.config.ts'), schedule);
rebuild();
