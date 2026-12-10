import type { RESTAPIPartialCurrentUserGuild } from 'discord-api-types/v10';
import { canManageGuild } from '../discord/permissions';

/**
 * Discord OAuth2 と、ギルドの参加判定。
 *
 * トークンは保存しない。code をアクセストークンに交換し、必要な情報を取ったら捨てる。
 * - identify … ユーザー ID
 * - guilds   … 参加しているギルド（入部フォームの参加確認と、管理できるギルドの判定）
 */

export type OAuthConfig = {
	clientId: string;
	clientSecret: string;
	redirectUri: string;
};

export const OAUTH_SCOPES = ['identify', 'guilds'] as const;

export function authorizeUrl(
	config: OAuthConfig,
	state: string,
	options: { scopes?: readonly string[]; promptConsent?: boolean } = {},
): string {
	const scopes = options.scopes ?? OAUTH_SCOPES;
	const url = new URL('https://discord.com/oauth2/authorize');
	url.searchParams.set('client_id', config.clientId);
	url.searchParams.set('response_type', 'code');
	url.searchParams.set('scope', scopes.join(' '));
	url.searchParams.set('redirect_uri', config.redirectUri);
	url.searchParams.set('state', state);
	// スコープを増やしたあとは、既存の認可だと新しいスコープが付かない。
	// 同意画面を出し直したいときだけ prompt=consent を付ける。
	if (options.promptConsent) url.searchParams.set('prompt', 'consent');
	// prompt=none は付けない。未認可のユーザーには同意画面が出ず consent_required で
	// 弾かれるため、初回ログインが成立しない。既定なら既に認可済みの人は画面が出ない。
	return url.toString();
}

export type DiscordUser = { id: string; username: string; globalName: string | null };

type Fetcher = typeof fetch;

export class OAuthError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
		this.name = 'OAuthError';
	}
}

export type TokenResult = {
	accessToken: string;
	/** 実際に付与されたスコープ（`guilds` が含まれるかを見る）。 */
	scopes: string[];
};

export async function exchangeCode(config: OAuthConfig, code: string, fetcher: Fetcher = fetch): Promise<TokenResult> {
	const response = await fetcher.call(globalThis, 'https://discord.com/api/v10/oauth2/token', {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			client_id: config.clientId,
			client_secret: config.clientSecret,
			grant_type: 'authorization_code',
			code,
			redirect_uri: config.redirectUri,
		}).toString(),
	});
	if (!response.ok) {
		throw new OAuthError(`token exchange failed: ${response.status} ${await response.text()}`, response.status);
	}
	const body = (await response.json()) as { access_token?: string; scope?: string };
	if (!body.access_token) throw new OAuthError('token exchange returned no access_token', 502);
	return { accessToken: body.access_token, scopes: (body.scope ?? '').split(/\s+/).filter(Boolean) };
}

export async function fetchUser(accessToken: string, fetcher: Fetcher = fetch): Promise<DiscordUser> {
	const response = await fetcher.call(globalThis, 'https://discord.com/api/v10/users/@me', {
		headers: { Authorization: `Bearer ${accessToken}` },
	});
	if (!response.ok) throw new OAuthError(`user fetch failed: ${response.status}`, response.status);
	const body = (await response.json()) as { id: string; username: string; global_name?: string | null };
	return { id: body.id, username: body.username, globalName: body.global_name ?? null };
}

export type UserGuild = Pick<RESTAPIPartialCurrentUserGuild, 'id' | 'name' | 'permissions' | 'owner'>;

/** その人が管理できるギルド（オーナー or 管理者 / サーバー管理の権限を持つ）。 */
export function managedGuildIdsOf(guilds: UserGuild[]): string[] {
	return guilds.filter((guild) => guild.owner || canManageGuild(guild.permissions)).map((guild) => guild.id);
}

/**
 * 参加しているギルド。guilds スコープのアクセストークンで引く。
 *
 * Discord は1回で最大200件しか返さないので、`after` でページングする。
 * `with_counts` は付けない（付けると形が変わるうえ、ここでは権限しか要らない）。
 */
export async function fetchUserGuilds(accessToken: string, fetcher: Fetcher = fetch): Promise<UserGuild[]> {
	const guilds: UserGuild[] = [];
	const limit = 200;
	for (let page = 0; page < 20; page += 1) {
		const url = new URL('https://discord.com/api/v10/users/@me/guilds');
		url.searchParams.set('limit', String(limit));
		const after = guilds.at(-1)?.id;
		if (after !== undefined) url.searchParams.set('after', after);

		const response = await fetcher.call(globalThis, url.toString(), { headers: { Authorization: `Bearer ${accessToken}` } });
		if (!response.ok) {
			throw new OAuthError(`guilds fetch failed: ${response.status} ${await response.text()}`, response.status);
		}
		const body: unknown = await response.json();
		if (!Array.isArray(body)) throw new OAuthError('guilds fetch returned a non-array body', 502);
		for (const guild of body as RESTAPIPartialCurrentUserGuild[]) {
			if (typeof guild.id !== 'string') continue;
			guilds.push({
				id: guild.id,
				name: guild.name,
				permissions: guild.permissions ?? '0',
				owner: guild.owner === true,
			});
		}
		if (body.length < limit) break;
	}
	return guilds;
}

/** bot トークンでギルドのメンバーか確認する（guilds スコープが無い/取りこぼしたときの保険）。 */
export async function isGuildMember(params: { botToken: string; guildId: string; userId: string; fetcher?: Fetcher }): Promise<boolean> {
	const fetcher = params.fetcher ?? fetch;
	const response = await fetcher.call(globalThis, `https://discord.com/api/v10/guilds/${params.guildId}/members/${params.userId}`, {
		headers: { Authorization: `Bot ${params.botToken}` },
	});
	if (response.status === 404) return false;
	if (!response.ok) throw new OAuthError(`member fetch failed: ${response.status}`, response.status);
	return true;
}
