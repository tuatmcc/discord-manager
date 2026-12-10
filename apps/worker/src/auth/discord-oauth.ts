/**
 * Discord OAuth2 と、ギルドの参加・管理者判定。
 *
 * トークンは保存しない。code をアクセストークンに交換し、必要な情報を取ったら捨てる。
 * - identify … ユーザー ID
 * - guilds   … 参加しているギルド（入部フォームの参加確認）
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

/**
 * 参加しているギルドの ID。guilds スコープのアクセストークンで引く。
 *
 * Discord は1回で最大200件しか返さないので、`after` でページングする。
 * `with_counts` は付けない（付けると形が変わるうえ、ID しか要らない）。
 */
export async function fetchGuildIds(accessToken: string, fetcher: Fetcher = fetch): Promise<Set<string>> {
	const ids = new Set<string>();
	const limit = 200;
	for (let page = 0; page < 20; page += 1) {
		const url = new URL('https://discord.com/api/v10/users/@me/guilds');
		url.searchParams.set('limit', String(limit));
		const after = [...ids].at(-1);
		if (after !== undefined) url.searchParams.set('after', after);

		const response = await fetcher.call(globalThis, url.toString(), { headers: { Authorization: `Bearer ${accessToken}` } });
		if (!response.ok) {
			throw new OAuthError(`guilds fetch failed: ${response.status} ${await response.text()}`, response.status);
		}
		const body: unknown = await response.json();
		if (!Array.isArray(body)) throw new OAuthError('guilds fetch returned a non-array body', 502);
		const page_ = body.filter((guild): guild is { id: string } => typeof (guild as { id?: unknown }).id === 'string');
		for (const guild of page_) ids.add(guild.id);
		if (page_.length < limit) break;
	}
	return ids;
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

const ADMINISTRATOR = 1n << 3n;
const MANAGE_GUILD = 1n << 5n;
/** ダッシュボードの入場条件にする権限（管理者 or サーバー管理）。 */
const GUILD_MANAGER = ADMINISTRATOR | MANAGE_GUILD;

/**
 * ギルドの管理権限を持つかどうか。
 *
 * - ギルドのオーナーなら true
 * - それ以外は、その人が持つロールのどれかに ADMINISTRATOR か MANAGE_GUILD が含まれていれば true
 *
 * ギルド全体の権限はロールの権限の和なので、チャンネル上書きは見ない。bot トークンでギルド情報を
 * 引くので、ユーザーの OAuth スコープは identify だけで済む。
 */
export async function isGuildManager(params: { botToken: string; guildId: string; userId: string; fetcher?: Fetcher }): Promise<boolean> {
	const fetcher = params.fetcher ?? fetch;
	const headers = { Authorization: `Bot ${params.botToken}` };

	const guildResponse = await fetcher.call(globalThis, `https://discord.com/api/v10/guilds/${params.guildId}`, { headers });
	if (!guildResponse.ok) throw new OAuthError(`guild fetch failed: ${guildResponse.status}`, guildResponse.status);
	const guild = (await guildResponse.json()) as { owner_id?: string };
	if (guild.owner_id === params.userId) return true;

	const memberResponse = await fetcher.call(globalThis, `https://discord.com/api/v10/guilds/${params.guildId}/members/${params.userId}`, {
		headers,
	});
	// ギルドに居ない場合は 404。管理者ではありえない。
	if (memberResponse.status === 404) return false;
	if (!memberResponse.ok) throw new OAuthError(`member fetch failed: ${memberResponse.status}`, memberResponse.status);
	const member = (await memberResponse.json()) as { roles?: string[] };
	const memberRoles = new Set(member.roles ?? []);

	const rolesResponse = await fetcher.call(globalThis, `https://discord.com/api/v10/guilds/${params.guildId}/roles`, { headers });
	if (!rolesResponse.ok) throw new OAuthError(`roles fetch failed: ${rolesResponse.status}`, rolesResponse.status);
	const roles = (await rolesResponse.json()) as { id: string; permissions: string }[];
	for (const role of roles) {
		if (!memberRoles.has(role.id)) continue;
		// 権限は符号なしのビット列。BigInt で和を取ってから見る（1つでも該当すれば管理権限）。
		if ((BigInt(role.permissions) & GUILD_MANAGER) !== 0n) return true;
	}
	return false;
}
