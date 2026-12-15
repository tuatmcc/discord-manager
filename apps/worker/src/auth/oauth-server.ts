import { Hono } from 'hono';
import { base64urlDecode, base64urlEncode } from './jwt';
import { csrfToken, readCookie, SESSION_COOKIE, sessionCookie, verifySession, type SessionPayload } from './session';
import {
	OAUTH_SCOPE,
	issueAuthorizationCode,
	issueTokenPair,
	pkceMatches,
	verifyAuthorizationCode,
	verifyRefreshToken,
} from './oauth-token';

/**
 * MCP クライアント向け OAuth 2.1 認可サーバー（この Worker 自身が認可サーバー兼リソースサーバー）。
 * 認可は既存の Discord ログインセッション（管理権限確認済み）を使い、同意画面を挟んで認可コードを発行する。
 * クライアント登録は stateless な動的登録で、クライアントはコードと PKCE で本人確認する（public client 前提）。
 */
const PENDING_COOKIE = 'dm_mcp_oauth_params';
const PENDING_TTL_SECONDS = 600;

type OAuthEnvVars = { SESSION_SECRET?: string };

export const oauthServer = new Hono<{ Bindings: Env }>();

function secretOf(c: { env: Env }): string | null {
	const value = (c.env as unknown as OAuthEnvVars).SESSION_SECRET;
	return value ? value : null;
}

function originOf(c: { req: { url: string } }): string {
	return new URL(c.req.url).origin;
}

type AuthorizeParams = {
	responseType: string;
	clientId: string;
	redirectUri: string;
	scope: string;
	state: string;
	codeChallenge: string;
	codeChallengeMethod: string;
};

function isValidRedirectUri(value: string): boolean {
	try {
		const url = new URL(value);
		if (url.hash) return false;
		if (url.protocol === 'https:') return true;
		return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1');
	} catch {
		return false;
	}
}

type Validation = { ok: true; params: AuthorizeParams } | { ok: false; error: string; description: string; redirectUri: string | null };

function validateAuthorizeParams(raw: Record<string, string | undefined>): Validation {
	const params: AuthorizeParams = {
		responseType: raw.response_type ?? '',
		clientId: raw.client_id ?? '',
		redirectUri: raw.redirect_uri ?? '',
		scope: raw.scope ?? '',
		state: raw.state ?? '',
		codeChallenge: raw.code_challenge ?? '',
		codeChallengeMethod: raw.code_challenge_method ?? '',
	};
	const redirectUri = isValidRedirectUri(params.redirectUri) ? params.redirectUri : null;
	const fail = (error: string, description: string): Validation => ({ ok: false, error, description, redirectUri });
	if (params.responseType !== 'code') return fail('unsupported_response_type', 'response_type must be code');
	if (!params.clientId || params.clientId.length > 256) return fail('invalid_request', 'client_id is required');
	if (!redirectUri) return fail('invalid_request', 'redirect_uri is invalid');
	if (params.codeChallengeMethod !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(params.codeChallenge)) {
		return fail('invalid_request', 'code_challenge with S256 is required');
	}
	const scopes = params.scope.split(/\s+/).filter(Boolean);
	if (scopes.length > 0 && !scopes.includes(OAUTH_SCOPE)) return fail('invalid_scope', `scope must include ${OAUTH_SCOPE}`);
	return { ok: true, params };
}

function encodePending(params: AuthorizeParams): string {
	return base64urlEncode(new TextEncoder().encode(JSON.stringify(params)));
}

function decodePending(value: string): AuthorizeParams | null {
	try {
		const parsed = JSON.parse(new TextDecoder().decode(base64urlDecode(value))) as Partial<AuthorizeParams>;
		if (typeof parsed.clientId !== 'string' || typeof parsed.redirectUri !== 'string') return null;
		return {
			responseType: parsed.responseType ?? 'code',
			clientId: parsed.clientId,
			redirectUri: parsed.redirectUri,
			scope: parsed.scope ?? '',
			state: parsed.state ?? '',
			codeChallenge: parsed.codeChallenge ?? '',
			codeChallengeMethod: parsed.codeChallengeMethod ?? '',
		};
	} catch {
		return null;
	}
}

function escapeHtml(value: string): string {
	return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

async function sessionOf(secret: string, cookieHeader: string | undefined): Promise<SessionPayload | null> {
	return verifySession(secret, readCookie(cookieHeader, SESSION_COOKIE) ?? '');
}

function oauthError(validation: Exclude<Validation, { ok: true }>): Response {
	if (validation.redirectUri) {
		const url = new URL(validation.redirectUri);
		url.searchParams.set('error', validation.error);
		url.searchParams.set('error_description', validation.description);
		return Response.redirect(url.toString(), 302);
	}
	return Response.json({ error: validation.error, error_description: validation.description }, { status: 400 });
}

oauthServer.get('/.well-known/oauth-protected-resource', (c) => {
	const origin = originOf(c);
	return c.json({
		resource: origin,
		authorization_servers: [origin],
		scopes_supported: [OAUTH_SCOPE],
		bearer_methods_supported: ['header'],
	});
});

oauthServer.get('/.well-known/oauth-authorization-server', (c) => {
	const origin = originOf(c);
	return c.json({
		issuer: origin,
		authorization_endpoint: `${origin}/oauth/authorize`,
		token_endpoint: `${origin}/oauth/token`,
		registration_endpoint: `${origin}/oauth/register`,
		response_types_supported: ['code'],
		grant_types_supported: ['authorization_code', 'refresh_token'],
		code_challenge_methods_supported: ['S256'],
		token_endpoint_auth_methods_supported: ['none'],
		scopes_supported: [OAUTH_SCOPE],
	});
});

oauthServer.post('/oauth/register', async (c) => {
	let body: unknown;
	try {
		body = await c.req.json();
	} catch {
		return c.json({ error: 'invalid_client_metadata', error_description: 'JSON body is required' }, 400);
	}
	const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
	const redirectUris = Array.isArray(record.redirect_uris)
		? record.redirect_uris.filter((value): value is string => typeof value === 'string')
		: [];
	if (redirectUris.length === 0 || !redirectUris.every(isValidRedirectUri)) {
		return c.json({ error: 'invalid_client_metadata', error_description: 'redirect_uris must be valid URIs' }, 400);
	}
	return c.json(
		{
			client_id: crypto.randomUUID(),
			client_name: typeof record.client_name === 'string' ? record.client_name : 'MCP client',
			redirect_uris: redirectUris,
			grant_types: ['authorization_code', 'refresh_token'],
			response_types: ['code'],
			token_endpoint_auth_method: 'none',
			scope: OAUTH_SCOPE,
		},
		201,
	);
});

oauthServer.get('/oauth/authorize', async (c) => {
	const secret = secretOf(c);
	if (!secret) return c.json({ error: 'oauth is not configured' }, 503);

	const query = c.req.query();
	const pending = decodePending(readCookie(c.req.header('cookie'), PENDING_COOKIE) ?? '');
	const fromQuery = typeof query.client_id === 'string' && query.client_id !== '';
	const validation = validateAuthorizeParams(
		fromQuery
			? query
			: pending
				? {
						response_type: pending.responseType,
						client_id: pending.clientId,
						redirect_uri: pending.redirectUri,
						scope: pending.scope,
						state: pending.state,
						code_challenge: pending.codeChallenge,
						code_challenge_method: pending.codeChallengeMethod,
					}
				: query,
	);
	if (!validation.ok) return oauthError(validation);
	const { params } = validation;

	const session = await sessionOf(secret, c.req.header('cookie'));
	if (!session || !session.canManage) {
		if (fromQuery) {
			c.header('Set-Cookie', sessionCookie(PENDING_COOKIE, encodePending(params), { maxAge: PENDING_TTL_SECONDS }));
		}
		return c.redirect('/auth/login?next=/oauth/authorize');
	}

	const csrf = await csrfToken(secret, session);
	const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;
	const html = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><title>MCP クライアントの認可</title></head>
<body>
<h1>MCP クライアントの認可</h1>
<p>クライアント <code>${escapeHtml(params.clientId)}</code> が、管理者としてこのサーバーの MCP ツールを使うことを承認しますか？</p>
<p>認可先: <code>${escapeHtml(params.redirectUri)}</code></p>
<form method="post" action="/oauth/authorize">
${hidden('csrf_token', csrf)}
${hidden('response_type', params.responseType)}
${hidden('client_id', params.clientId)}
${hidden('redirect_uri', params.redirectUri)}
${hidden('scope', params.scope)}
${hidden('state', params.state)}
${hidden('code_challenge', params.codeChallenge)}
${hidden('code_challenge_method', params.codeChallengeMethod)}
<button type="submit">承認して認可する</button>
</form>
</body></html>`;
	return c.html(html);
});

oauthServer.post('/oauth/authorize', async (c) => {
	const secret = secretOf(c);
	if (!secret) return c.json({ error: 'oauth is not configured' }, 503);

	const session = await sessionOf(secret, c.req.header('cookie'));
	if (!session || !session.canManage) return c.json({ error: 'unauthorized' }, 401);

	const form = await c.req.parseBody();
	const field = (name: string): string => (typeof form[name] === 'string' ? form[name] : '');
	if (field('csrf_token') !== (await csrfToken(secret, session))) {
		return c.json({ error: 'invalid_request', error_description: 'csrf token is invalid' }, 400);
	}
	const validation = validateAuthorizeParams({
		response_type: field('response_type'),
		client_id: field('client_id'),
		redirect_uri: field('redirect_uri'),
		scope: field('scope'),
		state: field('state'),
		code_challenge: field('code_challenge'),
		code_challenge_method: field('code_challenge_method'),
	});
	if (!validation.ok) return oauthError(validation);
	const { params } = validation;

	const code = await issueAuthorizationCode(secret, {
		origin: originOf(c),
		user: { sub: session.userId, name: session.name, canManage: session.canManage },
		clientId: params.clientId,
		redirectUri: params.redirectUri,
		codeChallenge: params.codeChallenge,
	});
	const url = new URL(params.redirectUri);
	url.searchParams.set('code', code);
	if (params.state) url.searchParams.set('state', params.state);
	c.header('Set-Cookie', sessionCookie(PENDING_COOKIE, '', { maxAge: 0 }));
	return c.redirect(url.toString());
});

oauthServer.post('/oauth/token', async (c) => {
	const secret = secretOf(c);
	if (!secret) return c.json({ error: 'oauth is not configured' }, 503);
	const origin = originOf(c);

	const form = await c.req.parseBody();
	const field = (name: string): string => (typeof form[name] === 'string' ? form[name] : '');
	const grantType = field('grant_type');

	if (grantType === 'authorization_code') {
		const codePayload = await verifyAuthorizationCode(secret, field('code'), origin);
		if (!codePayload) return c.json({ error: 'invalid_grant', error_description: 'code is invalid or expired' }, 400);
		if (field('client_id') !== codePayload.clientId)
			return c.json({ error: 'invalid_grant', error_description: 'client_id mismatch' }, 400);
		if (field('redirect_uri') !== codePayload.redirectUri) {
			return c.json({ error: 'invalid_grant', error_description: 'redirect_uri mismatch' }, 400);
		}
		if (!(await pkceMatches(field('code_verifier'), codePayload.codeChallenge))) {
			return c.json({ error: 'invalid_grant', error_description: 'PKCE verification failed' }, 400);
		}
		const pair = await issueTokenPair(secret, {
			origin,
			user: { sub: codePayload.sub, name: codePayload.name, canManage: codePayload.canManage },
			clientId: codePayload.clientId,
		});
		return c.json({
			access_token: pair.accessToken,
			token_type: 'Bearer',
			expires_in: pair.expiresInSeconds,
			refresh_token: pair.refreshToken,
			scope: pair.scope,
		});
	}

	if (grantType === 'refresh_token') {
		const refreshPayload = await verifyRefreshToken(secret, field('refresh_token'), origin);
		if (!refreshPayload) return c.json({ error: 'invalid_grant', error_description: 'refresh_token is invalid or expired' }, 400);
		const pair = await issueTokenPair(secret, {
			origin,
			user: { sub: refreshPayload.sub, name: refreshPayload.name, canManage: refreshPayload.canManage },
			clientId: refreshPayload.clientId,
		});
		return c.json({
			access_token: pair.accessToken,
			token_type: 'Bearer',
			expires_in: pair.expiresInSeconds,
			refresh_token: pair.refreshToken,
			scope: pair.scope,
		});
	}

	return c.json({ error: 'unsupported_grant_type' }, 400);
});
