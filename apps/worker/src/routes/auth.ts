import { Hono } from 'hono';
import { authorizeUrl, discordAvatarUrl, exchangeCode, fetchUser, OAuthError, type OAuthConfig } from '../auth/discord-oauth';
import { logError } from '../discord/errors';
import { discordApiBaseFor } from '../discord/api-base';
import { DiscordApiError, discordRestFor } from '../discord/rest';
import { canManageGuild, memberPermissionBits } from '../discord/permissions';
import { readCookie, SESSION_COOKIE, sessionCookie, signSession, verifySession } from '../auth/session';

export { SESSION_COOKIE };
export const STATE_COOKIE = 'dm_oauth_state';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const STATE_TTL_SECONDS = 600;

export const auth = new Hono<{ Bindings: Env }>();

/** 未設定をデプロイ可能にするためのプレースホルダ。この値なら未設定として扱う。 */
export const NOT_CONFIGURED = 'not-configured';

type OAuthEnv = {
	DISCORD_APPLICATION_ID: string;
	DISCORD_CLIENT_SECRET?: string;
	DISCORD_BOT_TOKEN: string;
	DISCORD_GUILD_ID: string;
	DISCORD_API_BASE?: string;
	SESSION_SECRET?: string;
};

function clientSecret(env: Env): string | null {
	const value = (env as unknown as OAuthEnv).DISCORD_CLIENT_SECRET;
	return !value || value === NOT_CONFIGURED ? null : value;
}

function config(env: Env): Omit<OAuthConfig, 'redirectUri'> | null {
	const oauthEnv = env as unknown as OAuthEnv;
	const secret = clientSecret(env);
	if (!secret) return null;
	return { clientId: oauthEnv.DISCORD_APPLICATION_ID, clientSecret: secret, apiBase: discordApiBaseFor(oauthEnv) };
}

/**
 * redirect_uri は Discord 側に登録した値と完全一致する必要がある。
 * どこから開かれても合うように、発行側 (/auth/login) と交換側 (/auth/callback) の
 * 両方で同じ式から作る。callback は Discord がその URL に戻すので、origin は必ず一致する。
 */
function redirectUriFor(request: Request): string {
	return `${new URL(request.url).origin}/auth/callback`;
}

/** ログイン後に戻すパス。同一オリジンの絶対パスだけ許可する（オープンリダイレクト防止）。 */
export function safeNext(value: string | null): string {
	if (value === null) return '/';
	if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
	return value.slice(0, 200);
}

type StateCookie = { nonce: string; next: string };

function encodeState(cookie: StateCookie): string {
	return btoa(JSON.stringify(cookie)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function decodeState(value: string): StateCookie | null {
	try {
		const padded = value
			.replaceAll('-', '+')
			.replaceAll('_', '/')
			.padEnd(Math.ceil(value.length / 4) * 4, '=');
		const parsed = JSON.parse(atob(padded)) as { nonce?: unknown; next?: unknown };
		if (typeof parsed.nonce !== 'string' || parsed.nonce.length < 16) return null;
		if (typeof parsed.next !== 'string') return null;
		return { nonce: parsed.nonce, next: safeNext(parsed.next) };
	} catch {
		return null;
	}
}

function randomNonce(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

auth.get('/login', (c) => {
	const oauthEnv = c.env as unknown as OAuthEnv;
	const secret = clientSecret(c.env);
	if (!secret || !oauthEnv.SESSION_SECRET || !oauthEnv.DISCORD_BOT_TOKEN) {
		return c.json(
			{
				error: 'discord oauth is not configured',
				missing: [
					...(!secret ? ['DISCORD_CLIENT_SECRET'] : []),
					...(!oauthEnv.SESSION_SECRET ? ['SESSION_SECRET'] : []),
					...(!oauthEnv.DISCORD_BOT_TOKEN ? ['DISCORD_BOT_TOKEN'] : []),
				],
				hint: 'Discord Developer Portal の OAuth2 にリダイレクト URL を登録し、cf workers secrets update DISCORD_CLIENT_SECRET --worker discord-manager --type secret_text で値を設定する',
				redirectUri: redirectUriFor(c.req.raw),
			},
			503,
		);
	}

	const params = new URL(c.req.url).searchParams;
	const next = safeNext(params.get('next'));
	const promptConsent = params.get('reauth') === '1';
	const nonce = randomNonce();
	const url = authorizeUrl(
		{
			clientId: oauthEnv.DISCORD_APPLICATION_ID,
			clientSecret: secret,
			redirectUri: redirectUriFor(c.req.raw),
		},
		nonce,
		{ promptConsent },
	);
	c.header('Set-Cookie', sessionCookie(STATE_COOKIE, encodeState({ nonce, next }), { maxAge: STATE_TTL_SECONDS }));
	return c.redirect(url);
});

auth.get('/callback', async (c) => {
	const oauthEnv = c.env as unknown as OAuthEnv;
	const oauth = config(c.env);
	const clearState = sessionCookie(STATE_COOKIE, '', { maxAge: 0 });
	if (!oauth || !oauthEnv.SESSION_SECRET) return c.redirect('/?login=unconfigured');

	const url = new URL(c.req.url);
	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state');
	const stored = decodeState(readCookie(c.req.header('cookie'), STATE_COOKIE) ?? '');
	const next = stored?.next ?? '/';
	if (!code || !state || !stored || state !== stored.nonce) {
		return c.redirect(`${safeNext(next)}?login=state`);
	}

	const fail = (stage: string, reason: string, error: unknown) => {
		console.error('oauth callback failed', { stage, reason, error: String(error) });
		c.header('Set-Cookie', clearState);
		return c.redirect(`/?login=error&reason=${reason}`);
	};

	let accessToken: string;
	try {
		const token = await exchangeCode({ ...oauth, redirectUri: redirectUriFor(c.req.raw) }, code);
		accessToken = token.accessToken;
	} catch (error) {
		// Discord は secret 不一致を 401 invalid_client、code 失効を 400 invalid_grant で返す。
		const status = error instanceof OAuthError ? error.status : 0;
		return fail('token', status === 401 ? 'client' : status === 400 ? 'code' : 'exchange', error);
	}

	let user: { id: string; username: string; globalName: string | null; avatar: string | null };
	try {
		user = await fetchUser(accessToken, { apiBase: oauth.apiBase });
	} catch (error) {
		return fail('user', 'user', error);
	}

	const isApply = next.startsWith('/apply');
	let inGuild: boolean | null = null;
	let canManage = false;

	const rest = discordRestFor(oauthEnv);
	try {
		const member = await rest.getMember(user.id);
		inGuild = true;
		if (!isApply) {
			try {
				const [guild, roles] = await Promise.all([rest.getGuild(), rest.getGuildRoles()]);
				canManage = guild.owner_id === user.id || canManageGuild(memberPermissionBits(roles, member.roles, guild.id));
			} catch (error) {
				return fail('permission', 'guilds', error);
			}
		}
	} catch (error) {
		if (error instanceof DiscordApiError && error.status === 404) {
			inGuild = false;
		} else if (isApply) {
			logError('oauth: membership check failed', error, { userId: user.id });
		} else {
			return fail('member', 'member', error);
		}
	}
	console.log('oauth: membership', { userId: user.id, inGuild, canManage });

	const token = await signSession(oauthEnv.SESSION_SECRET, {
		userId: user.id,
		username: user.username,
		avatar: user.avatar,
		name: user.globalName ?? user.username,
		inGuild,
		canManage,
		exp: Date.now() + SESSION_TTL_MS,
	});

	if (isApply) {
		c.header('Set-Cookie', sessionCookie(SESSION_COOKIE, token, { maxAge: Math.floor(SESSION_TTL_MS / 1000) }));
		c.header('Set-Cookie', clearState, { append: true });
		if (inGuild === true) return c.redirect(next);
		if (inGuild === false) return c.redirect('/apply?join=required');
		return c.redirect('/apply?join=unknown');
	}

	if (!canManage) {
		c.header('Set-Cookie', clearState);
		return c.redirect('/?login=forbidden');
	}

	c.header('Set-Cookie', sessionCookie(SESSION_COOKIE, token, { maxAge: Math.floor(SESSION_TTL_MS / 1000) }));
	c.header('Set-Cookie', clearState, { append: true });
	return c.redirect(safeNext(next));
});

auth.get('/me', async (c) => {
	const secret = (c.env as unknown as OAuthEnv).SESSION_SECRET;
	if (!secret) return c.json({ authenticated: false, reason: 'session secret is not configured' });
	const session = await verifySession(secret, readCookie(c.req.header('cookie'), SESSION_COOKIE) ?? '');
	return c.json({
		authenticated: session !== null,
		user: session
			? {
					id: session.userId,
					username: session.username ?? session.name,
					avatarUrl: session.avatar === undefined ? null : discordAvatarUrl(session.userId, session.avatar),
					name: session.name,
					inGuild: session.inGuild ?? null,
					canManage: session.canManage,
				}
			: null,
	});
});

auth.post('/logout', (c) => {
	c.header('Set-Cookie', sessionCookie(SESSION_COOKIE, '', { maxAge: 0 }));
	return c.json({ ok: true });
});
