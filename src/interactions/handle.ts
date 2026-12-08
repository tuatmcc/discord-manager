import { DiscordRest } from '../discord/rest';
import { InteractionSchema, InteractionType, deferredResponseFor, type Interaction } from '../discord/protocol';
import { container, text, v2Message, type Component } from '../discord/components';
import type { Env } from '../env';
import { getGuildAgent } from '../agent/client';
import { verifyDiscordRequest } from '../discord/verify';
import { dispatch } from './dispatch';
import { InteractionResolutionError, resolveInteraction } from './resolve';
import type { Actor } from '../actions/types';

const ADMINISTRATOR = 1n << 3n;

function toActor(interaction: Interaction): Actor {
	const user = interaction.member?.user ?? interaction.user;
	if (!user) throw new InteractionResolutionError('interaction に user がない');
	const permissions = interaction.member?.permissions;
	const isAdmin = permissions === undefined ? false : (BigInt(permissions) & ADMINISTRATOR) === ADMINISTRATOR;
	return { id: user.id, name: user.global_name ?? user.username, isAdmin };
}

function errorComponents(error: unknown): Component[] {
	const message = error instanceof Error ? error.message : String(error);
	return [container([text(`処理に失敗した。\n\`${message}\``)])];
}

async function processInteraction(env: Env, interaction: Interaction): Promise<void> {
	const rest = new DiscordRest({ token: env.DISCORD_BOT_TOKEN });
	const guildId = interaction.guild_id ?? env.DISCORD_GUILD_ID;
	const ledger = getGuildAgent(env, guildId);

	let components: Component[];
	try {
		const resolved = resolveInteraction(interaction);
		const reply = await dispatch({ env, guildId, actor: toActor(interaction), resolved, ledger, rest });
		components = reply.components;
	} catch (error) {
		console.error('interaction failed', { interactionId: interaction.id, error: String(error) });
		components = errorComponents(error);
	}

	// defer 応答は ephemeral で返しているので、edit 側にも ephemeral を付ける。
	// 非 ephemeral なメッセージ（チャンネルに流した投票など）を編集する導線を作る場合はここを分ける。
	await rest.editOriginalInteractionResponse(interaction.application_id, interaction.token, v2Message(components, { ephemeral: true }));
}

export async function handleInteractionRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
	const verified = await verifyDiscordRequest(request, env.DISCORD_PUBLIC_KEY);
	if (!verified.ok) {
		return new Response('invalid request signature', { status: 401 });
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(verified.body);
	} catch {
		return new Response('invalid JSON', { status: 400 });
	}

	// PING はスキーマを通す前で返す（署名検証だけで十分）。
	if (typeof parsed === 'object' && parsed !== null && (parsed as { type?: unknown }).type === InteractionType.Ping) {
		return Response.json({ type: 1 });
	}

	const result = InteractionSchema.safeParse(parsed);
	if (!result.success) {
		return new Response('invalid interaction payload', { status: 400 });
	}
	const interaction: Interaction = result.data;

	// Discord は3秒以内の初回応答を要求する。DO も REST も待たずに先に ACK を返し、
	// 残りは 15 分有効な interaction token に対する edit で返す。
	ctx.waitUntil(
		processInteraction(env, interaction).catch((error: unknown) => {
			console.error('processInteraction failed', { interactionId: interaction.id, error: String(error) });
		}),
	);
	return Response.json(deferredResponseFor(interaction));
}
