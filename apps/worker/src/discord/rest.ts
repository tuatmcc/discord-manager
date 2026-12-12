import { Routes } from 'discord-api-types/v10';
import type {
	APIGuildMember,
	APIRole,
	APIUser,
	RESTAPIPartialCurrentUserGuild,
	RESTGetAPIGuildChannelsResult,
	RESTPatchAPIWebhookWithTokenMessageJSONBody,
	RESTPatchAPIWebhookWithTokenMessageResult,
} from 'discord-api-types/v10';

export const DISCORD_API_BASE = 'https://discord.com/api/v10';

export class DiscordApiError extends Error {
	constructor(
		readonly status: number,
		readonly path: string,
		readonly body: string,
	) {
		super(`discord api ${status} ${path}: ${body.slice(0, 500)}`);
		this.name = 'DiscordApiError';
	}
}

type RestOptions = {
	token: string;
	/** ローカルの偽 Discord API に向けるための差し替え口。既定は本物の Discord。 */
	apiBase?: string;
	fetcher?: typeof fetch;
	sleep?: (ms: number) => Promise<void>;
	/** 429 を含めた最大試行回数。 */
	maxAttempts?: number;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * 最小限の Discord REST クライアント。
 *
 * - レート制限の詳細はエンドポイントごとに異なるため、`X-RateLimit-*` ヘッダを読む前提で組む（今は 429 の retry_after だけ見ている）
 * - ロール付与のようなギルド単位の書き込みは、呼び出し側で直列化する（GuildAgent 経由にする）
 */
export class DiscordRest {
	readonly #token: string;
	readonly #apiBase: string;
	readonly #fetcher: typeof fetch;
	readonly #sleep: (ms: number) => Promise<void>;
	readonly #maxAttempts: number;

	constructor(options: RestOptions) {
		this.#token = options.token;
		this.#apiBase = options.apiBase ?? DISCORD_API_BASE;
		this.#fetcher = options.fetcher ?? fetch;
		this.#sleep = options.sleep ?? defaultSleep;
		this.#maxAttempts = options.maxAttempts ?? 3;
	}

	async request<T>(method: string, path: string, body?: unknown): Promise<T> {
		for (let attempt = 1; attempt <= this.#maxAttempts; attempt += 1) {
			// `this.#fetcher(...)` で呼ぶと `this` が DiscordRest になり、workerd の fetch が
			// "Illegal invocation" で落ちる。グローバルに束縛して呼ぶ。
			const response = await this.#fetcher.call(globalThis, `${this.#apiBase}${path}`, {
				method,
				headers: {
					Authorization: `Bot ${this.#token}`,
					'Content-Type': 'application/json',
				},
				body: body === undefined ? undefined : JSON.stringify(body),
			});

			if (response.status === 429) {
				const body = await response.text();
				let retryAfter: number;
				try {
					retryAfter = Number((JSON.parse(body) as { retry_after?: unknown }).retry_after);
				} catch {
					throw new DiscordApiError(429, path, `retry_after を読めない: ${body.slice(0, 200)}`);
				}
				if (!Number.isFinite(retryAfter) || retryAfter <= 0) {
					throw new DiscordApiError(429, path, `retry_after が不正: ${body.slice(0, 200)}`);
				}
				await this.#sleep(Math.ceil(retryAfter * 1000));
				continue;
			}
			if (!response.ok) {
				throw new DiscordApiError(response.status, path, await response.text());
			}
			if (response.status === 204) return undefined as T;
			return (await response.json()) as T;
		}
		throw new DiscordApiError(429, path, 'rate limited');
	}

	editOriginalInteractionResponse(
		applicationId: string,
		interactionToken: string,
		payload: RESTPatchAPIWebhookWithTokenMessageJSONBody,
	): Promise<RESTPatchAPIWebhookWithTokenMessageResult> {
		return this.request('PATCH', Routes.webhookMessage(applicationId, interactionToken, '@original'), payload);
	}

	addMemberRole(guildId: string, userId: string, roleId: string): Promise<void> {
		return this.request('PUT', Routes.guildMemberRole(guildId, userId, roleId));
	}

	removeMemberRole(guildId: string, userId: string, roleId: string): Promise<void> {
		return this.request('DELETE', Routes.guildMemberRole(guildId, userId, roleId));
	}

	getMember(guildId: string, userId: string): Promise<APIGuildMember> {
		return this.request('GET', Routes.guildMember(guildId, userId));
	}

	/**
	 * bot 自身のギルドメンバー。付いているロールから、付与できる上限を調べるのに使う。
	 *
	 * bot トークンでは `GET /users/@me/guilds/{id}/member` は 403（code 20001）になる。
	 * `/users/@me` で bot のユーザー ID を引いてから、メンバーを取る。
	 */
	async getCurrentUserGuildMember(guildId: string): Promise<APIGuildMember> {
		const me = await this.request<APIUser>('GET', Routes.user());
		return this.request('GET', Routes.guildMember(guildId, me.id));
	}

	/** ギルドのロール一覧（@everyone を含む）。ページングは無く、1リクエストで全部返る。 */
	getGuildRoles(guildId: string): Promise<APIRole[]> {
		return this.request('GET', Routes.guildRoles(guildId));
	}

	/** ギルドのチャンネル一覧。ページングは無く、1リクエストで全部返る。 */
	getGuildChannels(guildId: string): Promise<RESTGetAPIGuildChannelsResult> {
		return this.request('GET', Routes.guildChannels(guildId));
	}

	/** bot が見えているギルド。200件ずつ `after` でページングする。 */
	async getCurrentUserGuilds(): Promise<{ id: string; name: string; icon: string | null }[]> {
		const guilds: { id: string; name: string; icon: string | null }[] = [];
		const limit = 200;
		for (let page = 0; page < 20; page += 1) {
			const query = new URLSearchParams({ limit: String(limit) });
			const after = guilds.at(-1)?.id;
			if (after !== undefined) query.set('after', after);

			const body = await this.request<RESTAPIPartialCurrentUserGuild[]>('GET', `${Routes.userGuilds()}?${query.toString()}`);
			if (!Array.isArray(body)) throw new DiscordApiError(502, Routes.userGuilds(), 'guilds fetch returned a non-array body');
			for (const guild of body) {
				if (typeof guild.id !== 'string') continue;
				guilds.push({ id: guild.id, name: guild.name, icon: guild.icon ?? null });
			}
			if (body.length < limit) break;
		}
		return guilds;
	}

	/** DM チャンネルを開く（既にあれば使い回される）。 */
	createDM(userId: string): Promise<{ id: string }> {
		return this.request('POST', Routes.userChannels(), { recipient_id: userId });
	}

	sendMessage(channelId: string, body: unknown): Promise<{ id: string }> {
		return this.request('POST', Routes.channelMessages(channelId), body);
	}
}

type RestEnv = {
	DISCORD_BOT_TOKEN: string;
	DISCORD_API_BASE?: string;
};

/** 本番は Discord、ローカルは `.dev.vars` の `DISCORD_API_BASE` で偽サーバーに向けられる。 */
export function discordRestFor(env: RestEnv): DiscordRest {
	return new DiscordRest({ token: env.DISCORD_BOT_TOKEN, apiBase: env.DISCORD_API_BASE || DISCORD_API_BASE });
}
