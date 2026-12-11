// action モジュールは defineAction() の副作用で registry に登録される。
import './index';
import { getAction } from './registry';
import type { ActionContext, ActionErrorCode, Reply } from './types';
import type { PendingAction, PendingField } from '../domain/types';
import { ButtonStyle, type APIMessageTopLevelComponent } from 'discord-api-types/v10';
import { logError } from '../errors';
import { container, text, textButton, truncate } from '../discord/components';
import { encodeComponentId } from '../discord/component-id';
import { detailView } from '../discord/views';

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

export type ActionExecutionContext = Omit<ActionContext, 'approval'> & {
	defer?: (task: Promise<unknown>) => void;
};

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
	args: ActionExecutionContext,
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

export async function resolvePendingAction(args: ActionExecutionContext, verb: 'approve' | 'deny', pendingId: string): Promise<Reply> {
	if (!args.actor.isAdmin) return errorNotice('forbidden', 'この操作には管理者権限が要る。');

	const pending = await args.ledger.getPending(pendingId);
	if (!pending) return errorNotice('invalid', '対象の申請が見つからない。');
	if (pending.state !== 'open') return errorNotice('conflict', `この申請はすでに \`${pending.state}\` になっている。`);
	const state = pending.expiresAt < Date.now() ? 'expired' : verb === 'deny' ? 'denied' : 'approved';
	if (!(await args.ledger.resolvePending(pendingId, state, args.actor.id))) {
		return errorNotice('conflict', 'この申請はすでに処理された。');
	}

	if (state === 'expired') {
		const view = pendingView({
			pending,
			canApprove: false,
			title: '期限切れ',
			footer: 'この申請は期限切れ。もう一度申請からやり直してくれ。',
		});
		return { kind: 'error', code: 'conflict', components: view.components };
	}

	if (state === 'denied') {
		await args.ledger.recordAudit({ actorId: args.actor.id, action: 'pending.deny', target: pending.actionId, detail: { pendingId } });
		return pendingView({ pending, canApprove: false, title: '却下した', footer: `却下: <@${args.actor.id}>` });
	}

	await args.ledger.recordAudit({ actorId: args.actor.id, action: 'pending.approve', target: pending.actionId, detail: { pendingId } });

	const action = getAction(pending.actionId);
	if (action?.background === true && args.defer) {
		const task = runActionWithAudit(args, pending.actionId, pending.input, { approvedBy: args.actor.id }).catch((error: unknown) =>
			logError('background action failed', error, { actionId: pending.actionId, pendingId }),
		);
		args.defer(task);
		return {
			kind: 'reply',
			components: [container([text('承認した。時間のかかる処理なので裏で続ける。DM を送れなかった人だけ承認待ちに積まれる。')])],
		};
	}

	const { reply } = await runActionWithAudit(args, pending.actionId, pending.input, { approvedBy: args.actor.id });
	return reply;
}

function auditTarget(input: Record<string, unknown>): string | undefined {
	if (typeof input.user === 'string' && /^\d{17,20}$/.test(input.user)) return input.user;
	if (typeof input.grade === 'number' && Number.isInteger(input.grade) && input.grade >= 1 && input.grade <= 99) return String(input.grade);
	return undefined;
}

export async function runActionWithAudit(
	args: ActionExecutionContext,
	actionId: string,
	input: Record<string, unknown>,
	approval: { approvedBy: string } | null = null,
): Promise<{ reply: Reply; pending: PendingAction | null }> {
	const result = await runActionById(args, actionId, input, approval);
	await args.ledger.recordAudit({
		actorId: args.actor.id,
		action: actionId,
		target: auditTarget(input),
		detail: result.reply.kind === 'error' ? { ok: false, code: result.reply.code } : { ok: true },
	});
	return result;
}
