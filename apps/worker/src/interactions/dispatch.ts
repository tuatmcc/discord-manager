import { resolvePendingAction, runActionWithAudit, type ActionExecutionContext } from '../actions/execute';
import type { Reply } from '../actions/types';
import { container, text, truncate } from '../discord/components';
import type { ResolvedInteraction } from './resolve';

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

type InteractionDispatchArgs = ActionExecutionContext & { resolved: ResolvedInteraction };

function notice(body: string): Reply {
	return { kind: 'reply', components: [container([text(truncate(body))])] };
}

/** interaction を action に解決して実行する。Discord 固有の案内を返す。 */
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
		return notice(`処理に失敗した。\n\`${message}\``);
	}
}
