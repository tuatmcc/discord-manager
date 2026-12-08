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
import type { Actor } from '../actions/types';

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

async function processInteraction(env: Env, interaction: SupportedInteraction): Promise<void> {
	const rest = new DiscordRest({ token: env.DISCORD_BOT_TOKEN });
	const guildId = interaction.guild_id ?? env.DISCORD_GUILD_ID;
	const ledger = getGuildAgent(env, guildId);
	// どこで止まったかを本番ログで追えるようにする
	const stage = (name: string, extra: Record<string, unknown> = {}) =>
		console.log('stage', name, { interactionId: interaction.id, ...extra });

	stage('start', { type: interaction.type, guildId });

	let components: Component[];
	let actionId: string;
	try {
		const resolved = resolveInteraction(interaction);
		actionId = resolved.kind === 'action' ? resolved.actionId : `${resolved.verb}:${resolved.pendingId}`;
		stage('resolved', { actionId });

		const reply = await dispatch({ env, guildId, actor: toActor(interaction), resolved, ledger, rest });
		components = reply.components;
		stage('action-ok', { actionId });
	} catch (error) {
		console.error('interaction failed', { interactionId: interaction.id, error: String(error) });
		components = errorComponents(error);
	}

	// defer 応答は ephemeral で返しているので、edit 側にも ephemeral を付ける。
	try {
		stage('edit-start', { components: components.length });
		await rest.editOriginalInteractionResponse(interaction.application_id, interaction.token, v2Message(components, { ephemeral: true }));
		stage('edit-ok');
	} catch (error) {
		console.error('edit with components v2 failed', { interactionId: interaction.id, error: String(error) });
		// Components v2 が拒否される状況でも、素のテキストで応答だけは返す
		await rest.editOriginalInteractionResponse(interaction.application_id, interaction.token, {
			content: plainText(components) || '処理に失敗した。',
			flags: MessageFlags.Ephemeral,
		});
		stage('edit-ok-plain');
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

	// Discord は3秒以内の初回応答を要求する。DO も REST も待たずに先に ACK を返す。
	c.executionCtx.waitUntil(
		processInteraction(c.env, interaction).catch((error: unknown) => {
			console.error('processInteraction failed', { interactionId: interaction.id, error: String(error) });
		}),
	);
	return c.json(deferredResponseFor(interaction));
});
