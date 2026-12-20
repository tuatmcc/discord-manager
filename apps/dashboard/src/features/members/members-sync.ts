import type { SyncStatus } from '../../api';
import { compactTimeAgo, formatJst } from '../../format';

export type SyncIndicatorState = 'unknown' | 'synced' | 'pending' | 'failed';

export type SyncIndicator = { state: SyncIndicatorState; label: string; title?: string };
export type SyncBadge = { label: string; tone: 'pending' | 'failed' };

export function syncIndicator(status: SyncStatus | undefined, now: number): SyncIndicator | null {
	if (status === undefined) return null;
	if (status.lastSyncedAt === null || status.lastSyncSource === null) {
		return { state: 'unknown', label: 'まだ同期されていません' };
	}
	const { queue } = status;
	const state: SyncIndicatorState =
		queue.resyncFailed > 0 || queue.failed > 0 ? 'failed' : queue.resyncing > 0 || queue.queued > 0 ? 'pending' : 'synced';
	const source = status.lastSyncSource === 'auto' ? '自動' : '手動';
	return {
		state,
		label: `最終同期: ${compactTimeAgo(now - status.lastSyncedAt)}（${source}）`,
		title: `${formatJst(status.lastSyncedAt)} に同期`,
	};
}

export function syncBadges(status: SyncStatus | undefined): SyncBadge[] {
	if (status === undefined) return [];
	const { queue } = status;
	const badges: SyncBadge[] = [];
	if (queue.resyncing > 0) badges.push({ label: `学年ロール再同期待ち ${queue.resyncing} 人`, tone: 'pending' });
	if (queue.resyncFailed > 0) badges.push({ label: `学年ロール再同期失敗 ${queue.resyncFailed} 人`, tone: 'failed' });
	if (queue.failed > 0) badges.push({ label: `ロール変更失敗 ${queue.failed} 件`, tone: 'failed' });
	return badges;
}

export function syncQueuePending(status: SyncStatus | undefined): boolean {
	if (status === undefined) return false;
	const { queue } = status;
	return queue.resyncing > 0 || queue.queued > 0;
}

export function syncButtonLabel(status: SyncStatus | undefined, pending: boolean): string {
	if (pending) return '同期中…';
	if (status === undefined) return '今すぐ同期';
	if (status.queue.queued > 0) return `ロール変更待ち ${status.queue.queued} 件`;
	if (status.queue.resyncing > 0) return '学年ロールを反映中…';
	return '今すぐ同期';
}
