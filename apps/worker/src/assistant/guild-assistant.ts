import { DurableObject } from 'cloudflare:workers';
import { createModels } from '@earendil-works/pi-ai/models';
import { createRegistry, Harness } from '@earendil-works/pi-durable';
import { PiHarness } from 'agents/harness/pi';
import { Lifecycle } from 'agents/lifecycle';
import { createAI } from 'agents/models/pi-ai';
import type { Actor } from '../actions/types';
import { truncate } from '../discord/components';
import { createActionExecutor } from './executor';
import type { AssistantAskResult, AssistantReply } from './protocol';
import { createAssistantExtension, type AssistantToolRun } from './tools';

const MAX_MESSAGE_LENGTH = 2000;

export type AssistantRequest = {
	guildId: string;
	message: string;
	actor: Actor;
};

/**
 * 台帳の GuildAgent とは別の DO。Agents SDK の Lifecycle が alarm を使うので、
 * role_queue の alarm を持つ GuildAgent に同居させない。
 */
export class GuildAssistant extends DurableObject<Env> {
	private active: AssistantToolRun | null = null;

	private readonly executeAction = createActionExecutor({ env: this.env });

	private readonly activeToolRun = (): AssistantToolRun | null => this.active;

	readonly ai = createAI({ binding: this.env.AI });
	readonly registry = createRegistry();

	readonly harness = new PiHarness({
		harness: ({ storage, context, instrument }) => {
			const models = createModels();
			models.setProvider(this.ai.provider);
			return Harness.open(storage, instrument({ models, registry: this.registry }), context);
		},
		defaults: { model: this.ai(this.env.ASSISTANT_MODEL), thinkingLevel: 'low' },
	});

	readonly lifecycle = Lifecycle.install(this).use(this.harness);

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.registry.install(createAssistantExtension({ active: this.activeToolRun, execute: this.executeAction }));
	}

	/** 1つの DO で同時に走らせるのは1リクエストだけ。actor の取り違えを防ぐ。 */
	async ask(request: AssistantRequest): Promise<AssistantAskResult> {
		if (request.message.length === 0 || request.message.length > MAX_MESSAGE_LENGTH) {
			throw new Error(`message must be 1-${MAX_MESSAGE_LENGTH} characters`);
		}
		if (this.active !== null) return { busy: true };

		const run: AssistantToolRun = { guildId: request.guildId, actor: request.actor, actions: [] };
		this.active = run;
		try {
			const answer = await this.harness.prompt(request.message);
			const text = answer.status === 'done' ? (answer.text ?? '') : `応答を作れなかった（${answer.reason ?? answer.status}）。`;
			return { reply: truncate(text), actions: run.actions } satisfies AssistantReply;
		} finally {
			this.active = null;
		}
	}
}
