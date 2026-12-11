import { describe, expect, it, vi } from 'vitest';
import type { GuildAgentApi } from '../agent/api';
import type { MemberView, PendingAction } from '../agent/types';
import type { DiscordRest } from '../discord/rest';
import { listActions } from '../actions/registry';
import { createActionExecutor } from './executor';
import { ASSISTANT_MAX_TURNS, assistantActionStatus } from './protocol';
import { assistantToolDefinitions, createAssistantTools, type AssistantActionExecutor, type AssistantToolIdentity } from './tools';
import type { ToolRegistration } from '@earendil-works/pi-durable';

const GUILD_ID = '967510601578446941';
const TARGET = '111111111111111111';

const ADMIN: AssistantToolIdentity = {
	guildId: GUILD_ID,
	actor: { id: 'admin', name: 'admin', isAdmin: true },
};

const EXPOSED = [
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
	'member.register.execute',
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

function toolNamed(tools: ToolRegistration[], name: string): ToolRegistration {
	const tool = tools.find((candidate) => candidate.name === name);
	if (!tool) throw new Error(`tool not found: ${name}`);
	return tool;
}

function envFor(ledger: Partial<GuildAgentApi>): Env {
	return {
		DISCORD_BOT_TOKEN: 'token',
		GUILD_AGENT: { idFromName: (name: string) => name, get: () => ledger },
	} as unknown as Env;
}

function member(overrides: Partial<MemberView> = {}): MemberView {
	return {
		discordId: TARGET,
		displayName: 'OKAZU',
		status: 'active',
		grade: 3,
		joinedAt: 1,
		approvedAt: 2,
		leftAt: null,
		consentAt: 1,
		source: 'command',
		updatedAt: 3,
		...overrides,
	};
}

function pendingAction(actionId: string, input: Record<string, unknown>, summary: string): PendingAction {
	return {
		id: 'pending-1',
		actionId,
		input,
		fields: [],
		summary,
		requestedBy: 'admin',
		requestedAt: 1,
		expiresAt: 2,
		state: 'open',
		resolvedBy: null,
		resolvedAt: null,
	};
}

function gradeParameters(name: string): Record<string, unknown> {
	const definition = assistantToolDefinitions().find((candidate) => candidate.name === name);
	if (!definition) throw new Error(`definition not found: ${name}`);
	const properties = definition.parameters.properties as Record<string, Record<string, unknown>>;
	const grade = properties.grade;
	if (!grade) throw new Error(`grade not found: ${name}`);
	return grade;
}

describe('assistant tool exposure', () => {
	it('llm: true の action だけを公開する', () => {
		expect(
			assistantToolDefinitions()
				.map((definition) => definition.actionId)
				.sort(),
		).toEqual([...EXPOSED].sort());
	});

	it('承認フローや内部実行の action は公開せず、すべて HIDDEN に列挙する', () => {
		const exposed = new Set(assistantToolDefinitions().map((definition) => definition.actionId));
		for (const id of HIDDEN) expect(exposed.has(id), id).toBe(false);

		const internal = listActions()
			.map((action) => action.id)
			.filter((id) => id.endsWith('.execute') || id.endsWith('.start'));
		for (const id of internal) expect(HIDDEN, id).toContain(id);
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

	it('学年を受け取る action は parser が拒否する 7〜9 を JSON Schema でも許可しない', () => {
		for (const name of ['member_grade', 'member_roles_set']) {
			expect(gradeParameters(name).enum, name).toEqual([1, 2, 3, 4, 5, 6, 10]);
		}
	});
});

describe('assistant tool execution', () => {
	it('管理者でない人には管理者向け action を実行せずエラー文を返す', async () => {
		const execute = vi.fn<AssistantActionExecutor>();
		const actions: { id: string; ok: boolean; pendingId: string | null }[] = [];
		const tools = createAssistantTools({
			identity: { guildId: GUILD_ID, actor: { id: 'member', name: 'member', isAdmin: false } },
			actions: () => actions,
			execute,
		});
		const result = await toolNamed(tools, 'member_list').execute({}, {} as never, {} as never);

		expect(result).toMatchObject({ isError: true });
		expect(outputText(result)).toContain('管理者権限');
		expect(execute).not.toHaveBeenCalled();
		expect(actions).toEqual([]);
	});

	it('dispatcher を通して実行し、テキストと監査行を残す', async () => {
		const audits: { actorId: string; action: string; detail?: unknown }[] = [];
		const ledger = {
			listMembers: async () => [member()],
			recordAudit: async (entry: { actorId: string; action: string; detail?: unknown }) => {
				audits.push(entry);
			},
		} as unknown as GuildAgentApi;
		const actions: { id: string; ok: boolean; pendingId: string | null }[] = [];
		const tools = createAssistantTools({
			identity: ADMIN,
			actions: () => actions,
			execute: createActionExecutor({ env: envFor(ledger), rest: {} as DiscordRest }),
		});
		const result = await toolNamed(tools, 'member_list').execute({}, {} as never, {} as never);

		expect(result.isError).toBeUndefined();
		expect(outputText(result)).toContain('学部3年');
		expect(outputText(result)).toContain(member().discordId);
		expect(audits).toHaveLength(1);
		expect(audits[0]).toMatchObject({ actorId: 'admin', action: 'member.list' });
		expect(actions).toEqual([{ id: 'member.list', ok: true, pendingId: null }]);
	});

	it('実行する actor は DO の identity を使う', async () => {
		const execute = vi.fn<AssistantActionExecutor>(async () => ({ text: 'ok', ok: true, pendingId: null }));
		const tools = createAssistantTools({ identity: ADMIN, actions: () => [], execute });

		await toolNamed(tools, 'member_leave').execute({ user: TARGET }, {} as never, {} as never);

		expect(execute).toHaveBeenCalledWith('member.leave', { user: TARGET }, ADMIN);
	});

	it('member.grade の 7〜9 は schema で弾き、通常の invalid として監査行を残す', async () => {
		const audits: { actorId: string; action: string; detail?: unknown }[] = [];
		const ledger = {
			recordAudit: async (entry: { actorId: string; action: string; detail?: unknown }) => {
				audits.push(entry);
			},
		} as unknown as GuildAgentApi;
		const actions: { id: string; ok: boolean; pendingId: string | null }[] = [];
		const tools = createAssistantTools({
			identity: ADMIN,
			actions: () => actions,
			execute: createActionExecutor({ env: envFor(ledger), rest: {} as DiscordRest }),
		});
		const result = await toolNamed(tools, 'member_grade').execute({ user: TARGET, grade: 7 }, {} as never, {} as never);

		expect(result).toMatchObject({ isError: true });
		expect(outputText(result)).toContain('入力が不正');
		expect(audits).toHaveLength(1);
		expect(audits[0]).toMatchObject({ actorId: 'admin', action: 'member.grade', detail: { ok: false, code: 'invalid' } });
		expect(actions).toEqual([{ id: 'member.grade', ok: false, pendingId: null }]);
	});

	it('member.list の結果が表示上限で切れたら、省略と絞り込みを明示する', async () => {
		const members = Array.from({ length: 200 }, (_, index) =>
			member({
				discordId: String(100000000000000000n + BigInt(index)),
				displayName: 'X'.repeat(40),
			}),
		);
		const ledger = {
			listMembers: async () => members,
			recordAudit: async () => {},
		} as unknown as GuildAgentApi;
		const tools = createAssistantTools({
			identity: ADMIN,
			actions: () => [],
			execute: createActionExecutor({ env: envFor(ledger), rest: {} as DiscordRest }),
		});
		const tool = toolNamed(tools, 'member_list');
		const result = await tool.execute({}, {} as never, {} as never);
		const text = outputText(result);

		expect(text).toContain('一部を省略');
		expect(text).toContain('grade / status');
		expect(tool.description).toContain('grade / status');
	});

	it('承認待ちは成功にせず、まだ実行していないことをモデルに伝える', async () => {
		const pending = pendingAction('member.reset.execute', { user: TARGET }, '登録のリセット');
		const ledger = {
			getMember: async () => null,
			resetStats: async () => ({ profileFields: 0, yearRecords: 0, pending: 1, promotionTargets: 0, queuedRoles: 0 }),
			createPending: async () => pending,
			recordAudit: async () => {},
		} as unknown as GuildAgentApi;
		const actions: { id: string; ok: boolean; pendingId: string | null }[] = [];
		const tools = createAssistantTools({
			identity: ADMIN,
			actions: () => actions,
			execute: createActionExecutor({ env: envFor(ledger), rest: {} as DiscordRest }),
		});
		const result = await toolNamed(tools, 'member_reset').execute({ user: TARGET }, {} as never, {} as never);
		const text = outputText(result);

		expect(result.isError).toBeUndefined();
		expect(text).toContain('承認待ち');
		expect(text).toContain('まだ実行していない');
		expect(actions).toEqual([{ id: 'member.reset', ok: false, pendingId: pending.id }]);
	});

	it('pendingId があれば dashboard は成功ではなく承認待ちと表示する', () => {
		expect(assistantActionStatus({ ok: false, pendingId: 'pending-1' })).toBe('承認待ち');
		expect(assistantActionStatus({ ok: true, pendingId: null })).toBe('成功');
		expect(assistantActionStatus({ ok: false, pendingId: null })).toBe('失敗');
	});

	it('year.rollover の承認待ちもまだ実行していないと伝える', async () => {
		const pending = pendingAction('year.rollover.start', { fiscal_year: 2026 }, '2026年度の進級確認');
		const ledger = {
			getSettings: async () => ({ fiscalStartMonth: 4, gradeRoleIds: {} }),
			getOpenPromotionCampaign: async () => null,
			getPromotionCampaign: async () => null,
			listMembers: async () => [member({ grade: 2 })],
			createPending: async () => pending,
			recordAudit: async () => {},
		} as unknown as GuildAgentApi;
		const actions: { id: string; ok: boolean; pendingId: string | null }[] = [];
		const tools = createAssistantTools({
			identity: ADMIN,
			actions: () => actions,
			execute: createActionExecutor({ env: envFor(ledger), rest: {} as DiscordRest }),
		});
		const result = await toolNamed(tools, 'year_rollover').execute({ fiscal_year: 2026 }, {} as never, {} as never);

		expect(result.isError).toBeUndefined();
		expect(outputText(result)).toContain('まだ実行していない');
		expect(actions).toEqual([{ id: 'year.rollover', ok: false, pendingId: pending.id }]);
	});

	it('ターンの上限を設定する', () => {
		expect(ASSISTANT_MAX_TURNS).toBe(8);
	});
});
