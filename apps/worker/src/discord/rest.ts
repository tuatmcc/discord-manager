import { Routes } from 'discord-api-types/v10';
import type {
	APIGuild,
	APIGuildMember,
	APIRole,
	APIUser,
	RESTGetAPIChannelMessageReactionUsersQuery,
	RESTGetAPIChannelMessageReactionUsersResult,
	RESTGetAPIChannelMessageResult,
	RESTGetAPIChannelMessagesQuery,
	RESTGetAPIChannelMessagesResult,
	RESTGetAPIGuildChannelsResult,
	RESTPatchAPIWebhookWithTokenMessageJSONBody,
	RESTPatchAPIWebhookWithTokenMessageResult,
} from 'discord-api-types/v10';
import { DISCORD_API_BASE, discordApiBaseFor } from './api-base';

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
	guildId: string;
	apiBase?: string;
	fetcher?: typeof fetch;
	sleep?: (ms: number) => Promise<void>;
	maxAttempts?: number;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** ロール付与のようなサーバー単位の書き込みは、呼び出し側で直列化する（Store 経由にする）。 */
export class DiscordRest {
	readonly guildId: string;
	readonly #token: string;
	readonly #apiBase: string;
	readonly #fetcher: typeof fetch;
	readonly #sleep: (ms: number) => Promise<void>;
	readonly #maxAttempts: number;

	constructor(options: RestOptions) {
		this.guildId = options.guildId;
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

	addMemberRole(userId: string, roleId: string): Promise<void> {
		return this.request('PUT', Routes.guildMemberRole(this.guildId, userId, roleId));
	}

	removeMemberRole(userId: string, roleId: string): Promise<void> {
		return this.request('DELETE', Routes.guildMemberRole(this.guildId, userId, roleId));
	}

	getMember(userId: string): Promise<APIGuildMember> {
		return this.request('GET', Routes.guildMember(this.guildId, userId));
	}

	/**
	 * bot トークンでは `GET /users/@me/guilds/{id}/member` は 403（code 20001）になる。
	 * `/users/@me` で bot のユーザー ID を引いてから、メンバーを取る。
	 */
	async getCurrentUserGuildMember(): Promise<APIGuildMember> {
		const me = await this.request<APIUser>('GET', Routes.user());
		return this.request('GET', Routes.guildMember(this.guildId, me.id));
	}

	getGuild(): Promise<APIGuild> {
		return this.request('GET', Routes.guild(this.guildId));
	}

	/** サーバーのロール一覧（@everyone を含む）。ページングは無く、1リクエストで全部返る。 */
	getGuildRoles(): Promise<APIRole[]> {
		return this.request('GET', Routes.guildRoles(this.guildId));
	}

	/** サーバーのチャンネル一覧。ページングは無く、1リクエストで全部返る。 */
	getGuildChannels(): Promise<RESTGetAPIGuildChannelsResult> {
		return this.request('GET', Routes.guildChannels(this.guildId));
	}

	getChannelMessages(channelId: string, query: RESTGetAPIChannelMessagesQuery = {}): Promise<RESTGetAPIChannelMessagesResult> {
		const params = new URLSearchParams();
		if (query.limit !== undefined) params.set('limit', String(query.limit));
		if (query.before !== undefined) params.set('before', query.before);
		if (query.after !== undefined) params.set('after', query.after);
		if (query.around !== undefined) params.set('around', query.around);
		const search = params.toString();
		return this.request('GET', `${Routes.channelMessages(channelId)}${search === '' ? '' : `?${search}`}`);
	}

	getChannelMessage(channelId: string, messageId: string): Promise<RESTGetAPIChannelMessageResult> {
		return this.request('GET', Routes.channelMessage(channelId, messageId));
	}

	getChannelMessageReactionUsers(
		channelId: string,
		messageId: string,
		emoji: string,
		query: RESTGetAPIChannelMessageReactionUsersQuery = {},
	): Promise<RESTGetAPIChannelMessageReactionUsersResult> {
		const params = new URLSearchParams();
		if (query.type !== undefined) params.set('type', String(query.type));
		if (query.after !== undefined) params.set('after', query.after);
		if (query.limit !== undefined) params.set('limit', String(query.limit));
		const search = params.toString();
		const path = Routes.channelMessageReaction(channelId, messageId, encodeURIComponent(emoji));
		return this.request('GET', `${path}${search === '' ? '' : `?${search}`}`);
	}

	/** DM チャンネルを開く（既にあれば使い回される）。 */
	createDM(userId: string): Promise<{ id: string }> {
		return this.request('POST', Routes.userChannels(), { recipient_id: userId });
	}

	sendMessage(channelId: string, body: unknown): Promise<{ id: string }> {
		return this.request('POST', Routes.channelMessages(channelId), body);
	}

	editMessage(channelId: string, messageId: string, body: unknown): Promise<{ id: string }> {
		return this.request('PATCH', Routes.channelMessage(channelId, messageId), body);
	}
}

type RestEnv = {
	DISCORD_BOT_TOKEN: string;
	DISCORD_GUILD_ID: string;
	DISCORD_API_BASE?: string;
};

export function discordRestFor(env: RestEnv): DiscordRest {
	return new DiscordRest({
		token: env.DISCORD_BOT_TOKEN,
		guildId: env.DISCORD_GUILD_ID,
		apiBase: discordApiBaseFor(env),
	});
}
