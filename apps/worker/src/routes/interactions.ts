import { Hono } from 'hono';
import { MessageFlags } from 'discord-api-types/v10';
import type { APIInteractionGuildMember, APIUser } from 'discord-api-types/v10';
import { DiscordRest } from '../discord/rest';
import { PONG, deferredResponseFor, isPing, isSupportedInteraction, readInteraction, type SupportedInteraction } from '../discord/protocol';
import { container, plainText, text, v2Message, type Component } from '../discord/components';
import { getGuildAgent } from '../agent/client';
import { verifyDiscordSignature } from '../discord/verify';
import { dispatch } from '../interactions/dispatch';
import { InteractionResolutionError, resolveInteraction } from '../interactions/resolve';
import { getAction } from '../actions/registry';
import { modalValues } from '../interactions/modal';
import type { Actor, Reply } from '../actions/types';
import { InteractionResponseType, InteractionType } from 'discord-api-types/v10';

const ADMINISTRATOR = 1n << 3n;

export const interactions = new Hono<{ Bindings: Env }>();

function invokeUser(interaction: SupportedInteraction): APIUser | undefined {
	return interaction.member?.user ?? interaction.user;
}

function permissionsOf(interaction: SupportedInteraction): string | undefined {
	const member = interaction.member as APIInteractionGuildMember | undefined;
	return member?.permissions;
}

function toActor(interaction: SupportedInteraction): Actor {
	const user = invokeUser(interaction);
	if (!user) throw new InteractionResolutionError('interaction に user がない');
	const permissions = permissionsOf(interaction);
	const isAdmin = permissions === undefined ? false : (BigInt(permissions) & ADMINISTRATOR) === ADMINISTRATOR;
	return { id: user.id, name: user.global_name ?? user.username, isAdmin };
}

function errorComponents(error: unknown): Component[] {
	const message = error instanceof Error ? error.message : String(error);
	return [container([text(`処理に失敗した。\n\`${message}\``)])];
}

async function processInteraction(env: Env, interaction: SupportedInteraction, origin: string): Promise<void> {
	const rest = new DiscordRest({ token: env.DISCORD_BOT_TOKEN });
	const guildId = interaction.guild_id ?? env.DISCORD_GUILD_ID;
	const ledger = getGuildAgent(env, guildId);
	// どこで止まったかを本番ログで追えるようにする
	const stage = (name: string, extra: Record<string, unknown> = {}) =>
		console.log('stage', name, { interactionId: interaction.id, ...extra });

	stage('start', { type: interaction.type, guildId });

	let components: Component[];
	let actionId = 'unknown';
	try {
		let resolved = resolveInteraction(interaction);
		// モーダル送信は `data.components` に値が入っているので、action の入力に開いて足す。
		if (resolved.kind === 'action' && interaction.type === InteractionType.ModalSubmit) {
			resolved = { ...resolved, input: { ...modalValues(interaction), ...resolved.input } };
		}
		actionId = resolved.kind === 'action' ? resolved.actionId : `${resolved.verb}:${resolved.pendingId}`;
		stage('resolved', { actionId });

		const reply = await dispatch({ env, guildId, origin, actor: toActor(interaction), resolved, ledger, rest });
		// modal は defer 後に返せないので、ここに来たら素のテキストに落とす。
		components = reply.kind === 'reply' ? reply.components : [container([text('モーダルはこの経路では開けない。')])];
		stage('action-ok', { actionId });
	} catch (error) {
		console.error('interaction failed', { interactionId: interaction.id, error: String(error) });
		components = errorComponents(error);
	}

	// defer 応答は ephemeral で返しているので、edit 側にも ephemeral を付ける（DM は除く）。
	const ephemeral = interaction.guild_id !== undefined;
	try {
		stage('edit-start', { components: components.length });
		await rest.editOriginalInteractionResponse(interaction.application_id, interaction.token, v2Message(components, { ephemeral }));
		stage('edit-ok');
	} catch (error) {
		console.error('edit with components v2 failed', { interactionId: interaction.id, error: String(error) });
		// Components v2 が拒否される状況でも、素のテキストで応答だけは返す
		await rest.editOriginalInteractionResponse(interaction.application_id, interaction.token, {
			content: plainText(components) || '処理に失敗した。',
			...(ephemeral ? { flags: MessageFlags.Ephemeral } : {}),
		});
		stage('edit-ok-plain');
	}
}

/** DM でも答えてよい interaction（4月の進級確認）か。 */
function isPromotionInteraction(interaction: SupportedInteraction): boolean {
	try {
		const resolved = resolveInteraction(interaction);
		return resolved.kind === 'action' && resolved.actionId.startsWith('promotion.');
	} catch {
		return false;
	}
}

/** コマンド / ボタンの action がモーダル応答を宣言していたら、その actionId を返す。 */
function peekModalAction(interaction: SupportedInteraction): string | null {
	// モーダル送信の応答でもう1枚のモーダルは開けない（Discord の制約）ので、コマンドとボタンだけ。
	if (interaction.type !== InteractionType.ApplicationCommand && interaction.type !== InteractionType.MessageComponent) return null;
	try {
		const resolved = resolveInteraction(interaction);
		if (resolved.kind !== 'action') return null;
		const action = getAction(resolved.actionId);
		return action?.response === 'modal' ? resolved.actionId : null;
	} catch {
		return null;
	}
}

/**
 * モーダルを返す。モーダルを返せない結果（権限不足・入力不正など）なら null を返し、
 * 呼び出し側が通常の defer 経路に流す。
 */
async function answerWithModal(
	env: Env,
	interaction: SupportedInteraction,
	actionId: string,
	origin: string,
): Promise<
	| { type: InteractionResponseType.Modal; data: NonNullable<Extract<Reply, { kind: 'modal' }>['modal']> }
	| { type: InteractionResponseType.ChannelMessageWithSource; data: unknown }
	| null
> {
	const rest = new DiscordRest({ token: env.DISCORD_BOT_TOKEN });
	const guildId = interaction.guild_id ?? env.DISCORD_GUILD_ID;
	const ledger = getGuildAgent(env, guildId);
	const resolved = resolveInteraction(interaction);
	try {
		const reply = await dispatch({ env, guildId, origin, actor: toActor(interaction), resolved, ledger, rest });
		console.log('stage', 'modal-answer', { interactionId: interaction.id, actionId, kind: reply.kind });
		if (reply.kind === 'modal') {
			return { type: InteractionResponseType.Modal, data: reply.modal };
		}
		// モーダルの代わりに説明を返す（例: すでに登録済み）。
		return {
			type: InteractionResponseType.ChannelMessageWithSource,
			data: v2Message(reply.components, { ephemeral: interaction.guild_id !== undefined }),
		};
	} catch (error) {
		console.error('modal answer failed', { interactionId: interaction.id, error: String(error) });
		return {
			type: InteractionResponseType.ChannelMessageWithSource,
			data: v2Message(errorComponents(error), { ephemeral: interaction.guild_id !== undefined }),
		};
	}
}

interactions.post('/', async (c) => {
	// 署名は必ず「生のボディ」で検証する。ここを c.req.json() にすると署名が合わなくなる。
	const rawBody = await c.req.text();
	const verified = await verifyDiscordSignature(
		rawBody,
		{
			signature: c.req.header('X-Signature-Ed25519') ?? null,
			timestamp: c.req.header('X-Signature-Timestamp') ?? null,
		},
		c.env.DISCORD_PUBLIC_KEY,
	);
	if (!verified) {
		return c.text('invalid request signature', 401);
	}

	let payload: unknown;
	try {
		payload = JSON.parse(rawBody);
	} catch {
		return c.text('invalid JSON', 400);
	}

	// PING は interaction の形を通す前で返す（署名検証だけで十分）。
	if (isPing(payload)) {
		return c.json(PONG);
	}

	const interaction = readInteraction(payload);
	if (!interaction || !isSupportedInteraction(interaction)) {
		return c.text('invalid interaction payload', 400);
	}

	// DM ではギルドの台帳もロールも扱えない。ただし進級確認は DM で答えるので通す。
	if (!interaction.guild_id && !isPromotionInteraction(interaction)) {
		return c.json({
			type: InteractionResponseType.ChannelMessageWithSource,
			data: v2Message([container([text('この操作は MCC サーバー内で実行してくれ（DM では使えない）。')])]),
		});
	}

	// モーダルを開く action は defer できない（defer 後はモーダルを返せない）ので、
	// ACK の前に実行して、そのまま type 9 を返す。この action は I/O を持たない前提。
	const peeked = peekModalAction(interaction);
	if (peeked) {
		const answer = await answerWithModal(c.env, interaction, peeked, new URL(c.req.url).origin);
		if (answer) return c.json(answer);
	}

	// Discord は3秒以内の初回応答を要求する。DO も REST も待たずに先に ACK を返す。
	c.executionCtx.waitUntil(
		processInteraction(c.env, interaction, new URL(c.req.url).origin).catch((error: unknown) => {
			console.error('processInteraction failed', { interactionId: interaction.id, error: String(error) });
		}),
	);
	return c.json(deferredResponseFor(interaction));
});
