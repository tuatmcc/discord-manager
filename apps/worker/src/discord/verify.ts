import { hexToBytes } from '../lib/hex';

export type DiscordSignatureHeaders = {
	signature: string | null;
	timestamp: string | null;
};

/**
 * Discord の interaction リクエストを Ed25519 で検証する。
 *
 * 署名対象は `timestamp + raw body`。呼び出し側は **パース前の生のボディ** を渡すこと。
 * JSON に parse してから stringify し直すと、キー順や空白が変わって署名が合わなくなる。
 */
export async function verifyDiscordSignature(rawBody: string, headers: DiscordSignatureHeaders, publicKeyHex: string): Promise<boolean> {
	if (!headers.signature || !headers.timestamp) return false;

	try {
		const key = await crypto.subtle.importKey('raw', hexToBytes(publicKeyHex), { name: 'Ed25519' }, false, ['verify']);
		return await crypto.subtle.verify(
			'Ed25519',
			key,
			hexToBytes(headers.signature),
			new TextEncoder().encode(`${headers.timestamp}${rawBody}`),
		);
	} catch {
		return false;
	}
}
