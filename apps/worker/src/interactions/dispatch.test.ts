import { ComponentType } from 'discord-api-types/v10';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { MemberRoleApplyResult, StoreApi } from '../store/contract';
import type { AuditEntry, Member, NewMember, PendingAction } from '../domain/types';
import { defaultSettings } from '../agent/queries';
import { plainText } from '../discord/components';
import type { DiscordRest } from '../discord/rest';
import type { ActionId } from '../actions/ids';
import { actionInputSignatureOf, defineAction } from '../actions/registry';
import type { ActionDefinition, Actor } from '../actions/types';
import { dispatchActionForApi, resolvePendingForApi } from '../api/actions';
import { dispatch } from './dispatch';

const admin: Actor = { id: 'admin', name: 'admin', isAdmin: true };
const member: Actor = { id: 'member', name: 'member', isAdmin: false };

function defineTestAction<S extends z.ZodTypeAny>(definition: Omit<ActionDefinition<S>, 'id'> & { id: string }): ActionDefinition<S> {
	return defineAction({ ...definition, id: definition.id as ActionId });
}

function fakeStore(options: { applied?: MemberRoleApplyResult } = {}): StoreApi {
	const members = new Map<string, Member>();
	const profiles = new Map<string, Record<string, string | null>>();
	const pending = new Map<string, PendingAction>();
	const approvalMessages: { pendingId: string; channelId: string; messageId: string }[] = [];
	const audits: AuditEntry[] = [];
	const settings = defaultSettings();

	return {
		async listMembers() {
			return [...members.values()];
		},
		async listDashboardMembers() {
			throw new Error('ダッシュボード専用の操作です');
		},
		async getMember(id) {
			return members.get(id) ?? null;
		},
		async getMemberDetail(id) {
			const member = members.get(id);
			return member ? { member, profile: profiles.get(id) ?? {}, history: [] } : null;
		},
		async upsertMember(input: NewMember) {
			const row: Member = {
				discordId: input.discordId,
				displayName: input.displayName,
				status: input.status ?? 'pending',
				grade: input.grade ?? null,
				joinedAt: input.joinedAt ?? Date.now(),
				approvedAt: null,
				leftAt: null,
				consentAt: input.consentAt ?? null,
				source: input.source ?? null,
				updatedAt: Date.now(),
			};
			members.set(row.discordId, row);
			if (input.profile) profiles.set(row.discordId, { ...input.profile });
			return row;
		},
		async setMemberGrade(id, grade) {
			const member = members.get(id);
			if (!member) return null;
			const next = { ...member, grade };
			members.set(id, next);
			return next;
		},
		async syncMembers() {
			return { checked: 0, left: 0, reactivated: 0, enqueued: 0 };
		},
		async getSyncState() {
			return { lastSyncedAt: null, lastSyncSource: null };
		},
		async getSettings() {
			return settings;
		},
		async getPromotionCampaign() {
			return null;
		},
		async getOpenPromotionCampaign() {
			return null;
		},
		async closeExpiredPromotionCampaign() {
			return null;
		},
		async startPromotionCampaign() {
			throw new Error('not implemented');
		},
		async listPromotionTargets() {
			return [];
		},
		async markPromotionDm() {},
		async setGradeRole(grade, roleId) {
			settings.gradeRoleIds[grade] = roleId;
			return { settings, conflictGrade: null, enqueued: 0 };
		},
		async clearGradeRole(grade) {
			delete settings.gradeRoleIds[grade];
			return { settings, enqueued: 0 };
		},
		async setApprovalChannel(channelId) {
			settings.approvalChannelId = channelId;
			return settings;
		},
		async setAutoRollover(enabled) {
			settings.autoRollover = enabled;
			return settings;
		},
		async syncMemberRoles() {
			return { queued: 0, blocker: null };
		},
		async applyMemberRoles() {
			return options.applied ?? { blocker: null, added: [], removed: [], queued: 0, error: null };
		},
		async enqueueRoleResync() {
			return { enqueued: 0 };
		},
		async roleQueueStatus() {
			return { queued: 0, done: 0, failed: 0, resyncing: 0, resyncFailed: 0 };
		},
		async listRoleJobs() {
			return [];
		},
		async getGuildRoleCatalog() {
			return { assignable: [], blocked: [], existingRoleIds: [] };
		},
		async enqueueRoleOp() {
			return { queued: true };
		},
		async resetStats() {
			return { profileFields: 0, yearRecords: 0, pending: 0, promotionTargets: 0, queuedRoles: 0 };
		},
		async resetMember(id: string) {
			members.delete(id);
			profiles.delete(id);
			return { profileFields: 0, yearRecords: 0, pending: 0, promotionTargets: 0, queuedRoles: 0 };
		},
		async queueRoleRemovals() {
			return { queued: 0 };
		},
		async listApplyPending() {
			return [];
		},
		async createApplyPending(input: { user: string }) {
			return {
				created: true as const,
				pending: {
					id: 'pa_apply',
					actionId: 'member.register.execute',
					input: { user: input.user },
					inputSignature: actionInputSignatureOf('member.register.execute'),
					fields: [{ label: '申請の種類', value: '入部申請' }],
					summary: '入部申請',
					requestedBy: input.user,
					requestedAt: Date.now(),
					expiresAt: Date.now() + 60_000,
					state: 'open' as const,
					resolvedBy: null,
					resolvedAt: null,
				},
			};
		},
		async createPending(input: {
			actionId: string;
			input: Record<string, unknown>;
			inputSignature: string;
			fields: PendingAction['fields'];
			summary: string;
			requestedBy: string;
		}) {
			const row: PendingAction = {
				id: `pa_${pending.size + 1}`,
				actionId: input.actionId,
				input: input.input,
				inputSignature: input.inputSignature,
				fields: input.fields,
				summary: input.summary,
				requestedBy: input.requestedBy,
				requestedAt: Date.now(),
				expiresAt: Date.now() + 60_000,
				state: 'open',
				resolvedBy: null,
				resolvedAt: null,
			};
			pending.set(row.id, row);
			return row;
		},
		async getPending(id) {
			return pending.get(id) ?? null;
		},
		async listPending() {
			return [...pending.values()];
		},
		async listPendingDetails() {
			return [...pending.values()];
		},
		async resolvePending(id, state, resolvedBy) {
			const row = pending.get(id);
			if (row?.state !== 'open') return false;
			const next = { ...row, state, resolvedBy, resolvedAt: Date.now() };
			pending.set(id, next);
			return true;
		},
		async recordPendingApprovalMessage(pendingId, message) {
			approvalMessages.push({ pendingId, ...message });
		},
		async listPendingApprovalMessages(pendingId) {
			return approvalMessages
				.filter((message) => message.pendingId === pendingId)
				.map((message) => ({ channelId: message.channelId, messageId: message.messageId }));
		},
		async recordAudit(entry) {
			audits.push(entry);
		},
		async listAudit() {
			return audits.map((entry) => ({ at: 0, actorId: entry.actorId, action: entry.action, target: entry.target ?? null }));
		},
	};
}

describe('API からの承認', () => {
	it.each([
		['approve', 'approve'],
		['approve', 'deny'],
		['deny', 'approve'],
	] as const)('%s と %s が同時に開いている申請を読むと、先に更新した操作だけが進む', async (first, second) => {
		const store = fakeStore();
		const run = vi.fn(async () => ({ kind: 'reply' as const, components: [] }));
		const actionId = `test.concurrent.${first}.${second}`;
		defineTestAction({ id: actionId, description: 'test', permission: 'member', input: z.object({}), run });
		const pending = await store.createPending({
			actionId,
			input: {},
			inputSignature: actionInputSignatureOf(actionId),
			fields: [{ label: '内容', value: '申請' }],
			summary: '申請',
			requestedBy: member.id,
		});
		const args = { actor: admin, store, rest: testRest };
		const [winner, loser] = await Promise.all([
			resolvePendingForApi(args, first, pending.id),
			resolvePendingForApi(args, second, pending.id),
		]);

		expect(winner.status).toBe('done');
		expect(loser).toMatchObject({ status: 'error', code: 'conflict' });
		expect((await store.getPending(pending.id))?.state).toBe(first === 'approve' ? 'approved' : 'denied');
		expect(run).toHaveBeenCalledTimes(first === 'approve' ? 1 : 0);
		const audits = await store.listAudit();
		expect(audits.map((entry) => entry.action)).toEqual(first === 'approve' ? ['pending.approve', actionId] : ['pending.deny']);
	});

	it.each([
		['approve', '入部申請を承認しました'],
		['deny', '入部申請を却下しました'],
	] as const)('ダッシュボードから%sすると通知した全メッセージを決着状態へ同期する', async (verb, title) => {
		const store = fakeStore();
		const actionId = `test.syncApprovalMessages.${verb}`;
		defineTestAction({
			id: actionId,
			description: 'test',
			permission: 'member',
			input: z.object({}),
			async run() {
				return { kind: 'reply', components: [] };
			},
		});
		const created = await store.createPending({
			actionId,
			input: { profile: { full_name: '岡図 太郎' } },
			inputSignature: actionInputSignatureOf(actionId),
			fields: [
				{ label: '申請の種類', value: '入部申請' },
				{ label: '申請者', value: `<@${member.id}>` },
				{ label: '表示名', value: 'OKAZU' },
				{ label: '学年', value: '学部4年' },
			],
			summary: `入部申請: <@${member.id}>`,
			requestedBy: member.id,
		});
		await store.recordPendingApprovalMessage(created.id, { channelId: 'c1', messageId: 'm1' });
		await store.recordPendingApprovalMessage(created.id, { channelId: 'c2', messageId: 'm2' });
		const editMessage = vi.fn<DiscordRest['editMessage']>(async (_channelId, messageId) => ({ id: messageId }));
		const rest = Object.assign({}, testRest, { editMessage }) as unknown as DiscordRest;

		const result = await resolvePendingForApi({ actor: admin, store, rest }, verb, created.id);

		expect(result.status).toBe('done');
		expect(editMessage.mock.calls.map(([channelId, messageId]) => [channelId, messageId])).toEqual([
			['c1', 'm1'],
			['c2', 'm2'],
		]);
		const body = editMessage.mock.calls[0]?.[2] as { components: Parameters<typeof plainText>[0] };
		const text = plainText(body.components);
		expect(text).toContain(`**${title}**`);
		expect(text).toContain(`**申請者**: <@${member.id}>`);
		expect(text).toContain('**学年**: 学部4年');
		expect(text).not.toContain('OKAZU');
		expect(text).not.toContain('**表示名**');
		expect(text).not.toContain('**申請の種類**');
		expect(text).not.toContain('承認すると実行します');
		expect(text).not.toContain('個人情報');
		expect(text).not.toContain('本名');
	});

	it('background な action は defer があれば承認だけ返し、裏で実行する', async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let finished = false;
		defineTestAction({
			id: 'test.background',
			description: 'test',
			permission: 'member',
			background: true,
			input: z.object({ target: z.string() }),
			async run(_ctx, input) {
				await gate;
				finished = true;
				return { kind: 'reply', components: [{ type: 10, content: `${input.target} done` }] };
			},
		});

		const store = fakeStore();
		const created = await store.createPending({
			actionId: 'test.background',
			input: { target: 'okazu' },
			inputSignature: actionInputSignatureOf('test.background'),
			fields: [{ label: '対象', value: 'okazu' }],
			summary: 'okazu を処理する',
			requestedBy: member.id,
		});
		const tasks: Promise<unknown>[] = [];
		const result = await resolvePendingForApi(
			{ actor: admin, store, rest: testRest, defer: (task) => tasks.push(task) },
			'approve',
			created.id,
		);

		expect(result.status).toBe('done');
		expect(result.message).toContain('裏で続けます');
		expect((await store.getPending(created.id))?.state).toBe('approved');
		expect(tasks).toHaveLength(1);
		expect(finished).toBe(false);

		release();
		await tasks[0];
		expect(finished).toBe(true);
	});

	it('defer が無ければ background でも同期で実行して結果を返す', async () => {
		defineTestAction({
			id: 'test.backgroundSync',
			description: 'test',
			permission: 'member',
			background: true,
			input: z.object({ target: z.string() }),
			async run(_ctx, input) {
				return { kind: 'reply', components: [{ type: 10, content: `${input.target} done` }] };
			},
		});

		const store = fakeStore();
		const created = await store.createPending({
			actionId: 'test.backgroundSync',
			input: { target: 'okazu' },
			inputSignature: actionInputSignatureOf('test.backgroundSync'),
			fields: [{ label: '対象', value: 'okazu' }],
			summary: 'okazu を処理する',
			requestedBy: member.id,
		});
		const result = await resolvePendingForApi({ actor: admin, store, rest: testRest }, 'approve', created.id);

		expect(result.status).toBe('done');
		expect(result.message).toContain('okazu done');
		expect((await store.getPending(created.id))?.state).toBe('approved');
	});

	it('承認中の例外は ok:false のメッセージにして投げない', async () => {
		defineTestAction({
			id: 'test.throwsOnApprove',
			description: 'test',
			permission: 'member',
			input: z.object({ target: z.string() }),
			async run() {
				throw new Error('boom');
			},
		});

		const store = fakeStore();
		const created = await store.createPending({
			actionId: 'test.throwsOnApprove',
			input: { target: 'okazu' },
			inputSignature: actionInputSignatureOf('test.throwsOnApprove'),
			fields: [{ label: '対象', value: 'okazu' }],
			summary: 'okazu を処理する',
			requestedBy: member.id,
		});
		const result = await resolvePendingForApi({ actor: admin, store, rest: testRest }, 'approve', created.id);

		expect(result.status).toBe('error');
		expect(result.message).toContain('処理に失敗しました');
		expect(result.message).toContain('boom');
	});
});

const testRest = {
	editMessage: async (_channelId: string, messageId: string) => ({ id: messageId }),
	getMember: async () => ({ roles: [] }),
	getGuildRoles: async () => [{ id: '123456789012345678', name: 'grade', managed: false }],
	removeMemberRole: async () => undefined,
	addMemberRole: async () => undefined,
} as unknown as DiscordRest;

defineTestAction({
	id: 'test.needsApproval',
	description: 'test',
	permission: 'member',
	input: z.object({ target: z.string() }),
	async run(ctx, input) {
		if (ctx.approval === null) {
			return {
				kind: 'pending',
				summary: `${input.target} を処理する`,
				fields: [{ label: '内容', value: `${input.target} を処理する` }],
			};
		}
		return { kind: 'reply', components: [{ type: 10, content: `approved by ${ctx.approval.approvedBy}` }] };
	},
});

defineTestAction({
	id: 'test.needsApprovalWithFields',
	description: 'test',
	permission: 'member',
	input: z.object({ target: z.string() }),
	async run(ctx, input) {
		if (ctx.approval === null) {
			return {
				kind: 'pending',
				summary: `${input.target} の申請`,
				fields: [
					{ label: '申請者', value: `<@${input.target}>` },
					{ label: '学年', value: '学部3年（上書き。入学年度からは学部2年）', emphasis: true },
				],
			};
		}
		return { kind: 'reply', components: [] };
	},
});

defineTestAction({
	id: 'test.adminOnly',
	description: 'test',
	permission: 'admin',
	input: z.object({ grade: z.coerce.number().int().min(1).max(99) }),
	async run() {
		return { kind: 'reply', components: [] };
	},
});

defineTestAction({
	id: 'test.auditSuccess',
	description: 'test',
	permission: 'member',
	input: z.object({ target: z.string() }),
	async run() {
		return { kind: 'reply', components: [{ type: 10, content: 'ok' }] };
	},
});

defineTestAction({
	id: 'test.auditError',
	description: 'test',
	permission: 'member',
	input: z.object({ target: z.string() }),
	async run() {
		return { kind: 'error', code: 'conflict', components: [{ type: 10, content: 'conflict' }] };
	},
});

defineTestAction({
	id: 'test.auditModal',
	description: 'test',
	permission: 'member',
	response: 'modal',
	input: z.object({}),
	async run() {
		return { kind: 'modal', modal: { custom_id: 'act:test.auditModal:', title: 'test', components: [] } };
	},
});

defineTestAction({
	id: 'test.approvalError',
	description: 'test',
	permission: 'member',
	input: z.object({ target: z.string() }),
	async run() {
		return { kind: 'error', code: 'conflict', components: [{ type: 10, content: 'conflict' }] };
	},
});

type AnyComponent = { type: number; content?: string; components?: AnyComponent[] };

function firstText(components: AnyComponent[]): string {
	for (const component of components) {
		if (component.type === 10 && component.content) return component.content;
		if (component.components) {
			const nested = firstText(component.components);
			if (nested) return nested;
		}
	}
	return '';
}

describe('dispatch', () => {
	it('権限が足りない action は実行しない', async () => {
		const reply = await dispatch({
			actor: member,
			resolved: { kind: 'action', actionId: 'test.adminOnly', input: { grade: '2' } },
			store: fakeStore(),
			rest: testRest,
		});
		if (reply.kind !== 'error') throw new Error('error を期待した');
		expect(reply.code).toBe('forbidden');
		expect(firstText(reply.components)).toContain('管理者権限');
	});

	it('zod で弾いたら実行しない', async () => {
		const reply = await dispatch({
			actor: admin,
			resolved: { kind: 'action', actionId: 'test.adminOnly', input: { grade: 'nope' } },
			store: fakeStore(),
			rest: testRest,
		});
		if (reply.kind !== 'error') throw new Error('error を期待した');
		expect(reply.code).toBe('invalid');
		expect(firstText(reply.components)).toContain('入力内容に誤りがあります');
	});

	it('pending を返すと承認ボタンつきの応答になる', async () => {
		const store = fakeStore();
		const reply = await dispatch({
			actor: member,
			resolved: { kind: 'action', actionId: 'test.needsApproval', input: { target: 'okazu' } },
			store,
			rest: testRest,
		});
		if (reply.kind !== 'reply') throw new Error('reply を期待した');
		expect(firstText(reply.components)).toContain('承認待ち');
		const pending = await store.listPending();
		expect(pending).toHaveLength(1);
		expect(pending[0]?.summary).toBe('okazu を処理する');
	});

	it('通知先が設定されていれば承認待ちをチャンネルに送る', async () => {
		const store = fakeStore();
		await store.setApprovalChannel('222222222222222222');
		const sendMessage = vi.fn(async () => undefined);
		const rest = Object.assign({}, testRest, { sendMessage }) as unknown as DiscordRest;

		await dispatch({
			actor: admin,
			resolved: { kind: 'action', actionId: 'test.needsApproval', input: { target: 'okazu' } },
			store,
			rest,
		});

		expect(sendMessage).toHaveBeenCalledTimes(1);
		expect(sendMessage).toHaveBeenCalledWith('222222222222222222', expect.anything());
	});

	it('通知に失敗しても承認待ちは作る', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const store = fakeStore();
			await store.setApprovalChannel('222222222222222222');
			const rest = Object.assign({}, testRest, {
				sendMessage: async () => {
					throw new Error('boom');
				},
			}) as unknown as DiscordRest;

			const reply = await dispatch({
				actor: admin,
				resolved: { kind: 'action', actionId: 'test.needsApproval', input: { target: 'okazu' } },
				store,
				rest,
			});

			if (reply.kind !== 'reply') throw new Error('reply を期待した');
			expect(firstText(reply.components)).toContain('承認待ち');
			expect(await store.listPending()).toHaveLength(1);
		} finally {
			spy.mockRestore();
		}
	});

	it('承認待ちは項目を並べ、action の内部名を出さない', async () => {
		const store = fakeStore();
		const reply = await dispatch({
			actor: admin,
			resolved: { kind: 'action', actionId: 'test.needsApprovalWithFields', input: { target: 'okazu' } },
			store,
			rest: testRest,
		});
		if (reply.kind !== 'reply') throw new Error('reply を期待した');

		const types = new Set<number>();
		const walk = (nodes: AnyComponent[]) => {
			for (const node of nodes) {
				types.add(node.type);
				if (node.components) walk(node.components);
			}
		};
		walk(reply.components as unknown as AnyComponent[]);

		expect(types.has(ComponentType.Separator)).toBe(true);
		expect(types.has(ComponentType.Section)).toBe(false);
		expect(types.has(ComponentType.Button)).toBe(true);
		const body = plainText(reply.components);
		expect(body).toContain('申請者');
		expect(body).toContain('⚠️ **学部3年（上書き。入学年度からは学部2年）**');
		expect(JSON.stringify(reply.components)).not.toContain('test.needsApprovalWithFields');
	});

	it('管理者でない人には承認・却下ボタンを出さない', async () => {
		const store = fakeStore();
		const reply = await dispatch({
			actor: member,
			resolved: { kind: 'action', actionId: 'test.needsApprovalWithFields', input: { target: 'okazu' } },
			store,
			rest: testRest,
		});
		if (reply.kind !== 'reply') throw new Error('reply を期待した');
		expect(JSON.stringify(reply.components)).not.toContain('pending.approve');
		expect(plainText(reply.components)).toContain('管理者が承認するまでお待ちください');
	});

	it('reset の確認は Container の中に承認・却下ボタンを出す', async () => {
		const store = fakeStore();
		await store.upsertMember({ discordId: '111111111111111111', displayName: 'OKAZU', status: 'active', grade: 3 });
		const reply = await dispatch({
			actor: admin,
			resolved: { kind: 'action', actionId: 'member.reset', input: { user: '111111111111111111' } },
			store,
			rest: testRest,
		});
		if (reply.kind !== 'reply') throw new Error('reply を期待した');

		type Node = { type: number; components?: Node[]; label?: string; custom_id?: string };
		const container = reply.components[0] as Node;
		expect(container?.type).toBe(17);
		const rows = (container.components ?? []).filter((child) => child.type === 1);
		expect(rows).toHaveLength(1);
		const buttons = rows[0]?.components ?? [];
		expect(buttons.map((button) => button.label)).toEqual(['承認', '却下']);
		expect(buttons[0]?.custom_id?.startsWith('act:pending.approve:pa_')).toBe(true);
		expect((container.components ?? []).every((child) => child.type !== 9)).toBe(true);
	});

	it('reset の確認で承認を押すと member.reset.execute が走る', async () => {
		const store = fakeStore();
		await store.upsertMember({ discordId: '111111111111111111', displayName: 'OKAZU', status: 'active', grade: 3 });

		const confirm = await dispatch({
			actor: admin,
			resolved: { kind: 'action', actionId: 'member.reset', input: { user: '111111111111111111' } },
			store,
			rest: testRest,
		});
		if (confirm.kind !== 'reply') throw new Error('reply を期待した');
		const pending = (await store.listPending('open'))[0];
		expect(pending?.actionId).toBe('member.reset.execute');
		if (!pending) throw new Error('pending を期待した');

		const approved = await dispatch({
			actor: admin,
			resolved: { kind: 'pending', verb: 'approve', pendingId: pending.id },
			store,
			rest: testRest,
		});
		if (approved.kind !== 'reply') throw new Error('reply を期待した');
		const approvedText = plainText(approved.components);
		expect(approvedText).toContain('**登録の削除を承認しました**');
		expect(approvedText).toContain('登録を削除しました');
		expect(approvedText).toContain('承認した人: <@admin>');
		expect(approvedText).toContain('**対象**: <@111111111111111111>');
		expect(await store.getMember('111111111111111111')).toBeNull();
		expect((await store.getPending(pending.id))?.state).toBe('approved');
	});

	it('入部申請の承認結果に、承認した申請と実際のロール付与結果を出す', async () => {
		const store = fakeStore({
			applied: { blocker: null, added: ['222222222222222222'], removed: [], queued: 0, error: null },
		});
		const created = await store.createPending({
			actionId: 'member.register.execute',
			input: {
				user: '111111111111111111',
				username: 'okazu',
				display_name: 'OKAZU',
				grade: 2,
				profile: { full_name: '岡図 太郎', student_id: '1234567', email: 'okazu@example.com' },
				activate: true,
			},
			inputSignature: actionInputSignatureOf('member.register.execute'),
			fields: [
				{ label: '申請の種類', value: '入部申請' },
				{ label: '申請者', value: '<@111111111111111111>' },
				{ label: '表示名', value: 'OKAZU' },
				{ label: '学年', value: '学部2年' },
			],
			summary: '入部申請: <@111111111111111111>',
			requestedBy: '111111111111111111',
		});
		const reply = await dispatch({
			actor: admin,
			resolved: { kind: 'pending', verb: 'approve', pendingId: created.id },
			store,
			rest: testRest,
		});
		if (reply.kind !== 'reply') throw new Error('reply を期待した');
		const body = plainText(reply.components);

		expect(body).toContain('**入部申請を承認しました**');
		expect(body).not.toContain('部員として登録しました');
		expect(body).toContain('学年ロール: <@&222222222222222222> を付与しました。');
		expect(body).toContain('**申請者**: <@111111111111111111>');
		expect(body).toContain('**学年**: 学部2年');
		expect(body).not.toContain('**表示名**');
		expect(body).not.toContain('OKAZU');
		expect(body).not.toContain('**申請の種類**');
		expect(body).not.toContain('個人情報');
		expect(body).not.toContain('full_name');
		expect(body).not.toContain('キュー');
		expect(body).toContain('承認した人: <@admin>');
	});

	it('承認すると元の action が approval つきで再実行される', async () => {
		const store = fakeStore();
		const created = await store.createPending({
			actionId: 'test.needsApproval',
			input: { target: 'okazu' },
			inputSignature: actionInputSignatureOf('test.needsApproval'),
			fields: [{ label: '内容', value: 'okazu を処理する' }],
			summary: 'okazu を処理する',
			requestedBy: member.id,
		});
		const reply = await dispatch({
			actor: admin,
			resolved: { kind: 'pending', verb: 'approve', pendingId: created.id },
			store,
			rest: testRest,
		});
		if (reply.kind !== 'reply') throw new Error('reply を期待した');
		const body = plainText(reply.components);
		expect(body).toContain('**承認しました: okazu を処理する**');
		expect(body).toContain('approved by admin');
		expect((await store.getPending(created.id))?.state).toBe('approved');
	});

	it('却下すると action は走らない', async () => {
		const store = fakeStore();
		const created = await store.createPending({
			actionId: 'test.needsApproval',
			input: { target: 'okazu' },
			inputSignature: actionInputSignatureOf('test.needsApproval'),
			fields: [{ label: '内容', value: 'okazu を処理する' }],
			summary: 'okazu を処理する',
			requestedBy: member.id,
		});
		const reply = await dispatch({
			actor: admin,
			resolved: { kind: 'pending', verb: 'deny', pendingId: created.id },
			store,
			rest: testRest,
		});
		if (reply.kind !== 'reply') throw new Error('reply を期待した');
		const body = plainText(reply.components);
		expect(body).toContain('**却下しました: okazu を処理する**');
		expect(body).toContain('却下した人: <@admin>');
		expect(body).toContain('内容');
		expect(JSON.stringify(reply.components)).not.toContain('test.needsApproval');
		expect((await store.getPending(created.id))?.state).toBe('denied');
	});

	it('pending は別の action と入力で追加できる（入部申請 -> register）', async () => {
		const store = fakeStore();
		defineTestAction({
			id: 'test.redirectsToApproval',
			description: 'test',
			permission: 'member',
			input: z.object({ name: z.string() }),
			async run(_ctx, input) {
				return {
					kind: 'pending',
					actionId: 'test.needsApproval' as ActionId,
					input: { target: input.name },
					summary: `${input.name} の申請`,
					fields: [{ label: '申請者', value: `<@${input.name}>` }],
				};
			},
		});
		await dispatch({
			actor: member,
			resolved: { kind: 'action', actionId: 'test.redirectsToApproval', input: { name: 'okazu' } },
			store,
			rest: testRest,
		});
		const pending = await store.listPending();
		expect(pending[0]?.actionId).toBe('test.needsApproval');
		if (!pending[0]) throw new Error('pending を期待した');
		const stored = await store.getPending(pending[0].id);
		expect(stored?.input).toEqual({ target: 'okazu' });
	});

	it('モーダル応答はそのまま返す（defer しない経路で使う）', async () => {
		defineTestAction({
			id: 'test.opensModal',
			description: 'test',
			permission: 'member',
			response: 'modal',
			input: z.object({}),
			async run() {
				return {
					kind: 'modal',
					modal: { custom_id: 'act:test.opensModal:', title: 'test', components: [] },
				};
			},
		});
		const reply = await dispatch({
			actor: member,
			resolved: { kind: 'action', actionId: 'test.opensModal', input: {} },
			store: fakeStore(),
			rest: testRest,
		});
		expect(reply.kind).toBe('modal');
	});

	it('未登録の action id は通知だけ返す', async () => {
		for (const actionId of ['nope', 'member.submit', 'member.apply.step2', 'member.apply.cancel']) {
			const reply = await dispatch({
				actor: admin,
				resolved: { kind: 'action', actionId, input: {} },
				store: fakeStore(),
				rest: testRest,
			});
			if (reply.kind !== 'error') throw new Error('error を期待した');
			expect(reply.code, actionId).toBe('invalid');
			expect(firstText(reply.components), actionId).toContain(`action \`${actionId}\` は登録されていません`);
		}
	});

	it('pending を返す action は API で pendingId、Discord で承認待ちビューになる', async () => {
		const apiStore = fakeStore();
		const apiResult = await dispatchActionForApi({ actor: member, store: apiStore, rest: testRest }, 'test.needsApproval', {
			target: 'okazu',
		});
		const pending = await apiStore.listPending();
		expect(apiResult.status).toBe('pending');
		expect(apiResult.pendingId).toBe(pending[0]?.id);
		expect(apiResult.message).toContain('承認待ち');

		const discordReply = await dispatch({
			actor: member,
			resolved: { kind: 'action', actionId: 'test.needsApproval', input: { target: 'okazu' } },
			store: fakeStore(),
			rest: testRest,
		});
		if (discordReply.kind !== 'reply') throw new Error('reply を期待した');
		expect(firstText(discordReply.components)).toContain('承認待ち');
	});

	it('API 経由なら案内を通さずに action を実行し、監査を残す', async () => {
		const store = fakeStore();
		const roleId = '123456789012345678';
		const result = await dispatchActionForApi({ actor: admin, store, rest: testRest }, 'gradeRole.set', {
			grade: 3,
			roleId,
		});

		expect(result.status).toBe('done');
		expect(result.message).toContain(roleId);
		expect((await store.getSettings()).gradeRoleIds[3]).toBe(roleId);
		expect(await store.listAudit()).toEqual([{ at: 0, actorId: admin.id, action: 'gradeRole.set', target: '3' }]);
	});

	it('member.grade の監査は action 内と二重にせず、対象を持つ', async () => {
		const store = fakeStore();
		const discordId = '111111111111111111';
		await store.upsertMember({ discordId, displayName: 'OKAZU', status: 'active', grade: 3 });
		const result = await dispatchActionForApi({ actor: admin, store, rest: testRest }, 'member.grade', {
			user: discordId,
		});

		expect(result.status).toBe('done');
		expect(await store.listAudit()).toEqual([{ at: 0, actorId: admin.id, action: 'member.grade', target: discordId }]);
	});
});

describe('action の成否を監査に残す', () => {
	function storeWithAudits(): { store: StoreApi; audits: AuditEntry[] } {
		const audits: AuditEntry[] = [];
		return {
			store: {
				...fakeStore(),
				async recordAudit(entry) {
					audits.push(entry);
				},
			} as StoreApi,
			audits,
		};
	}

	it('成功時の監査に申請の入力を残さない', async () => {
		const { store, audits } = storeWithAudits();
		const result = await dispatchActionForApi({ actor: admin, store, rest: testRest }, 'test.auditSuccess', {
			target: 'okazu',
			profile: { fullName: 'サンプル太郎', studentId: '12345678' },
		});

		expect(result.status).toBe('done');
		expect(result.code).toBeNull();
		expect(audits).toEqual([{ actorId: admin.id, action: 'test.auditSuccess', target: undefined, detail: { ok: true } }]);
	});

	it('error は ok:false と code を残す', async () => {
		const { store, audits } = storeWithAudits();
		const result = await dispatchActionForApi({ actor: admin, store, rest: testRest }, 'test.auditError', {
			target: 'okazu',
		});

		expect(result.status).toBe('error');
		expect(result.code).toBe('conflict');
		expect(audits).toEqual([
			{
				actorId: admin.id,
				action: 'test.auditError',
				target: undefined,
				detail: { ok: false, code: 'conflict' },
			},
		]);
	});

	it('modal を返す action は API では ok:false、監査は ok:true を残す', async () => {
		const { store, audits } = storeWithAudits();
		const result = await dispatchActionForApi({ actor: admin, store, rest: testRest }, 'test.auditModal', {});

		expect(result.status).toBe('error');
		expect(result.code).toBeNull();
		expect(result.pendingId).toBeNull();
		expect(result.message).toContain('モーダル');
		expect(audits).toEqual([{ actorId: admin.id, action: 'test.auditModal', target: undefined, detail: { ok: true } }]);
	});

	it('権限拒否は forbidden で ok:false を残す', async () => {
		const { store, audits } = storeWithAudits();
		const result = await dispatchActionForApi({ actor: member, store, rest: testRest }, 'test.adminOnly', {
			grade: 2,
		});

		expect(result.status).toBe('error');
		expect(result.code).toBe('forbidden');
		expect(audits).toEqual([{ actorId: member.id, action: 'test.adminOnly', target: '2', detail: { ok: false, code: 'forbidden' } }]);
	});

	it('入力が不正なら invalid で ok:false を残す', async () => {
		const { store, audits } = storeWithAudits();
		const result = await dispatchActionForApi({ actor: admin, store, rest: testRest }, 'test.adminOnly', {
			user: 'サンプル太郎',
			grade: 12345678,
		});

		expect(result.status).toBe('error');
		expect(result.code).toBe('invalid');
		expect(audits).toEqual([{ actorId: admin.id, action: 'test.adminOnly', target: undefined, detail: { ok: false, code: 'invalid' } }]);
	});

	it('未登録の action は invalid で ok:false を残す', async () => {
		const { store, audits } = storeWithAudits();
		const result = await dispatchActionForApi({ actor: admin, store, rest: testRest }, 'test.missing', {});

		expect(result.status).toBe('error');
		expect(result.code).toBe('invalid');
		expect(audits).toEqual([{ actorId: admin.id, action: 'test.missing', target: undefined, detail: { ok: false, code: 'invalid' } }]);
	});

	it('承認専用（internal）action は汎用実行では拒否され、実行されない', async () => {
		const { store, audits } = storeWithAudits();
		const run = vi.fn(async () => ({ kind: 'reply' as const, components: [] }));
		defineTestAction({
			id: 'test.internalOnly',
			description: 'test',
			permission: 'admin',
			internal: true,
			input: z.object({}),
			run,
		});

		const result = await dispatchActionForApi({ actor: admin, store, rest: testRest }, 'test.internalOnly', {});

		expect(result.status).toBe('error');
		expect(result.code).toBe('forbidden');
		expect(result.message).toContain('承認フロー');
		expect(run).not.toHaveBeenCalled();
		expect(audits).toEqual([
			{ actorId: admin.id, action: 'test.internalOnly', target: undefined, detail: { ok: false, code: 'forbidden' } },
		]);
	});

	it('登録されていない対象は invalid で ok:false を残す', async () => {
		const discordId = '111111111111111111';
		for (const actionId of ['member.grade', 'member.reset']) {
			const { store, audits } = storeWithAudits();
			const result = await dispatchActionForApi({ actor: admin, store, rest: testRest }, actionId, {
				user: discordId,
			});

			expect(result.status, actionId).toBe('error');
			expect(result.code, actionId).toBe('invalid');
			expect(audits, actionId).toEqual([
				{ actorId: admin.id, action: actionId, target: discordId, detail: { ok: false, code: 'invalid' } },
			]);
		}
	});

	it('削除するものが無い reset は invalid で ok:false を残す', async () => {
		const { store, audits } = storeWithAudits();
		const discordId = '111111111111111111';
		const result = await dispatchActionForApi({ actor: admin, store, rest: testRest }, 'member.reset', {
			user: discordId,
		});

		expect(result.status).toBe('error');
		expect(result.code).toBe('invalid');
		expect(audits).toEqual([{ actorId: admin.id, action: 'member.reset', target: discordId, detail: { ok: false, code: 'invalid' } }]);
	});

	it('承認待ちの入力形式が変わっていたら実行せずに期限切れにする', async () => {
		const { store, audits } = storeWithAudits();
		const run = vi.fn(async () => ({ kind: 'reply' as const, components: [] }));
		defineTestAction({
			id: 'test.signatureChanged',
			description: 'test',
			permission: 'member',
			input: z.object({ current: z.string() }),
			run,
		});
		const created = await store.createPending({
			actionId: 'test.signatureChanged',
			input: { legacy: 'okazu' },
			inputSignature: 'old-signature',
			fields: [{ label: '内容', value: '古い形式の申請' }],
			summary: '古い形式の申請',
			requestedBy: member.id,
		});

		const result = await resolvePendingForApi({ actor: admin, store, rest: testRest }, 'approve', created.id);

		expect(result.status).toBe('error');
		expect(result.code).toBe('conflict');
		expect(result.message).toContain('形式が変わった');
		expect(run).not.toHaveBeenCalled();
		expect((await store.getPending(created.id))?.state).toBe('expired');
		expect(audits).toContainEqual({
			actorId: admin.id,
			action: 'pending.expire',
			target: 'test.signatureChanged',
			detail: { pendingId: created.id, reason: 'unusable' },
		});
	});

	it('今のスキーマで読めても、署名が変わっていれば実行しない', async () => {
		const { store } = storeWithAudits();
		const run = vi.fn(async () => ({ kind: 'reply' as const, components: [{ type: 10 as const, content: 'done' }] }));
		defineTestAction({
			id: 'test.signatureCompatible',
			description: 'test',
			permission: 'member',
			input: z.object({ current: z.string() }),
			run,
		});
		const created = await store.createPending({
			actionId: 'test.signatureCompatible',
			input: { current: 'okazu' },
			inputSignature: 'old-signature',
			fields: [{ label: '内容', value: '互換に見える申請' }],
			summary: '互換に見える申請',
			requestedBy: member.id,
		});

		const result = await resolvePendingForApi({ actor: admin, store, rest: testRest }, 'approve', created.id);

		expect(result.status).toBe('error');
		expect(result.message).toContain('形式が変わった');
		expect(run).not.toHaveBeenCalled();
		expect((await store.getPending(created.id))?.state).toBe('expired');
	});

	it('入力形式が変わっていても却下はできる', async () => {
		const { store } = storeWithAudits();
		const run = vi.fn(async () => ({ kind: 'reply' as const, components: [] }));
		defineTestAction({
			id: 'test.signatureDeny',
			description: 'test',
			permission: 'member',
			input: z.object({ current: z.string() }),
			run,
		});
		const created = await store.createPending({
			actionId: 'test.signatureDeny',
			input: { legacy: 'okazu' },
			inputSignature: 'old-signature',
			fields: [{ label: '内容', value: '古い形式の申請' }],
			summary: '古い形式の申請',
			requestedBy: member.id,
		});

		const result = await resolvePendingForApi({ actor: admin, store, rest: testRest }, 'deny', created.id);

		expect(result.status).toBe('done');
		expect(run).not.toHaveBeenCalled();
		expect((await store.getPending(created.id))?.state).toBe('denied');
	});

	it('提供を終了した action の承認は期限切れにする', async () => {
		const { store } = storeWithAudits();
		const created = await store.createPending({
			actionId: 'test.removedAction',
			input: {},
			inputSignature: 'old-signature',
			fields: [{ label: '内容', value: '終了した操作の申請' }],
			summary: '終了した操作の申請',
			requestedBy: member.id,
		});

		const result = await resolvePendingForApi({ actor: admin, store, rest: testRest }, 'approve', created.id);

		expect(result.status).toBe('error');
		expect(result.code).toBe('conflict');
		expect(result.message).toContain('提供を終了');
		expect((await store.getPending(created.id))?.state).toBe('expired');
	});

	it('署名が一致しても読めない入力は期限切れにする', async () => {
		const { store } = storeWithAudits();
		defineTestAction({
			id: 'test.legacySignature',
			description: 'test',
			permission: 'member',
			input: z.object({ current: z.string() }),
			run: vi.fn(async () => ({ kind: 'reply' as const, components: [] })),
		});
		const created = await store.createPending({
			actionId: 'test.legacySignature',
			input: { legacy: 'okazu' },
			inputSignature: actionInputSignatureOf('test.legacySignature'),
			fields: [{ label: '内容', value: '読めない入力の申請' }],
			summary: '読めない入力の申請',
			requestedBy: member.id,
		});

		const result = await resolvePendingForApi({ actor: admin, store, rest: testRest }, 'approve', created.id);

		expect(result.status).toBe('error');
		expect(result.message).toContain('読み取れませんでした');
		expect((await store.getPending(created.id))?.state).toBe('expired');
	});

	it('承認で実行した action も監査に残し、code を返す', async () => {
		const { store, audits } = storeWithAudits();
		const created = await store.createPending({
			actionId: 'test.approvalError',
			input: { target: 'okazu' },
			inputSignature: actionInputSignatureOf('test.approvalError'),
			fields: [{ label: '内容', value: 'okazu を処理する' }],
			summary: 'okazu を処理する',
			requestedBy: member.id,
		});
		const result = await resolvePendingForApi({ actor: admin, store, rest: testRest }, 'approve', created.id);

		expect(result.status).toBe('error');
		expect(result.code).toBe('conflict');
		expect(audits).toEqual([
			{ actorId: admin.id, action: 'pending.approve', target: 'test.approvalError', detail: { pendingId: created.id } },
			{
				actorId: admin.id,
				action: 'test.approvalError',
				target: undefined,
				detail: { ok: false, code: 'conflict' },
			},
		]);
	});
});

describe('MCP/action からの承認待ち操作', () => {
	it('pending.approve action で承認し、監査を重複させない', async () => {
		const run = vi.fn(async () => ({ kind: 'reply' as const, components: [] }));
		defineTestAction({
			id: 'test.actionApprove',
			description: 'test',
			permission: 'admin',
			input: z.object({}),
			run,
		});
		const store = fakeStore();
		const created = await store.createPending({
			actionId: 'test.actionApprove',
			input: {},
			inputSignature: actionInputSignatureOf('test.actionApprove'),
			fields: [{ label: '内容', value: '承認する申請' }],
			summary: '承認する申請',
			requestedBy: member.id,
		});

		const result = await dispatchActionForApi({ actor: admin, store, rest: testRest }, 'pending.approve', { id: created.id });

		expect(result.status).toBe('done');
		expect(run).toHaveBeenCalledTimes(1);
		expect((await store.getPending(created.id))?.state).toBe('approved');
		const audits = await store.listAudit();
		expect(audits.map((entry) => entry.action)).toEqual(['pending.approve', 'test.actionApprove']);
	});

	it('pending.deny action で却下し、申請された操作は実行しない', async () => {
		const run = vi.fn(async () => ({ kind: 'reply' as const, components: [] }));
		defineTestAction({
			id: 'test.actionDeny',
			description: 'test',
			permission: 'admin',
			input: z.object({}),
			run,
		});
		const store = fakeStore();
		const created = await store.createPending({
			actionId: 'test.actionDeny',
			input: {},
			inputSignature: actionInputSignatureOf('test.actionDeny'),
			fields: [{ label: '内容', value: '却下する申請' }],
			summary: '却下する申請',
			requestedBy: member.id,
		});

		const result = await dispatchActionForApi({ actor: admin, store, rest: testRest }, 'pending.deny', { id: created.id });

		expect(result.status).toBe('done');
		expect(run).not.toHaveBeenCalled();
		expect((await store.getPending(created.id))?.state).toBe('denied');
		const audits = await store.listAudit();
		expect(audits.map((entry) => entry.action)).toEqual(['pending.deny']);
	});
});
