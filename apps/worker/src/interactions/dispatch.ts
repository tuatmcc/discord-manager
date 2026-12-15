import { resolvePendingAction, runActionWithAudit, type ActionExecutionContext } from '../actions/execute';
import type { Reply } from '../actions/types';
import { container, text, truncate } from '../discord/components';
import type { ResolvedInteraction } from './resolve';

const DASHBOARD_ONLY_ACTIONS = new Map([
	['member.roles.set', '学年ロールの対応付けは、ダッシュボードの「学年ロール」で変更できます。'],
	['member.roles.clear', '学年ロールの対応付けは、ダッシュボードの「学年ロール」で変更できます。'],
	['member.roles.show', '学年ロールの対応は、ダッシュボードの「学年ロール」で確認できます。'],
	['member.roles.sync', '個人のロール再同期は、ダッシュボードの部員詳細から行えます。'],
	['member.roles.syncAll', 'ロールの再同期は、ダッシュボードのロール同期にある「全員を再同期」から実行できます。'],
	['member.membership.sync', '在籍同期は、ダッシュボードの部員一覧から実行できます。'],
	['member.sync_roles', 'ロールの再同期は、ダッシュボードのロール同期にある「全員を再同期」から実行できます。'],
	['member.grade', '学年の変更は、ダッシュボードの部員詳細から行えます。'],
	['year.rollover', '一括進級は、ダッシュボードの概要にある「年次更新」から始められます。'],
]);

type InteractionDispatchArgs = ActionExecutionContext & { resolved: ResolvedInteraction };

function notice(body: string): Reply {
	return { kind: 'reply', components: [container([text(truncate(body))])] };
}

export async function dispatch(args: InteractionDispatchArgs): Promise<Reply> {
	const { resolved } = args;

	try {
		if (resolved.kind === 'pending') {
			return await resolvePendingAction(args, resolved.verb, resolved.pendingId);
		}

		const dashboardOnly = DASHBOARD_ONLY_ACTIONS.get(resolved.actionId);
		if (dashboardOnly) return notice(dashboardOnly);

		const { reply } = await runActionWithAudit(args, resolved.actionId, resolved.input);
		return reply;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error('dispatch failed', { actionId: resolved.kind === 'action' ? resolved.actionId : resolved.verb, message });
		return notice(`処理に失敗しました。\n\`${message}\``);
	}
}
