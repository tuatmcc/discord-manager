import { defineTool, section, type ToolRegistration } from '@earendil-works/pi-durable';
import { z } from 'zod';
import '../actions';
import { getAction, listActions } from '../actions/registry';
import type { Actor } from '../actions/types';
import type { AssistantActionRecord } from './protocol';

export function assistantToolName(actionId: string): string {
	return actionId.replaceAll('.', '_');
}

export type AssistantActionOutcome = {
	text: string;
	ok: boolean;
	pendingId: string | null;
};

export type AssistantToolRun = {
	guildId: string;
	actor: Actor;
	actions: AssistantActionRecord[];
};

export type AssistantActionExecutor = (
	actionId: string,
	input: Record<string, unknown>,
	run: Pick<AssistantToolRun, 'guildId' | 'actor'>,
) => Promise<AssistantActionOutcome>;

export type AssistantToolDefinition = {
	actionId: string;
	name: string;
	description: string;
	parameters: Record<string, unknown>;
};

/** `action.input` の JSON Schema。zod が唯一の検証の源なので、ここでは形だけ写す。 */
export function actionParameters(input: z.ZodTypeAny): Record<string, unknown> {
	const schema = z.toJSONSchema(input, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
	delete schema.$schema;
	return schema;
}

/** LLM に公開する action は `llm: true` を付けたものだけ。名前は一意でなければならない。 */
export function assistantToolDefinitions(): AssistantToolDefinition[] {
	const definitions = listActions()
		.filter((action) => action.llm)
		.map((action) => {
			const definition = getAction(action.id);
			if (!definition) throw new Error(`action not registered: ${action.id}`);
			return {
				actionId: action.id,
				name: assistantToolName(action.id),
				description: definition.description,
				parameters: actionParameters(definition.input),
			};
		});

	const seen = new Set<string>();
	for (const definition of definitions) {
		if (seen.has(definition.name)) throw new Error(`duplicate assistant tool name: ${definition.name}`);
		seen.add(definition.name);
	}
	return definitions;
}

function asInput(args: unknown): Record<string, unknown> | null {
	if (typeof args !== 'object' || args === null || Array.isArray(args)) return null;
	return args as Record<string, unknown>;
}

function textResult(text: string, isError = false): { output: { type: 'text'; text: string }[]; isError?: boolean } {
	return isError ? { output: [{ type: 'text', text }], isError } : { output: [{ type: 'text', text }] };
}

export function createAssistantTools(options: {
	active: () => AssistantToolRun | null;
	execute: AssistantActionExecutor;
}): ToolRegistration[] {
	return assistantToolDefinitions().map((definition) =>
		defineTool({
			name: definition.name,
			description: definition.description,
			parameters: definition.parameters,
			async execute(args) {
				const run = options.active();
				if (run === null) return textResult('いま実行中のリクエストが無い。', true);

				const action = getAction(definition.actionId);
				if (!action) return textResult(`action \`${definition.actionId}\` は登録されていない。`, true);
				if (action.permission === 'admin' && !run.actor.isAdmin) {
					return textResult('この操作には管理者権限が要る。', true);
				}

				const input = asInput(args);
				if (input === null) return textResult('ツールの引数がオブジェクトではない。', true);

				let outcome: AssistantActionOutcome;
				try {
					outcome = await options.execute(definition.actionId, input, run);
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					return textResult(`処理に失敗した。\n\`${message}\``, true);
				}

				run.actions.push({ id: definition.actionId, ok: outcome.ok, pendingId: outcome.pendingId });
				return textResult(outcome.text, !outcome.ok);
			},
		}),
	);
}

export function createAssistantExtension(options: { active: () => AssistantToolRun | null; execute: AssistantActionExecutor }) {
	return {
		name: 'guild-assistant',
		sections: [
			section(
				'guild-assistant',
				() =>
					[
						'あなたは部員管理 Discord bot の管理画面アシスタント。日本語で簡潔に答える。',
						'部員や年度に関する操作は、必ず用意されたツールを呼ぶ。推測で台帳を語らない。',
						'ツールの結果はそのまま利用者に見える文面なので、要約しすぎず、必要な行は残す。',
						'承認待ちになった操作は、承認が必要だと伝える。',
						'個人情報（本名・学籍番号など）はツールの結果に含まれる範囲だけを扱い、推測して補わない。',
					].join('\n'),
				{ tag: false },
			),
		],
		tools: createAssistantTools(options),
	};
}
