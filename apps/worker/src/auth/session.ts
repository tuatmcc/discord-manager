import { base64urlEncode, signPayload, verifyPayload } from './jwt';

export const SESSION_COOKIE = 'dm_session';

export type SessionPayload = {
	userId: string;
	name: string;
	username: string;
	/** Discord のアバターハッシュ。未設定なら null。 */
	avatar: string | null;
	/** サーバーに参加しているか（bot で確認した結果）。判定できなければ null。 */
	inGuild: boolean | null;
	canManage: boolean;
	/** 有効期限（epoch ms）。 */
	exp: number;
};

const encoder = new TextEncoder();

async function hmacKey(secret: string): Promise<CryptoKey> {
	return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

export async function signSession(secret: string, payload: SessionPayload): Promise<string> {
	return signPayload(secret, { ...payload });
}

export async function verifySession(secret: string, value: string, now: number = Date.now()): Promise<SessionPayload | null> {
	const payload = (await verifyPayload(secret, value)) as SessionPayload | null;
	if (!payload) return null;
	if (typeof payload.userId !== 'string' || typeof payload.exp !== 'number') return null;
	if (typeof payload.name !== 'string' || typeof payload.username !== 'string') return null;
	if (payload.avatar !== null && typeof payload.avatar !== 'string') return null;
	if (payload.inGuild !== null && typeof payload.inGuild !== 'boolean') return null;
	if (typeof payload.canManage !== 'boolean') return null;
	if (payload.exp <= now) return null;
	return payload;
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
