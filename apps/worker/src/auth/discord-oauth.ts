import { Routes } from 'discord-api-types/v10';
import { DISCORD_API_BASE } from '../discord/api-base';

export type OAuthConfig = {
	clientId: string;
	clientSecret: string;
	redirectUri: string;
	apiBase?: string;
};

export const OAUTH_SCOPES = ['identify'] as const;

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
	// スコープを増やしたあとも、既存の認可では新しいスコープが付かない。
	// 同意画面を出し直したいときだけ prompt=consent を付ける。
	if (options.promptConsent) url.searchParams.set('prompt', 'consent');
	// prompt=none は付けない。未認可のユーザーには同意画面が出ず、consent_required で
	// 弾かれて初回ログインが成立しないため。既定では、認可済みのユーザーには画面が出ない。
	return url.toString();
}

export type DiscordUser = { id: string; username: string; globalName: string | null; avatar: string | null };

export function discordAvatarUrl(userId: string, avatar: string | null): string {
	if (avatar !== null) {
		const extension = avatar.startsWith('a_') ? 'gif' : 'png';
		return `https://cdn.discordapp.com/avatars/${userId}/${avatar}.${extension}?size=64`;
	}
	let index = 0n;
	try {
		index = (BigInt(userId) >> 22n) % 6n;
	} catch {
		index = 0n;
	}
	return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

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
};

type OAuthRequestOptions = {
	fetcher?: Fetcher;
	apiBase?: string;
};

export async function exchangeCode(config: OAuthConfig, code: string, options: OAuthRequestOptions = {}): Promise<TokenResult> {
	const fetcher = options.fetcher ?? fetch;
	const apiBase = options.apiBase ?? config.apiBase ?? DISCORD_API_BASE;
	const response = await fetcher.call(globalThis, `${apiBase}${Routes.oauth2TokenExchange()}`, {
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
	return { accessToken: body.access_token };
}

export async function fetchUser(accessToken: string, options: OAuthRequestOptions = {}): Promise<DiscordUser> {
	const fetcher = options.fetcher ?? fetch;
	const apiBase = options.apiBase ?? DISCORD_API_BASE;
	const response = await fetcher.call(globalThis, `${apiBase}${Routes.user()}`, {
		headers: { Authorization: `Bearer ${accessToken}` },
	});
	if (!response.ok) throw new OAuthError(`user fetch failed: ${response.status}`, response.status);
	const body = (await response.json()) as { id: string; username: string; global_name?: string | null; avatar?: string | null };
	return { id: body.id, username: body.username, globalName: body.global_name ?? null, avatar: body.avatar ?? null };
}
