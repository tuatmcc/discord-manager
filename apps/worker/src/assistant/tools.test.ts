import { describe, expect, it, vi } from 'vitest';
import type { GuildAgentApi } from '../agent/api';
import type { MemberView } from '../agent/types';
import type { DiscordRest } from '../discord/rest';
import { createActionExecutor } from './executor';
import { assistantToolDefinitions, createAssistantTools, type AssistantToolRun } from './tools';
import type { ToolRegistration } from '@earendil-works/pi-durable';

const GUILD_ID = '967510601578446941';

const EXPOSED = [
	'member.whoami',
	'member.list',
	'member.grade',
	'member.leave',
	'member.roles.check',
	'member.roles.set',
	'member.roles.clear',
	'member.pending',
	'member.reset',
	'year.snapshot',
	'year.rollover',
];

const HIDDEN = [
	'member.apply',
	'member.reset.execute',
	'year.rollover.start',
	'member.promotion.apply',
	'member.promotion.unreachable',
	'promotion.answer',
	'promotion.correct',
	'promotion.correct.submit',
];

function outputText(result: Awaited<ReturnType<ToolRegistration['execute']>>): string {
	if (!('output' in result) || result.output === undefined) return '';
	return result.output.map((part) => (part.type === 'text' ? part.text : '')).join('');
}

function runFor(actor: AssistantToolRun['actor']): AssistantToolRun {
	return { guildId: GUILD_ID, actor, actions: [] };
}

function toolNamed(tools: ToolRegistration[], name: string): ToolRegistration {
	const tool = tools.find((candidate) => candidate.name === name);
	if (!tool) throw new Error(`tool not found: ${name}`);
	return tool;
}

describe('assistant tool exposure', () => {
	it('llm: true の action だけを公開する', () => {
		expect(
			assistantToolDefinitions()
				.map((definition) => definition.actionId)
				.sort(),
		).toEqual([...EXPOSED].sort());
	});

	it('承認フローや内部実行の action は公開しない', () => {
		const exposed = new Set(assistantToolDefinitions().map((definition) => definition.actionId));
		for (const id of HIDDEN) expect(exposed.has(id)).toBe(false);
	});

	it('ツール名は action id の . を _ にしたもので、重複しない', () => {
		const definitions = assistantToolDefinitions();
		expect(new Set(definitions.map((definition) => definition.name)).size).toBe(definitions.length);
		for (const definition of definitions) {
			expect(definition.name).toBe(definition.actionId.replaceAll('.', '_'));
		}
	});

	it('parameters は $schema を落とした zod の JSON Schema', () => {
		for (const definition of assistantToolDefinitions()) {
			expect(definition.parameters).not.toHaveProperty('$schema');
			expect(definition.parameters.type).toBe('object');
		}
	});
});

describe('assistant tool execution', () => {
	it('管理者でない人には管理者向け action を実行せずエラー文を返す', async () => {
		const execute = vi.fn();
		const run = runFor({ id: 'member', name: 'member', isAdmin: false });
		const tool = toolNamed(createAssistantTools({ active: () => run, execute }), 'member_list');

		const result = await tool.execute({}, {} as never, {} as never);

		expect(result).toMatchObject({ isError: true });
		expect(outputText(result)).toContain('管理者権限');
		expect(execute).not.toHaveBeenCalled();
		expect(run.actions).toEqual([]);
	});

	it('dispatcher を通して実行し、テキストと監査行を残す', async () => {
		const member: MemberView = {
			discordId: '111111111111111111',
			displayName: 'OKAZU',
			status: 'active',
			grade: 3,
			joinedAt: 1,
			approvedAt: 2,
			leftAt: null,
			consentAt: 1,
			source: 'command',
			updatedAt: 3,
		};
		const audits: { actorId: string; action: string; detail?: unknown }[] = [];
		const ledger = {
			listMembers: async () => [member],
			recordAudit: async (entry: { actorId: string; action: string; detail?: unknown }) => {
				audits.push(entry);
			},
		} as unknown as GuildAgentApi;
		const env = {
			DISCORD_BOT_TOKEN: 'token',
			GUILD_AGENT: { idFromName: (name: string) => name, get: () => ledger },
		} as unknown as Env;

		const run = runFor({ id: 'admin', name: 'admin', isAdmin: true });
		const tools = createAssistantTools({
			active: () => run,
			execute: createActionExecutor({ env, rest: {} as DiscordRest }),
		});
		const result = await toolNamed(tools, 'member_list').execute({}, {} as never, {} as never);

		expect(result.isError).toBeUndefined();
		expect(outputText(result)).toContain('学部3年');
		expect(outputText(result)).toContain(member.discordId);
		expect(audits).toHaveLength(1);
		expect(audits[0]).toMatchObject({ actorId: 'admin', action: 'member.list' });
		expect(run.actions).toEqual([{ id: 'member.list', ok: true, pendingId: null }]);
	});

	it('実行中のリクエストが無ければ何もしない', async () => {
		const execute = vi.fn();
		const tool = toolNamed(createAssistantTools({ active: () => null, execute }), 'member_whoami');

		const result = await tool.execute({}, {} as never, {} as never);

		expect(result).toMatchObject({ isError: true });
		expect(execute).not.toHaveBeenCalled();
	});
});
