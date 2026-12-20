import { describe, expect, it } from 'vitest';
import type { SyncStatus } from '../../api';
import { syncBadges, syncButtonLabel, syncIndicator, syncQueuePending } from './members-sync';

function status(queue: Partial<SyncStatus['queue']>): SyncStatus {
	return {
		lastSyncedAt: 1_000,
		lastSyncSource: 'manual',
		queue: { queued: 0, done: 0, failed: 0, resyncing: 0, resyncFailed: 0, ...queue },
	};
}

describe('syncIndicator', () => {
	it('キューに待ちや失敗があれば状態を分ける', () => {
		expect(syncIndicator(status({}), 1_000)?.state).toBe('synced');
		expect(syncIndicator(status({ queued: 1 }), 1_000)?.state).toBe('pending');
		expect(syncIndicator(status({ resyncing: 1 }), 1_000)?.state).toBe('pending');
		expect(syncIndicator(status({ failed: 1 }), 1_000)?.state).toBe('failed');
		expect(syncIndicator(status({ resyncFailed: 1 }), 1_000)?.state).toBe('failed');
	});

	it('最終同期からの経過時間を渡された現在時刻で計算する', () => {
		expect(syncIndicator(status({}), 61_000)?.label).toBe('最終同期: 1分前（手動）');
	});
});

describe('syncBadges', () => {
	it('ロール変更待ちのバッジは出さない', () => {
		const labels = syncBadges(status({ queued: 3, resyncing: 1 })).map((badge) => badge.label);
		expect(labels).toEqual(['学年ロール再同期待ち 1 人']);
	});

	it('失敗は件数付きで出す', () => {
		expect(syncBadges(status({ failed: 2, resyncFailed: 1 }))).toEqual([
			{ label: '学年ロール再同期失敗 1 人', tone: 'failed' },
			{ label: 'ロール変更失敗 2 件', tone: 'failed' },
		]);
	});
});

describe('syncQueuePending', () => {
	it('再同期かロール変更の待ちがあれば true', () => {
		expect(syncQueuePending(undefined)).toBe(false);
		expect(syncQueuePending(status({}))).toBe(false);
		expect(syncQueuePending(status({ queued: 1 }))).toBe(true);
		expect(syncQueuePending(status({ resyncing: 1 }))).toBe(true);
		expect(syncQueuePending(status({ failed: 1 }))).toBe(false);
	});
});

describe('syncButtonLabel', () => {
	it('処理中は同期中、待ちがあればその件数を示す', () => {
		expect(syncButtonLabel(status({ queued: 3 }), true)).toBe('同期中…');
		expect(syncButtonLabel(status({ queued: 3 }), false)).toBe('ロール変更待ち 3 件');
		expect(syncButtonLabel(status({ resyncing: 2 }), false)).toBe('学年ロールを反映中…');
		expect(syncButtonLabel(status({}), false)).toBe('今すぐ同期');
		expect(syncButtonLabel(undefined, false)).toBe('今すぐ同期');
	});
});
