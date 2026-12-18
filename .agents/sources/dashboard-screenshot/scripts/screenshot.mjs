#!/usr/bin/env node
import { createHmac } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

function findRepoRoot(start) {
	let dir = start;
	for (;;) {
		if (existsSync(resolve(dir, 'apps/worker')) && existsSync(resolve(dir, 'pnpm-workspace.yaml'))) return dir;
		const parent = dirname(dir);
		if (parent === dir) return resolve(start, '../../../..');
		dir = parent;
	}
}

function parseDevVars(path) {
	const values = {};
	if (!existsSync(path)) return values;
	for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith('#')) continue;
		const separator = trimmed.indexOf('=');
		if (separator <= 0) continue;
		const key = trimmed.slice(0, separator).trim();
		let value = trimmed.slice(separator + 1).trim();
		if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
			value = value.slice(1, -1);
		}
		values[key] = value;
	}
	return values;
}

function base64url(input) {
	return Buffer.from(input).toString('base64url');
}

function sessionValue(secret) {
	const payload = {
		userId: '111111111111111111',
		name: '開発用管理者',
		inGuild: true,
		canManage: true,
		exp: Date.now() + 12 * 60 * 60 * 1000,
	};
	const body = base64url(JSON.stringify(payload));
	const signature = createHmac('sha256', secret).update(body).digest();
	return `${body}.${base64url(signature)}`;
}

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = findRepoRoot(scriptsDir);

const { values } = parseArgs({
	options: {
		url: { type: 'string', default: 'http://127.0.0.1:8787/' },
		out: { type: 'string', default: 'screenshot.png' },
		width: { type: 'string' },
		height: { type: 'string' },
		mobile: { type: 'boolean', default: false },
		'full-page': { type: 'boolean', default: false },
		'no-login': { type: 'boolean', default: false },
		selector: { type: 'string' },
		delay: { type: 'string', default: '800' },
		'dev-vars': { type: 'string', default: resolve(repoRoot, 'apps/worker/.dev.vars') },
		'session-secret': { type: 'string' },
	},
});

let secret;
if (!values['no-login']) {
	secret = values['session-secret'] ?? parseDevVars(resolve(values['dev-vars'])).SESSION_SECRET;
	if (!secret) {
		console.error('.dev.vars に SESSION_SECRET を設定してください。スキル SKILL.md の前提を参照してください。');
		process.exit(1);
	}
}

const target = new URL(values.url ?? 'http://127.0.0.1:8787/');
const out = resolve(values.out ?? 'screenshot.png');
const mobile = values.mobile === true;
const width = Number(values.width ?? (mobile ? 390 : 1280));
const height = Number(values.height ?? (mobile ? 844 : 800));
const delay = Number(values.delay ?? 800);

const browser = await chromium.launch({
	...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}),
	args: ['--no-sandbox'],
});

try {
	const context = await browser.newContext({
		viewport: { width, height },
		...(mobile
			? {
					isMobile: true,
					hasTouch: true,
					deviceScaleFactor: 2,
					userAgent:
						'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
				}
			: {}),
	});
	if (!values['no-login']) {
		await context.addCookies([{ name: 'dm_session', value: sessionValue(secret), url: target.origin }]);
	}
	const page = await context.newPage();
	await page.goto(target.href, { waitUntil: 'domcontentloaded' });
	await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
	if (values.selector) await page.locator(values.selector).first().waitFor({ state: 'visible' });
	if (delay > 0) await page.waitForTimeout(delay);
	mkdirSync(dirname(out), { recursive: true });
	await page.screenshot({ path: out, fullPage: values['full-page'] === true });
	console.log(out);
	console.log(`viewport: ${width}x${height}${mobile ? ' (mobile)' : ''}`);
	console.log(`url: ${page.url()}`);
	console.log(`title: ${await page.title()}`);
	await context.close();
} finally {
	await browser.close();
}
