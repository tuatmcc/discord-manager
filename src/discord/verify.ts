import { hexToBytes } from '../lib/hex';

export type VerifiedRequest = { ok: true; body: string } | { ok: false; body: string };

/**
 * Discord の interaction リクエストを Ed25519 で検証する。
 *
 * 署名対象は `timestamp + raw body`。body は必ず text で一度だけ読む（パース後に再エンコードすると署名が合わない）。
 */
export async function verifyDiscordRequest(request: Request, publicKeyHex: string): Promise<VerifiedRequest> {
	const signature = request.headers.get('X-Signature-Ed25519');
	const timestamp = request.headers.get('X-Signature-Timestamp');
	const body = await request.text();
	if (!signature || !timestamp) return { ok: false, body };

	try {
		const key = await crypto.subtle.importKey('raw', hexToBytes(publicKeyHex), { name: 'Ed25519' }, false, ['verify']);
		const ok = await crypto.subtle.verify('Ed25519', key, hexToBytes(signature), new TextEncoder().encode(`${timestamp}${body}`));
		return { ok, body };
	} catch {
		return { ok: false, body };
	}
}
