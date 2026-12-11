// action モジュールは defineAction() の副作用で registry に登録される。
// ここで import しないと本番バンドルに action が入らず、実行時に「登録されていない」になる。
import '../actions';
import { getAction } from '../actions/registry';
import type { ActionErrorCode, Actor, Reply } from '../actions/types';
import type { GuildAgentApi } from '../agent/api';
import type { PendingAction, PendingField } from '../agent/types';
import { ButtonStyle, type APIMessageTopLevelComponent } from 'discord-api-types/v10';
import { logError } from '../errors';
import { container, plainText, text, textButton, truncate } from '../discord/components';
import { detailView } from '../discord/views';
import type { DiscordRest } from '../discord/rest';
import { encodeComponentId, type ResolvedInteraction } from './resolve';

const PENDING_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** 撤去した入部モーダルの action。古いメッセージのボタンに案内を返すために持つ。 */
const LEGACY_APPLY_ACTIONS = new Set([
	'member.submit',
	'member.submit.step2',
	'member.submit.step3',
	'member.apply.step2',
	'member.apply.step3',
	'member.apply.cancel',
]);

/**
 * ダッシュボードに移した操作。コマンドの再登録より先に deploy されても案内できるようにする。
 * 結果を返さない（設定やキューを変えるだけの）操作はコマンドに置かない方針。
 */
const DASHBOARD_ONLY_ACTIONS = new Map([
	['member.roles.set', '学年ロールの対応づけはダッシュボードの「学年ロール」で変える。'],
	['member.roles.clear', '学年ロールの対応づけはダッシュボードの「学年ロール」で変える。'],
	['member.roles.show', '学年ロールの対応はダッシュボードの「学年ロール」で確認できる。'],
	['member.grade', '学年の変更はダッシュボードの部員詳細から行う。'],
	['member.leave', '退部はダッシュボードの部員詳細から行う。'],
	['member.sync_roles', 'ロールの再同期はダッシュボードのロール同期から「全員を再同期」で積める。'],
	['year.snapshot', '年度のスナップショットはダッシュボードの「年度」から記録する。'],
	['year.rollover', '4月の進級確認はダッシュボードの「年度」から始める。'],
]);

export type DispatchArgs = {
	env: Env;
	guildId: string;
	/** リクエストの origin（Web フォームの URL を組み立てる）。 */
	origin?: string;
	actor: Actor;
	ledger: GuildAgentApi;
	rest: DiscordRest;
	defer?: (task: Promise<unknown>) => void;
};

export type InteractionDispatchArgs = DispatchArgs & { resolved: ResolvedInteraction };

function notice(body: string): Reply {
	return { kind: 'reply', components: [container([text(truncate(body))])] };
}

function errorNotice(code: ActionErrorCode, body: string): Reply {
	return { kind: 'error', code, components: [container([text(truncate(body))])] };
}

type ReplyView = { kind: 'reply'; components: APIMessageTopLevelComponent[] };

/** 承認待ちの表示項目。古い申請など項目が無いものは summary を1項目として出す。 */
function pendingFields(pending: PendingAction): PendingField[] {
	return pending.fields.length > 0 ? pending.fields : [{ label: '内容', value: pending.summary }];
}

function pendingView(args: { pending: PendingAction; canApprove: boolean; title?: string; footer?: string }): ReplyView {
	const buttons = args.canApprove
		? [
				textButton(encodeComponentId('pending.approve', args.pending.id), '承認', ButtonStyle.Success),
				textButton(encodeComponentId('pending.deny', args.pending.id), '却下', ButtonStyle.Danger),
			]
		: [];
	return {
		kind: 'reply',
		components: detailView({
			title: args.title ?? '承認待ち',
			fields: pendingFields(args.pending),
			footer: args.footer ?? (args.canApprove ? '承認すると実行する。内容を確認してから押してくれ。' : '管理者が承認するまで待ってくれ。'),
			buttons,
		}),
	};
}

async function runActionById(
	args: DispatchArgs,
	actionId: string,
	rawInput: Record<string, unknown>,
	approval: { approvedBy: string } | null,
): Promise<{ reply: Reply; pending: PendingAction | null }> {
	const action = getAction(actionId);
	if (!action) {
		// 撤去した入部モーダルのボタンが古いメッセージに残っていることがある。
		if (LEGACY_APPLY_ACTIONS.has(actionId)) {
			return {
				reply: errorNotice('invalid', '入部申請は Web フォームに移った。`/member apply` から開き直してくれ。'),
				pending: null,
			};
		}
		return { reply: errorNotice('invalid', `action \`${actionId}\` は登録されていない。`), pending: null };
	}

	if (action.permission === 'admin' && !args.actor.isAdmin) {
		return { reply: errorNotice('forbidden', 'この操作には管理者権限が要る。'), pending: null };
	}

	const parsed = action.input.safeParse(rawInput);
	if (!parsed.success) {
		return {
			reply: errorNotice(
				'invalid',
				`入力が不正。\n${parsed.error.issues.map((issue) => `- ${issue.path.join('.') || '(root)'}: ${issue.message}`).join('\n')}`,
			),
			pending: null,
		};
	}

	const result = await action.run(
		{
			env: args.env,
			guildId: args.guildId,
			origin: args.origin,
			actor: args.actor,
			ledger: args.ledger,
			rest: args.rest,
			approval,
		},
		parsed.data,
	);

	if (result.kind === 'pending') {
		const pending = await args.ledger.createPending({
			// 承認後に別の action を走らせたいことがある（入部申請 -> register.execute など）。
			actionId: result.actionId ?? action.id,
			input: result.input ?? rawInput,
			fields: result.fields,
			summary: result.summary,
			requestedBy: args.actor.id,
			ttlMs: PENDING_TTL_MS,
		});
		return { reply: pendingView({ pending, canApprove: args.actor.isAdmin }), pending };
	}
	return { reply: result, pending: null };
}

async function handlePending(args: DispatchArgs, verb: 'approve' | 'deny', pendingId: string): Promise<Reply> {
	if (!args.actor.isAdmin) return errorNotice('forbidden', 'この操作には管理者権限が要る。');

	const pending = await args.ledger.getPending(pendingId);
	if (!pending) return errorNotice('invalid', '対象の申請が見つからない。');
	if (pending.state !== 'open') return errorNotice('conflict', `この申請はすでに \`${pending.state}\` になっている。`);
	if (pending.expiresAt < Date.now()) {
		await args.ledger.resolvePending(pendingId, 'expired', args.actor.id);
		const view = pendingView({
			pending,
			canApprove: false,
			title: '期限切れ',
			footer: 'この申請は期限切れ。もう一度申請からやり直してくれ。',
		});
		return { kind: 'error', code: 'conflict', components: view.components };
	}

	if (verb === 'deny') {
		await args.ledger.resolvePending(pendingId, 'denied', args.actor.id);
		await args.ledger.recordAudit({ actorId: args.actor.id, action: 'pending.deny', target: pending.actionId, detail: { pendingId } });
		return pendingView({ pending, canApprove: false, title: '却下した', footer: `却下: <@${args.actor.id}>` });
	}

	await args.ledger.resolvePending(pendingId, 'approved', args.actor.id);
	await args.ledger.recordAudit({ actorId: args.actor.id, action: 'pending.approve', target: pending.actionId, detail: { pendingId } });

	const action = getAction(pending.actionId);
	if (action?.background === true && args.defer) {
		const task = runActionWithAudit(args, pending.actionId, pending.input, { approvedBy: args.actor.id }).catch((error: unknown) =>
			logError('background action failed', error, { actionId: pending.actionId, pendingId }),
		);
		args.defer(task);
		return notice('承認した。時間のかかる処理なので裏で続ける。DM を送れなかった人だけ承認待ちに積まれる。');
	}

	const { reply } = await runActionWithAudit(args, pending.actionId, pending.input, { approvedBy: args.actor.id });
	return reply;
}

/**
 * 承認・却下を API（dashboard）から行うための入口。
 *
 * 表示は Components v2 ではなく素のテキストで返す。Discord に何も送らないので、
 * dashboard から承認してもギルドに通知は飛ばない。
 */
export async function resolvePendingForApi(
	args: DispatchArgs,
	verb: 'approve' | 'deny',
	pendingId: string,
): Promise<{ ok: boolean; message: string; code: ActionErrorCode | null }> {
	try {
		const reply = await handlePending(args, verb, pendingId);
		return {
			ok: reply.kind !== 'error',
			message: reply.kind === 'modal' ? 'モーダルは返せない。' : plainText(reply.components),
			code: reply.kind === 'error' ? reply.code : null,
		};
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error('pending resolve failed for api', { verb, pendingId, message });
		return { ok: false, message: `処理に失敗した。\n\`${message}\``, code: null };
	}
}

function auditTarget(input: Record<string, unknown>): string | undefined {
	if (typeof input.user === 'string') return input.user;
	if (typeof input.grade === 'number') return String(input.grade);
	return undefined;
}

export async function runActionWithAudit(
	args: DispatchArgs,
	actionId: string,
	input: Record<string, unknown>,
	approval: { approvedBy: string } | null = null,
): Promise<{ reply: Reply; pending: PendingAction | null }> {
	const result = await runActionById(args, actionId, input, approval);
	await args.ledger.recordAudit({
		actorId: args.actor.id,
		action: actionId,
		target: auditTarget(input),
		detail: result.reply.kind === 'error' ? { input, ok: false, code: result.reply.code } : { input, ok: true },
	});
	return result;
}

export async function dispatchActionForApi(
	args: DispatchArgs,
	actionId: string,
	input: Record<string, unknown>,
): Promise<{ ok: boolean; message: string; pendingId: string | null; code: ActionErrorCode | null }> {
	try {
		const { reply, pending } = await runActionWithAudit(args, actionId, input);
		return {
			ok: reply.kind === 'reply',
			message: reply.kind === 'modal' ? 'モーダルは返せない。' : plainText(reply.components),
			pendingId: pending?.id ?? null,
			code: reply.kind === 'error' ? reply.code : null,
		};
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error('dispatch failed for api', { actionId, message });
		return { ok: false, message: `処理に失敗した。\n\`${message}\``, pendingId: null, code: null };
	}
}

/** interaction を action に解決して実行する。ここが操作層の入口。 */
export async function dispatch(args: InteractionDispatchArgs): Promise<Reply> {
	const { resolved } = args;

	try {
		if (resolved.kind === 'pending') {
			return await handlePending(args, resolved.verb, resolved.pendingId);
		}

		const dashboardOnly = DASHBOARD_ONLY_ACTIONS.get(resolved.actionId);
		if (dashboardOnly) return notice(dashboardOnly);

		const { reply } = await runActionWithAudit(args, resolved.actionId, resolved.input);
		return reply;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error('dispatch failed', { actionId: resolved.kind === 'action' ? resolved.actionId : resolved.verb, message });
		return notice(`処理に失敗した。\n\`${message}\``);
	}
}
