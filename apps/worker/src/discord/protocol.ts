import { InteractionResponseType, InteractionType, MessageFlags } from 'discord-api-types/v10';
import type {
	APIApplicationCommandInteraction,
	APIInteraction,
	APIInteractionResponseDeferredChannelMessageWithSource,
	APIInteractionResponseDeferredMessageUpdate,
	APIInteractionResponsePong,
	APIMessageComponentInteraction,
	APIModalSubmitInteraction,
} from 'discord-api-types/v10';

/** この bot が扱う interaction。それ以外（autocomplete など）は受け付けない。 */
export type SupportedInteraction = APIApplicationCommandInteraction | APIMessageComponentInteraction | APIModalSubmitInteraction;

export const PONG: APIInteractionResponsePong = { type: InteractionResponseType.Pong };

export function isPing(payload: unknown): boolean {
	return typeof payload === 'object' && payload !== null && (payload as { type?: unknown }).type === InteractionType.Ping;
}

/**
 * 署名検証済みの body を interaction として読む。
 *
 * 中身は Discord が作ったものなので形は信頼できる。ここで確認するのは
 * 「interaction として扱うのに必要なフィールドがあるか」だけ。
 */
export function readInteraction(payload: unknown): APIInteraction | null {
	if (typeof payload !== 'object' || payload === null) return null;
	const record = payload as Record<string, unknown>;
	if (typeof record.id !== 'string') return null;
	if (typeof record.application_id !== 'string') return null;
	if (typeof record.token !== 'string') return null;
	if (typeof record.type !== 'number') return null;
	return payload as APIInteraction;
}

export function isSupportedInteraction(interaction: APIInteraction): interaction is SupportedInteraction {
	switch (interaction.type) {
		case InteractionType.ApplicationCommand:
		case InteractionType.MessageComponent:
		case InteractionType.ModalSubmit:
			return true;
		default:
			return false;
	}
}

/** 3秒以内に返す ACK。処理本体は interaction token に対する edit で返す。 */
export function deferredResponseFor(
	interaction: SupportedInteraction,
): APIInteractionResponseDeferredChannelMessageWithSource | APIInteractionResponseDeferredMessageUpdate {
	if (interaction.type === InteractionType.MessageComponent) {
		// 既存メッセージを後から edit する。ユーザーにはローディングを出さない。
		return { type: InteractionResponseType.DeferredMessageUpdate };
	}
	// DM は ephemeral が使えない（元から本人しか見えない）。ギルド内だけ ephemeral にする。
	if (interaction.guild_id === undefined) {
		return { type: InteractionResponseType.DeferredChannelMessageWithSource };
	}
	// スラッシュコマンド / モーダル送信は ephemeral で受ける。
	return { type: InteractionResponseType.DeferredChannelMessageWithSource, data: { flags: MessageFlags.Ephemeral } };
}
