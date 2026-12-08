import { z } from 'zod';

export const InteractionType = {
	Ping: 1,
	ApplicationCommand: 2,
	MessageComponent: 3,
	Autocomplete: 4,
	ModalSubmit: 5,
} as const;

export const InteractionResponseType = {
	Pong: 1,
	ChannelMessageWithSource: 4,
	DeferredChannelMessageWithSource: 5,
	DeferredUpdateMessage: 6,
} as const;

export const MessageFlags = {
	Ephemeral: 1 << 6,
	/** Components v2。これを付けたメッセージは content / embeds が使えず、後から外せない。 */
	IsComponentsV2: 1 << 15,
} as const;

export const ApplicationCommandOptionType = {
	SubCommand: 1,
	SubCommandGroup: 2,
	String: 3,
	Integer: 4,
	Boolean: 5,
	User: 6,
	Channel: 7,
	Role: 8,
} as const;

const UserSchema = z.object({
	id: z.string(),
	username: z.string(),
	global_name: z.string().nullish(),
});

export const InteractionSchema = z.object({
	id: z.string(),
	application_id: z.string(),
	type: z.number().int(),
	token: z.string(),
	guild_id: z.string().optional(),
	channel_id: z.string().optional(),
	member: z
		.object({
			user: UserSchema,
			permissions: z.string().optional(),
			roles: z.array(z.string()).default([]),
		})
		.optional(),
	user: UserSchema.optional(),
	data: z.record(z.string(), z.unknown()).optional(),
});

export type Interaction = z.infer<typeof InteractionSchema>;
export type InteractionUser = z.infer<typeof UserSchema>;

/** interaction の種類ごとに、3秒以内に返す ACK。 */
export function deferredResponseFor(interaction: Interaction): { type: number; data?: unknown } {
	if (interaction.type === InteractionType.MessageComponent) {
		// 既存メッセージを後から edit する。ユーザーにはローディングを出さない。
		return { type: InteractionResponseType.DeferredUpdateMessage };
	}
	// スラッシュコマンド / モーダル送信はとりあえず ephemeral で受ける。
	return { type: InteractionResponseType.DeferredChannelMessageWithSource, data: { flags: MessageFlags.Ephemeral } };
}
