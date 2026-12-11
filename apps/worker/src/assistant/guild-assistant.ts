import { DurableObject } from 'cloudflare:workers';
import { createModels } from '@earendil-works/pi-ai/models';
import { createRegistry, Harness } from '@earendil-works/pi-durable';
import { PiHarness } from 'agents/harness/pi';
import { Lifecycle } from 'agents/lifecycle';
import { createAI } from 'agents/models/pi-ai';
import { truncate } from '../discord/components';
import { logError } from '../errors';
import { parseAssistantName, type AssistantIdentity } from './client';
import { createActionExecutor } from './executor';
import { failureReply, failureText, unansweredReply } from './failure';
import {
	ASSISTANT_MAX_MESSAGE_LENGTH,
	ASSISTANT_MAX_TURNS,
	type AssistantActionRecord,
	type AssistantAskResult,
	type AssistantReply,
} from './protocol';
import { createAssistantExtension } from './tools';

/**
 * 台帳の GuildAgent とは別の DO。Agents SDK の Lifecycle が alarm を使うので、
 * role_queue の alarm を持つ GuildAgent に同居させない。
 */
export class GuildAssistant extends DurableObject<Env> {
	private running = false;
	private actions: AssistantActionRecord[] = [];
	private readonly identity: AssistantIdentity;

	private readonly executeAction = createActionExecutor({ env: this.env });

	readonly ai = createAI({ binding: this.env.AI });
	readonly registry = createRegistry();

	readonly harness = new PiHarness({
		harness: ({ storage, context, instrument }) => {
			const models = createModels();
			models.setProvider(this.ai.provider);
			return Harness.open(storage, instrument({ models, registry: this.registry }), context);
		},
		defaults: { model: this.ai(this.env.ASSISTANT_MODEL), thinkingLevel: 'low', maxTurns: ASSISTANT_MAX_TURNS },
	});

	readonly lifecycle = Lifecycle.install(this).use(this.harness);

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		const identity = parseAssistantName(ctx.id.name);
		if (identity === null) throw new Error(`invalid assistant durable object name: ${ctx.id.name}`);
		this.identity = identity;
		this.registry.install(
			createAssistantExtension({
				identity: this.identity,
				actions: () => this.actions,
				execute: this.executeAction,
			}),
		);
	}

	/** 同じ actor の DO で同時に走らせるのは1リクエストだけ。 */
	async ask(message: string): Promise<AssistantAskResult> {
		if (message.length === 0 || message.length > ASSISTANT_MAX_MESSAGE_LENGTH) {
			throw new Error(`message must be 1-${ASSISTANT_MAX_MESSAGE_LENGTH} characters`);
		}
		if (this.running) return { busy: true };

		const actions: AssistantActionRecord[] = [];
		this.actions = actions;
		this.running = true;
		try {
			try {
				await this.harness.session().setModel(this.ai(this.env.ASSISTANT_MODEL));
			} catch (error) {
				const failure = failureReply('model_error', failureText(error));
				if (failure.errorMessage !== undefined) {
					logError('assistant: set model failed', failure.errorMessage, { model: this.env.ASSISTANT_MODEL });
				}
				return { reply: truncate(failure.text), actions } satisfies AssistantReply;
			}
			const answer = await this.harness.prompt(message);
			if (answer.status === 'done') return { reply: truncate(answer.text ?? ''), actions } satisfies AssistantReply;
			const failure = unansweredReply(answer.reason ?? answer.status, answer.messages);
			if (failure.errorMessage !== undefined) {
				logError('assistant: provider error', failure.errorMessage, {
					status: answer.status,
					reason: answer.reason,
					model: this.env.ASSISTANT_MODEL,
				});
			}
			return { reply: truncate(failure.text), actions } satisfies AssistantReply;
		} finally {
			this.running = false;
			this.actions = [];
		}
	}
}
