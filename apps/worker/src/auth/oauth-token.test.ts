import { describe, expect, it } from 'vitest';
import { base64urlEncode } from './jwt';
import {
	issueAuthorizationCode,
	issueTokenPair,
	pkceMatches,
	verifyAccessToken,
	verifyAuthorizationCode,
	verifyRefreshToken,
} from './oauth-token';

const SECRET = 'test-secret';
const ORIGIN = 'https://example.workers.dev';
const user = { sub: '111111111111111111', name: 'Admin', canManage: true };

describe('OAuth トークン', () => {
	it('アクセストークンは発行した origin でのみ検証でき、改ざん・別 origin では弾く', async () => {
		const pair = await issueTokenPair(SECRET, { origin: ORIGIN, user, clientId: 'client-1' });

		expect(await verifyAccessToken(SECRET, pair.accessToken, ORIGIN)).toMatchObject({ sub: user.sub, typ: 'access', scope: 'mcp' });
		expect(await verifyAccessToken(SECRET, pair.accessToken, 'https://other.example')).toBeNull();
		expect(await verifyAccessToken(SECRET, `${pair.accessToken}x`, ORIGIN)).toBeNull();
		// refresh トークンをアクセストークンとして使えない
		expect(await verifyAccessToken(SECRET, pair.refreshToken, ORIGIN)).toBeNull();
		expect(await verifyRefreshToken(SECRET, pair.refreshToken, ORIGIN)).toMatchObject({ typ: 'refresh', clientId: 'client-1' });
	});

	it('期限切れトークンは弾く', async () => {
		const pair = await issueTokenPair(SECRET, { origin: ORIGIN, user, clientId: 'client-1' }, 1_000_000);
		expect(await verifyAccessToken(SECRET, pair.accessToken, ORIGIN, 1_000_000 + 2 * 60 * 60 * 1000)).toBeNull();
	});

	it('認可コードと PKCE (S256) を検証する', async () => {
		const verifier = 'test-verifier-test-verifier-test-verifier-1234567890';
		const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
		const challenge = base64urlEncode(new Uint8Array(digest));

		const code = await issueAuthorizationCode(SECRET, {
			origin: ORIGIN,
			user,
			clientId: 'client-1',
			redirectUri: 'https://client.example/callback',
			codeChallenge: challenge,
		});

		const payload = await verifyAuthorizationCode(SECRET, code, ORIGIN);
		expect(payload).toMatchObject({ typ: 'code', clientId: 'client-1' });
		expect(await pkceMatches(verifier, challenge)).toBe(true);
		expect(await pkceMatches('wrong-verifier', challenge)).toBe(false);
	});
});
