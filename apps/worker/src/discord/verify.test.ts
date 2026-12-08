import { describe, expect, it } from 'vitest';
import { bytesToHex } from '../lib/hex';
import { verifyDiscordSignature } from './verify';

const encoder = new TextEncoder();

async function keyMaterial() {
	const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
	const publicKeyHex = bytesToHex((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
	const timestamp = '1765000000';
	const sign = async (body: string) =>
		bytesToHex(await crypto.subtle.sign('Ed25519', pair.privateKey, encoder.encode(`${timestamp}${body}`)));
	return { publicKeyHex, timestamp, sign };
}

describe('verifyDiscordSignature', () => {
	it('正しい署名なら通る', async () => {
		const { publicKeyHex, timestamp, sign } = await keyMaterial();
		const body = JSON.stringify({ type: 1 });
		await expect(verifyDiscordSignature(body, { signature: await sign(body), timestamp }, publicKeyHex)).resolves.toBe(true);
	});

	it('生のバイト列で検証する（整形し直すと落ちる）', async () => {
		const { publicKeyHex, timestamp, sign } = await keyMaterial();
		// Discord が送ってくる形を想定した、キー順も空白も素直じゃないボディ
		const rawBody = '{ "type": 1,\n  "id": "1" }';
		await expect(verifyDiscordSignature(rawBody, { signature: await sign(rawBody), timestamp }, publicKeyHex)).resolves.toBe(true);

		// parse して stringify し直したものは別のバイト列なので通らない
		const reserialized = JSON.stringify(JSON.parse(rawBody));
		await expect(verifyDiscordSignature(reserialized, { signature: await sign(rawBody), timestamp }, publicKeyHex)).resolves.toBe(false);
	});

	it('ボディが変われば落ちる', async () => {
		const { publicKeyHex, timestamp, sign } = await keyMaterial();
		const body = JSON.stringify({ type: 1 });
		await expect(verifyDiscordSignature(`${body} `, { signature: await sign(body), timestamp }, publicKeyHex)).resolves.toBe(false);
	});

	it('ヘッダがなければ落ちる', async () => {
		const { publicKeyHex } = await keyMaterial();
		await expect(verifyDiscordSignature('{}', { signature: null, timestamp: null }, publicKeyHex)).resolves.toBe(false);
	});
});
