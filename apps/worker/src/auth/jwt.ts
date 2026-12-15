const encoder = new TextEncoder();

export function base64urlEncode(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function base64urlDecode(value: string): Uint8Array<ArrayBuffer> {
	const padded = value.replaceAll('-', '+').replaceAll('_', '/');
	const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='));
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
	return bytes;
}

async function hmacKey(secret: string): Promise<CryptoKey> {
	return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

/** JSON ペイロードに HMAC 署名を付けた `<body>.<signature>` を作る。 */
export async function signPayload(secret: string, payload: Record<string, unknown>): Promise<string> {
	const body = base64urlEncode(encoder.encode(JSON.stringify(payload)));
	const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(body));
	return `${body}.${base64urlEncode(new Uint8Array(signature))}`;
}

/** 署名だけを検証し、中身は呼び出し側がクレーム検証する前提でオブジェクトとして返す。 */
export async function verifyPayload(secret: string, value: string): Promise<Record<string, unknown> | null> {
	const [body, signature] = value.split('.');
	if (!body || !signature) return null;
	try {
		const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), base64urlDecode(signature), encoder.encode(body));
		if (!valid) return null;
		const parsed: unknown = JSON.parse(new TextDecoder().decode(base64urlDecode(body)));
		return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}
