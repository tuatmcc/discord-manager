import { Hono } from 'hono';
import {
	authorizeUrl,
	exchangeCode,
	fetchUser,
	fetchUserGuilds,
	isGuildMember,
	managedGuildIdsOf,
	OAuthError,
	type UserGuild,
} from '../auth/discord-oauth';
import { logError } from '../errors';
import { readCookie, sessionCookie, signSession, verifySession } from '../auth/session';

/**
 * Discord ログイン（dashboard と入部フォームで共用）。
 *
 * - `GET /auth/login?next=/apply` … Discord へリダイレクト。state と nonce を Cookie に置く
 * - `GET /auth/callback`          … code を交換し、セッションを発行する
 * - `GET /auth/me`                … 現在のセッション
 * - `POST /auth/logout`           … セッション破棄
 *
 * state も nonce も使い捨て。Cookie は callback で消し、同じ URL を2回踏んでも通らない。
 * 入部フォーム（next が /apply）はギルド参加だけを条件にし、dashboard は管理者を条件にする。
 */

export const SESSION_COOKIE = 'dm_session';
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

/** そのスコープが実際に付与されたか。付いていなければ guild 一覧は引けない。 */
function hasGuildsScope(scopes: string[]): boolean {
	return scopes.includes('guilds');
}

/** ログイン後に戻すパス。同一オリジンの絶対パスだけ許可する（オープンリダイレクト防止）。 */
export function safeNext(value: string | null): string {
	if (value === null) return '/';
	if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
	return value.slice(0, 200);
}

/** state Cookie に載せる使い捨ての値。 */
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

	const params = new URL(c.req.url).searchParams;
	const next = safeNext(params.get('next'));
	// reauth=1 は「スコープを付け直したい」ので同意画面を出し直す。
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
	// state は Cookie の nonce と一致し、かつ1回だけ。Cookie はこの応答で消す。
	const next = stored?.next ?? '/';
	if (!code || !state || !stored || state !== stored.nonce) {
		return c.redirect(`${safeNext(next)}?login=state`);
	}

	// どこで落ちたかを返り値に載せる。原因ごとに文言を変えられるようにするため。
	const fail = (stage: string, reason: string, error: unknown) => {
		console.error('oauth callback failed', { stage, reason, error: String(error) });
		c.header('Set-Cookie', clearState);
		return c.redirect(`/?login=error&reason=${reason}`);
	};

	let accessToken: string;
	let scopes: string[];
	try {
		const token = await exchangeCode({ ...oauth, redirectUri: redirectUriFor(c.req.raw) }, code);
		accessToken = token.accessToken;
		scopes = token.scopes;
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

	// ギルドの参加・管理権限の確認。
	// - guilds スコープが付いていなければ一覧は引けない（未参加とは違う）。入部フォームは再認可へ、
	//   dashboard は管理ギルドを決められないのでセッションを発行しない。
	// - 一覧取得の失敗は失敗として返す（空配列を未参加扱いにしない）。
	// - 一覧に無いときは bot トークンで確認する。bot はギルドの真実なので、ここで「居る」なら参加。
	const isApply = next.startsWith('/apply');
	let guilds: UserGuild[] = [];
	let inGuild: boolean | null = null;
	if (!hasGuildsScope(scopes)) {
		logError('oauth: guilds scope was not granted', new Error('scope に guilds が無い'), {
			userId: user.id,
			scopes: scopes.join(' '),
		});
		if (!isApply) {
			c.header('Set-Cookie', clearState);
			return c.redirect('/?login=scope');
		}
	} else {
		try {
			guilds = await fetchUserGuilds(accessToken);
		} catch (error) {
			return fail('guilds', 'guilds', error);
		}
		inGuild = guilds.some((guild) => guild.id === oauthEnv.DISCORD_GUILD_ID);
		if (!inGuild) {
			try {
				inGuild = await isGuildMember({
					botToken: oauthEnv.DISCORD_BOT_TOKEN,
					guildId: oauthEnv.DISCORD_GUILD_ID,
					userId: user.id,
				});
			} catch (error) {
				logError('oauth: membership check failed', error, { userId: user.id });
				inGuild = null;
			}
		}
		console.log('oauth: membership', { userId: user.id, guilds: guilds.length, inGuild });
	}

	const managedGuildIds = managedGuildIdsOf(guilds);

	const token = await signSession(oauthEnv.SESSION_SECRET, {
		userId: user.id,
		name: user.globalName ?? user.username,
		inGuild,
		managedGuildIds,
		exp: Date.now() + SESSION_TTL_MS,
	});

	if (isApply) {
		// 入部フォームはギルド参加だけが条件。未参加ならその旨、判定できなければ再認可へ。
		c.header('Set-Cookie', sessionCookie(SESSION_COOKIE, token, { maxAge: Math.floor(SESSION_TTL_MS / 1000) }));
		c.header('Set-Cookie', clearState, { append: true });
		if (inGuild === true) return c.redirect(next);
		if (inGuild === false) return c.redirect('/apply?join=required');
		return c.redirect('/apply?join=unknown');
	}

	// 入部フォーム以外（dashboard）は管理権限を持つギルドが1つ以上ある人だけ。
	if (managedGuildIds.length === 0) {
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
					name: session.name,
					inGuild: session.inGuild === true,
					managedGuildIds: session.managedGuildIds ?? [],
				}
			: null,
	});
});

auth.post('/logout', (c) => {
	c.header('Set-Cookie', sessionCookie(SESSION_COOKIE, '', { maxAge: 0 }));
	return c.json({ ok: true });
});
