import type { APIInteractionGuildMember, APIUser } from 'discord-api-types/v10';
import { DiscordRest } from '../discord/rest';
import { PONG, deferredResponseFor, isPing, isSupportedInteraction, readInteraction, type SupportedInteraction } from '../discord/protocol';
import { container, text, v2Message, type Component } from '../discord/components';
import { getGuildAgent } from '../agent/client';
import { verifyDiscordRequest } from '../discord/verify';
import { dispatch } from './dispatch';
import { InteractionResolutionError, resolveInteraction } from './resolve';
import type { Actor } from '../actions/types';

const ADMINISTRATOR = 1n << 3n;

function invokeUser(interaction: SupportedInteraction): APIUser | undefined {
	return interaction.member?.user ?? interaction.user;
}

function permissionsOf(interaction: SupportedInteraction): string | undefined {
	// member はギルド内の interaction にだけ付く。DM では管理者判定しない。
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

function guildIdOf(interaction: SupportedInteraction, fallback: string): string {
	return interaction.guild_id ?? fallback;
}

function errorComponents(error: unknown): Component[] {
	const message = error instanceof Error ? error.message : String(error);
	return [container([text(`処理に失敗した。\n\`${message}\``)])];
}

async function processInteraction(env: Env, interaction: SupportedInteraction): Promise<void> {
	const rest = new DiscordRest({ token: env.DISCORD_BOT_TOKEN });
	const guildId = guildIdOf(interaction, env.DISCORD_GUILD_ID);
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

	let payload: unknown;
	try {
		payload = JSON.parse(verified.body);
	} catch {
		return new Response('invalid JSON', { status: 400 });
	}

	// PING は interaction の形を通す前で返す（署名検証だけで十分）。
	if (isPing(payload)) {
		return Response.json(PONG);
	}

	const interaction = readInteraction(payload);
	if (!interaction || !isSupportedInteraction(interaction)) {
		return new Response('invalid interaction payload', { status: 400 });
	}

	// Discord は3秒以内の初回応答を要求する。DO も REST も待たずに先に ACK を返し、
	// 残りは 15 分有効な interaction token に対する edit で返す。
	ctx.waitUntil(
		processInteraction(env, interaction).catch((error: unknown) => {
			console.error('processInteraction failed', { interactionId: interaction.id, error: String(error) });
		}),
	);
	return Response.json(deferredResponseFor(interaction));
}
