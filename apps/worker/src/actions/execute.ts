import './index';
import { actionInputSignature, getAction, isPendingExecutable } from './registry';
import type { ActionContext, ActionErrorCode, Reply } from './types';
import type { PendingAction, PendingField } from '../domain/types';
import { ButtonStyle, type APIMessageTopLevelComponent } from 'discord-api-types/v10';
import { logError } from '../discord/errors';
import { container, text, textButton, truncate } from '../discord/components';
import { isStoredGrade } from '../domain/grade';
import { encodeComponentId } from '../discord/component-id';
import { notifyPendingApproval } from '../discord/pending-notification';
import { detailView } from '../discord/views';

const PENDING_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 撤去済み入部モーダルの custom_id。Discord に残った古いボタンは送信時の custom_id をそのまま送るため、案内を返す。
 * https://discord.com/developers/docs/interactions/receiving-and-responding
 */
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

function formatIssues(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
	return error.issues.map((issue) => `- ${issue.path.join('.') || '(root)'}: ${issue.message}`).join('\n');
}

/** DB には JSON で保存するので、保存後の形に合わせて入力を凍結する。 */
function freezeInput(value: unknown): Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new Error('action input must be an object');
	}
	return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function pendingFieldsOrSummary(pending: PendingAction): PendingField[] {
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
			fields: pendingFieldsOrSummary(args.pending),
			footer:
				args.footer ??
				(args.canApprove ? '承認すると実行します。内容を確認してから押してください。' : '管理者が承認するまでお待ちください。'),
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
		if (LEGACY_APPLY_ACTIONS.has(actionId)) {
			return {
				reply: errorNotice('invalid', '入部申請は Web フォームに移りました。`/member apply` から開き直してください。'),
				pending: null,
			};
		}
		return { reply: errorNotice('invalid', `action \`${actionId}\` は登録されていません。`), pending: null };
	}

	if (action.permission === 'admin' && !args.actor.isAdmin) {
		return { reply: errorNotice('forbidden', 'この操作には管理者権限が必要です。'), pending: null };
	}

	const parsed = action.input.safeParse(rawInput);
	if (!parsed.success) {
		return { reply: errorNotice('invalid', `入力内容に誤りがあります。\n${formatIssues(parsed.error)}`), pending: null };
	}

	const result = await action.run(
		{
			guildId: args.guildId,
			origin: args.origin,
			actor: args.actor,
			guildStore: args.guildStore,
			rest: args.rest,
			approval,
		},
		parsed.data,
	);

	if (result.kind === 'pending') {
		const pendingActionId = result.actionId ?? action.id;
		const pendingAction = getAction(pendingActionId);
		if (!pendingAction) {
			return { reply: errorNotice('invalid', `action \`${pendingActionId}\` は登録されていません。`), pending: null };
		}
		const parsedPending = pendingAction.input.safeParse(result.input ?? rawInput);
		if (!parsedPending.success) {
			return {
				reply: errorNotice('invalid', `承認待ちにする入力が正しくありません。\n${formatIssues(parsedPending.error)}`),
				pending: null,
			};
		}

		const pending = await args.guildStore.createPending({
			actionId: pendingActionId,
			input: freezeInput(parsedPending.data),
			inputSignature: actionInputSignature(pendingAction),
			fields: result.fields,
			summary: result.summary,
			requestedBy: args.actor.id,
			ttlMs: PENDING_TTL_MS,
		});
		try {
			const channelId = (await args.guildStore.getSettings()).approvalChannelId;
			if (channelId !== null) await notifyPendingApproval({ channelId, rest: args.rest, pending });
		} catch (error) {
			logError('pending notification failed', error, { pendingId: pending.id });
		}
		return { reply: pendingView({ pending, canApprove: args.actor.isAdmin }), pending };
	}
	return { reply: result, pending: null };
}

const PENDING_STATE_LABELS: Record<string, string> = {
	open: '承認待ち',
	approved: '承認済み',
	denied: '却下済み',
	expired: '期限切れ',
};

/**
 * 承認待ちを作った時点の入力形式と、いまの action が食い違っていないかを見る。
 * 互換な変更（任意項目の追加など）は通し、読めない変更だけを止める。
 */
function pendingUnusableReason(pending: PendingAction, action: ReturnType<typeof getAction>): string | null {
	if (!action) return 'この申請の操作は提供を終了しました。もう一度申請してください。';
	if (isPendingExecutable(pending)) return null;
	const signature = pending.inputSignature;
	if (signature !== null && signature !== undefined && signature !== actionInputSignature(action)) {
		return 'この申請は作成後に操作の形式が変わったため実行できません。お手数ですがもう一度申請してください。';
	}
	return 'この申請の内容を読み取れませんでした。もう一度申請してください。';
}

export async function resolvePendingAction(args: ActionExecutionContext, verb: 'approve' | 'deny', pendingId: string): Promise<Reply> {
	if (!args.actor.isAdmin) return errorNotice('forbidden', 'この操作には管理者権限が必要です。');

	const pending = await args.guildStore.getPending(pendingId);
	if (!pending) return errorNotice('invalid', '対象の申請が見つかりません。');
	if (pending.state !== 'open') {
		const label = PENDING_STATE_LABELS[pending.state] ?? pending.state;
		return errorNotice('conflict', `この申請はすでに「${label}」になっています。`);
	}
	const action = getAction(pending.actionId);
	const expired = pending.expiresAt < Date.now();
	// 期限切れを先に扱い、却下は実行を伴わないので入力形式が変わっていてもそのまま通す。
	const unusable = expired || verb === 'deny' ? null : pendingUnusableReason(pending, action);
	const state = expired || unusable !== null ? 'expired' : verb === 'deny' ? 'denied' : 'approved';
	if (!(await args.guildStore.resolvePending(pendingId, state, args.actor.id))) {
		return errorNotice('conflict', 'この申請はすでに処理されています。');
	}

	if (state === 'expired') {
		if (unusable !== null) {
			await args.guildStore.recordAudit({
				actorId: args.actor.id,
				action: 'pending.expire',
				target: pending.actionId,
				detail: { pendingId, reason: 'unusable' },
			});
			return errorNotice('conflict', unusable);
		}
		const view = pendingView({
			pending,
			canApprove: false,
			title: '期限切れ',
			footer: 'この申請は期限切れです。もう一度申請からやり直してください。',
		});
		return { kind: 'error', code: 'conflict', components: view.components };
	}

	if (state === 'denied') {
		await args.guildStore.recordAudit({ actorId: args.actor.id, action: 'pending.deny', target: pending.actionId, detail: { pendingId } });
		return pendingView({ pending, canApprove: false, title: '却下しました', footer: `却下した人: <@${args.actor.id}>` });
	}

	await args.guildStore.recordAudit({ actorId: args.actor.id, action: 'pending.approve', target: pending.actionId, detail: { pendingId } });

	if (action?.background === true && args.defer) {
		const task = runActionWithAudit(args, pending.actionId, pending.input, { approvedBy: args.actor.id }).catch((error: unknown) =>
			logError('background action failed', error, { actionId: pending.actionId, pendingId }),
		);
		args.defer(task);
		return {
			kind: 'reply',
			components: [container([text('承認しました。時間のかかる処理なので裏で続けます。DM を送れなかった人だけ承認待ちに追加されます。')])],
		};
	}

	const { reply } = await runActionWithAudit(args, pending.actionId, pending.input, { approvedBy: args.actor.id });
	return reply;
}

function auditTarget(input: Record<string, unknown>): string | undefined {
	if (typeof input.user === 'string' && /^\d{17,20}$/.test(input.user)) return input.user;
	if (typeof input.grade === 'number' && isStoredGrade(input.grade)) return String(input.grade);
	return undefined;
}

export async function runActionWithAudit(
	args: ActionExecutionContext,
	actionId: string,
	input: Record<string, unknown>,
	approval: { approvedBy: string } | null = null,
): Promise<{ reply: Reply; pending: PendingAction | null }> {
	const result = await runActionById(args, actionId, input, approval);
	await args.guildStore.recordAudit({
		actorId: args.actor.id,
		action: actionId,
		target: auditTarget(input),
		detail: result.reply.kind === 'error' ? { ok: false, code: result.reply.code } : { ok: true },
	});
	return result;
}
