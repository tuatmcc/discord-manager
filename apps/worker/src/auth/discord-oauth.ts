/**
 * Discord OAuth2（identify だけ）と、ギルド管理者かどうかの判定。
 *
 * トークンは保存しない。code をアクセストークンに交換し、ユーザー ID を取ったら捨てる。
 */

export type OAuthConfig = {
	clientId: string;
	clientSecret: string;
	redirectUri: string;
};

export function authorizeUrl(config: OAuthConfig, state: string): string {
	const url = new URL('https://discord.com/oauth2/authorize');
	url.searchParams.set('client_id', config.clientId);
	url.searchParams.set('response_type', 'code');
	url.searchParams.set('scope', 'identify');
	url.searchParams.set('redirect_uri', config.redirectUri);
	url.searchParams.set('state', state);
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

export async function exchangeCode(config: OAuthConfig, code: string, fetcher: Fetcher = fetch): Promise<string> {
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
	const body = (await response.json()) as { access_token?: string };
	if (!body.access_token) throw new OAuthError('token exchange returned no access_token', 502);
	return body.access_token;
}

export async function fetchUser(accessToken: string, fetcher: Fetcher = fetch): Promise<DiscordUser> {
	const response = await fetcher.call(globalThis, 'https://discord.com/api/v10/users/@me', {
		headers: { Authorization: `Bearer ${accessToken}` },
	});
	if (!response.ok) throw new OAuthError(`user fetch failed: ${response.status}`, response.status);
	const body = (await response.json()) as { id: string; username: string; global_name?: string | null };
	return { id: body.id, username: body.username, globalName: body.global_name ?? null };
}

const ADMINISTRATOR = 1n << 3n;

/**
 * ギルドの管理者かどうか。
 *
 * - ギルドのオーナーなら true
 * - それ以外は、その人が持つロールのどれかに ADMINISTRATOR が含まれていれば true
 *
 * bot トークンでギルド情報を引くので、ユーザーの OAuth スコープは identify だけで済む。
 */
export async function isGuildAdmin(params: { botToken: string; guildId: string; userId: string; fetcher?: Fetcher }): Promise<boolean> {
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
		if ((BigInt(role.permissions) & ADMINISTRATOR) === ADMINISTRATOR) return true;
	}
	return false;
}
