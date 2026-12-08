import { describe, expect, it } from 'vitest';
import { bytesToHex } from '../lib/hex';
import { verifyDiscordRequest } from './verify';

const encoder = new TextEncoder();

async function signedRequest(body: string, options: { tamper?: boolean } = {}) {
	const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
	const publicKeyHex = bytesToHex((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
	const timestamp = '1765000000';
	const signature = await crypto.subtle.sign('Ed25519', pair.privateKey, encoder.encode(`${timestamp}${body}`));
	const request = new Request('https://example.com/discord/interactions', {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			'X-Signature-Ed25519': bytesToHex(signature),
			'X-Signature-Timestamp': timestamp,
		},
		body: options.tamper ? `${body} ` : body,
	});
	return { request, publicKeyHex };
}

describe('verifyDiscordRequest', () => {
	it('正しい署名なら通る', async () => {
		const body = JSON.stringify({ type: 1 });
		const { request, publicKeyHex } = await signedRequest(body);
		const result = await verifyDiscordRequest(request, publicKeyHex);
		expect(result.ok).toBe(true);
		expect(result.body).toBe(body);
	});

	it('body が変われば落ちる', async () => {
		const body = JSON.stringify({ type: 1 });
		const { request, publicKeyHex } = await signedRequest(body, { tamper: true });
		const result = await verifyDiscordRequest(request, publicKeyHex);
		expect(result.ok).toBe(false);
	});

	it('ヘッダがなければ落ちる', async () => {
		const request = new Request('https://example.com/discord/interactions', { method: 'POST', body: '{}' });
		const result = await verifyDiscordRequest(request, '00'.repeat(32));
		expect(result.ok).toBe(false);
	});
});
