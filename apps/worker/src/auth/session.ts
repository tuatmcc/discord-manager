/**
 * ダッシュボードのセッション。
 *
 * Cookie には HMAC 署名つきの JSON をそのまま入れる（サーバ側に保存しない）。
 * 秘密鍵は `SESSION_SECRET`。期限は署名対象に含めるので、延長はできない。
 */

export type SessionPayload = {
	userId: string;
	name: string;
	/** ギルドに参加しているか（OAuth の guilds スコープで確認した結果）。判定できなければ null。 */
	inGuild?: boolean | null;
	/**
	 * 管理権限を持つギルドの ID（ログイン時の guilds スコープで確認した結果）。
	 * ダッシュボードはこの集合に入っているギルドだけを扱える。
	 */
	managedGuildIds?: string[];
	/** 有効期限（epoch ms）。 */
	exp: number;
};

const encoder = new TextEncoder();

function base64urlEncode(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function base64urlDecode(value: string): Uint8Array<ArrayBuffer> {
	const padded = value.replaceAll('-', '+').replaceAll('_', '/');
	const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='));
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
	return bytes;
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

async function hmacKey(secret: string): Promise<CryptoKey> {
	return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signSession(secret: string, payload: SessionPayload): Promise<string> {
	const body = base64urlEncode(encoder.encode(JSON.stringify(payload)));
	const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(body));
	return `${body}.${base64urlEncode(new Uint8Array(signature))}`;
}

export async function verifySession(secret: string, value: string, now: number = Date.now()): Promise<SessionPayload | null> {
	const [body, signature] = value.split('.');
	if (!body || !signature) return null;

	const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), base64urlDecode(signature), encoder.encode(body));
	if (!valid) return null;

	try {
		const payload = JSON.parse(new TextDecoder().decode(base64urlDecode(body))) as SessionPayload;
		if (typeof payload.userId !== 'string' || typeof payload.exp !== 'number') return null;
		if (payload.managedGuildIds !== undefined && !isStringArray(payload.managedGuildIds)) return null;
		if (payload.exp <= now) return null;
		return payload;
	} catch {
		return null;
	}
}

/**
 * CSRF トークン。セッションに紐づく HMAC で、Cookie には置かずレスポンスでだけ渡す。
 *
 * 送信側は `x-csrf-token` ヘッダに載せる。独自ヘッダはクロスサイトのフォームからは付けられず、
 * 付けようとすると preflight で弾かれる（同一オリジン以外は CORS を許可していない）。
 */
export async function csrfToken(secret: string, session: SessionPayload): Promise<string> {
	const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(`csrf:${session.userId}:${session.exp}`));
	return base64urlEncode(new Uint8Array(signature));
}

/** `name=value; Path=/; HttpOnly` 形式の Set-Cookie を作る。 */
export function sessionCookie(name: string, value: string, options: { maxAge?: number; secure?: boolean } = {}): string {
	const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
	if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
	if (options.secure ?? true) parts.push('Secure');
	return parts.join('; ');
}

export function readCookie(header: string | null | undefined, name: string): string | null {
	if (!header) return null;
	for (const part of header.split(';')) {
		const [key, ...rest] = part.trim().split('=');
		if (key === name) return rest.join('=');
	}
	return null;
}
