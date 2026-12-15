import { base64urlEncode, signPayload, verifyPayload } from './jwt';

export const OAUTH_SCOPE = 'mcp';
export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CODE_TTL_MS = 10 * 60 * 1000;

type TokenBase = {
	sub: string;
	name: string;
	canManage: boolean;
	iss: string;
	aud: string;
	iat: number;
	exp: number;
};

export type AccessTokenPayload = TokenBase & { typ: 'access'; scope: string };
export type RefreshTokenPayload = TokenBase & { typ: 'refresh'; clientId: string; scope: string };
export type AuthorizationCodePayload = TokenBase & {
	typ: 'code';
	clientId: string;
	redirectUri: string;
	codeChallenge: string;
};

function baseClaims(origin: string, user: { sub: string; name: string; canManage: boolean }, ttlMs: number, now: number): TokenBase {
	return { sub: user.sub, name: user.name, canManage: user.canManage, iss: origin, aud: origin, iat: now, exp: now + ttlMs };
}

export async function issueAuthorizationCode(
	secret: string,
	params: {
		origin: string;
		user: { sub: string; name: string; canManage: boolean };
		clientId: string;
		redirectUri: string;
		codeChallenge: string;
	},
	now: number = Date.now(),
): Promise<string> {
	const payload: AuthorizationCodePayload = {
		...baseClaims(params.origin, params.user, CODE_TTL_MS, now),
		typ: 'code',
		clientId: params.clientId,
		redirectUri: params.redirectUri,
		codeChallenge: params.codeChallenge,
	};
	return signPayload(secret, { ...payload });
}

export type IssuedTokenPair = {
	accessToken: string;
	refreshToken: string;
	expiresInSeconds: number;
	scope: string;
};

export async function issueTokenPair(
	secret: string,
	params: { origin: string; user: { sub: string; name: string; canManage: boolean }; clientId: string },
	now: number = Date.now(),
): Promise<IssuedTokenPair> {
	const access: AccessTokenPayload = {
		...baseClaims(params.origin, params.user, ACCESS_TOKEN_TTL_MS, now),
		typ: 'access',
		scope: OAUTH_SCOPE,
	};
	const refresh: RefreshTokenPayload = {
		...baseClaims(params.origin, params.user, REFRESH_TOKEN_TTL_MS, now),
		typ: 'refresh',
		clientId: params.clientId,
		scope: OAUTH_SCOPE,
	};
	return {
		accessToken: await signPayload(secret, { ...access }),
		refreshToken: await signPayload(secret, { ...refresh }),
		expiresInSeconds: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
		scope: OAUTH_SCOPE,
	};
}

async function verifyTyped<T extends TokenBase & { typ: string }>(
	secret: string,
	token: string,
	origin: string,
	typ: T['typ'],
	now: number,
): Promise<T | null> {
	const payload = (await verifyPayload(secret, token)) as T | null;
	if (!payload || payload.typ !== typ) return null;
	if (payload.iss !== origin || payload.aud !== origin) return null;
	if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
	if (typeof payload.sub !== 'string' || typeof payload.canManage !== 'boolean') return null;
	return payload;
}

export function verifyAccessToken(
	secret: string,
	token: string,
	origin: string,
	now: number = Date.now(),
): Promise<AccessTokenPayload | null> {
	return verifyTyped<AccessTokenPayload>(secret, token, origin, 'access', now);
}

export function verifyRefreshToken(
	secret: string,
	token: string,
	origin: string,
	now: number = Date.now(),
): Promise<RefreshTokenPayload | null> {
	return verifyTyped<RefreshTokenPayload>(secret, token, origin, 'refresh', now);
}

export function verifyAuthorizationCode(
	secret: string,
	code: string,
	origin: string,
	now: number = Date.now(),
): Promise<AuthorizationCodePayload | null> {
	return verifyTyped<AuthorizationCodePayload>(secret, code, origin, 'code', now);
}

/** PKCE (S256): verifier の SHA-256 の base64url が challenge と一致するか。 */
export async function pkceMatches(verifier: string, challenge: string): Promise<boolean> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
	return base64urlEncode(new Uint8Array(digest)) === challenge;
}
