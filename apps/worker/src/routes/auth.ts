import { Hono } from 'hono';
import { authorizeUrl, exchangeCode, fetchUser, isGuildAdmin, OAuthError } from '../auth/discord-oauth';
import { readCookie, sessionCookie, signSession, verifySession } from '../auth/session';

/**
 * dashboard の Discord ログイン。
 *
 * - `GET /auth/login`    … Discord へリダイレクト（state を Cookie に置く）
 * - `GET /auth/callback` … code を交換し、ギルド管理者だけセッションを発行
 * - `GET /auth/me`       … 現在のセッション
 * - `POST /auth/logout`  … セッション破棄
 *
 * 共有トークン（DASHBOARD_TOKEN）はスクリプト用に残してある。
 */

export const SESSION_COOKIE = 'dm_session';
export const STATE_COOKIE = 'dm_oauth_state';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export const auth = new Hono<{ Bindings: Env }>();

/** 未設定をデプロイ可能にするためのプレースホルダ。この値なら未設定として扱う。 */
export const NOT_CONFIGURED = 'not-configured';

type OAuthEnv = {
	DISCORD_APPLICATION_ID: string;
	DISCORD_CLIENT_SECRET?: string;
	DISCORD_BOT_TOKEN: string;
	DISCORD_GUILD_ID: string;
	SESSION_SECRET?: string;
};

function clientSecret(env: Env): string | null {
	const value = (env as unknown as OAuthEnv).DISCORD_CLIENT_SECRET;
	return !value || value === NOT_CONFIGURED ? null : value;
}

/**
 * redirect_uri は Discord 側に登録した値と完全一致する必要がある。
 * どこから開かれても合うように、発行側 (/auth/login) と交換側 (/auth/callback) の
 * 両方で同じ式から作る。callback は Discord がその URL に戻すので、origin は必ず一致する。
 */
function config(env: Env): { clientId: string; clientSecret: string } | null {
	const oauthEnv = env as unknown as OAuthEnv;
	const secret = clientSecret(env);
	if (!secret) return null;
	return { clientId: oauthEnv.DISCORD_APPLICATION_ID, clientSecret: secret };
}

function redirectUriFor(request: Request): string {
	return `${new URL(request.url).origin}/auth/callback`;
}

auth.get('/login', (c) => {
	const oauthEnv = c.env as unknown as OAuthEnv;
	const secret = clientSecret(c.env);
	if (!secret || !oauthEnv.SESSION_SECRET) {
		return c.json(
			{
				error: 'discord oauth is not configured',
				missing: [...(!secret ? ['DISCORD_CLIENT_SECRET'] : []), ...(!oauthEnv.SESSION_SECRET ? ['SESSION_SECRET'] : [])],
				hint: 'Discord Developer Portal の OAuth2 にリダイレクト URL を登録し、cf workers secrets update DISCORD_CLIENT_SECRET --worker discord-manager --type secret_text で値を入れる',
				redirectUri: redirectUriFor(c.req.raw),
			},
			503,
		);
	}

	const state = crypto.randomUUID();
	const url = authorizeUrl(
		{
			clientId: oauthEnv.DISCORD_APPLICATION_ID,
			clientSecret: secret,
			redirectUri: redirectUriFor(c.req.raw),
		},
		state,
	);
	c.header('Set-Cookie', sessionCookie(STATE_COOKIE, state, { maxAge: 600 }));
	return c.redirect(url);
});

auth.get('/callback', async (c) => {
	const oauthEnv = c.env as unknown as OAuthEnv;
	const oauth = config(c.env);
	if (!oauth || !oauthEnv.SESSION_SECRET) return c.redirect('/?login=unconfigured');

	const url = new URL(c.req.url);
	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state');
	const expectedState = readCookie(c.req.header('cookie'), STATE_COOKIE);
	if (!code || !state || !expectedState || state !== expectedState) {
		return c.redirect('/?login=state');
	}

	// どこで落ちたかを返り値に載せる。原因ごとに dashboard の文言を変えられるようにするため。
	const fail = (stage: string, reason: string, error: unknown) => {
		console.error('oauth callback failed', { stage, reason, error: String(error) });
		return c.redirect(`/?login=error&reason=${reason}`);
	};

	let accessToken: string;
	try {
		accessToken = await exchangeCode({ ...oauth, redirectUri: redirectUriFor(c.req.raw) }, code);
	} catch (error) {
		// Discord は secret 不一致を 401 invalid_client、code 失効を 400 invalid_grant で返す。
		const status = error instanceof OAuthError ? error.status : 0;
		return fail('token', status === 401 ? 'client' : status === 400 ? 'code' : 'exchange', error);
	}

	let user: { id: string; username: string; globalName: string | null };
	try {
		user = await fetchUser(accessToken);
	} catch (error) {
		return fail('user', 'user', error);
	}

	let admin: boolean;
	try {
		admin = await isGuildAdmin({
			botToken: oauthEnv.DISCORD_BOT_TOKEN,
			guildId: oauthEnv.DISCORD_GUILD_ID,
			userId: user.id,
		});
	} catch (error) {
		return fail('guild', 'guild', error);
	}
	if (!admin) return c.redirect('/?login=forbidden');

	const token = await signSession(oauthEnv.SESSION_SECRET, {
		userId: user.id,
		name: user.globalName ?? user.username,
		exp: Date.now() + SESSION_TTL_MS,
	});
	c.header('Set-Cookie', sessionCookie(SESSION_COOKIE, token, { maxAge: Math.floor(SESSION_TTL_MS / 1000) }));
	return c.redirect('/');
});

auth.get('/me', async (c) => {
	const secret = (c.env as unknown as OAuthEnv).SESSION_SECRET;
	if (!secret) return c.json({ authenticated: false, reason: 'session secret is not configured' });
	const session = await verifySession(secret, readCookie(c.req.header('cookie'), SESSION_COOKIE) ?? '');
	return c.json({ authenticated: session !== null, user: session ? { id: session.userId, name: session.name } : null });
});

auth.post('/logout', (c) => {
	c.header('Set-Cookie', sessionCookie(SESSION_COOKIE, '', { maxAge: 0 }));
	return c.json({ ok: true });
});
