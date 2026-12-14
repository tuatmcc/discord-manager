import type { PendingAction } from '../../api';
import { pendingDisplay } from './pending-display';

export type PendingGroupId = 'member' | 'system';

export type PendingCategoryId = 'join' | 'update' | 'rollover' | 'reset' | 'unreachable' | 'other';

export type PendingCategory = {
	id: PendingCategoryId;
	group: PendingGroupId;
	label: string;
};

export type PendingGroup = {
	id: PendingGroupId;
	label: string;
	categories: (PendingCategory & { items: PendingAction[] })[];
	count: number;
};

const MEMBER_GROUP_LABEL = 'メンバーからの申請';
const SYSTEM_GROUP_LABEL = 'システム側の承認要求';

const JOIN_KIND = '入部申請';
const UPDATE_KIND = '部員情報の更新申請';

/**
 * 承認待ちを「誰から来た申請か」と「何の承認か」で分類する。
 * メンバー本人からの申請と、システム／管理者側の承認要求を混ぜないためのもの。
 */
export function pendingCategory(pending: PendingAction): PendingCategory {
	if (pending.actionId === 'member.register.execute') {
		const kind = pendingDisplay(pending).kind ?? (pending.summary.includes(UPDATE_KIND) ? UPDATE_KIND : JOIN_KIND);
		return kind === UPDATE_KIND ? { id: 'update', group: 'member', label: UPDATE_KIND } : { id: 'join', group: 'member', label: JOIN_KIND };
	}
	switch (pending.actionId) {
		case 'year.rollover.start':
			return { id: 'rollover', group: 'system', label: '一括進級' };
		case 'member.reset.execute':
			return { id: 'reset', group: 'system', label: '登録リセット' };
		case 'member.promotion.unreachable':
			return { id: 'unreachable', group: 'system', label: 'DMを送信できなかった人の確認' };
		default:
			return { id: 'other', group: 'system', label: 'その他' };
	}
}

const CATEGORY_ORDER: PendingCategoryId[] = ['join', 'update', 'rollover', 'reset', 'unreachable', 'other'];

const GROUP_LABELS: Record<PendingGroupId, string> = {
	member: MEMBER_GROUP_LABEL,
	system: SYSTEM_GROUP_LABEL,
};

/** 件数がある分類だけを、メンバー申請 → システム側承認要求の順でまとめる。 */
export function groupPending(pending: PendingAction[]): PendingGroup[] {
	const byCategory = new Map<PendingCategoryId, PendingCategory & { items: PendingAction[] }>();
	for (const item of pending) {
		const category = pendingCategory(item);
		const entry = byCategory.get(category.id) ?? { ...category, items: [] };
		entry.items.push(item);
		byCategory.set(category.id, entry);
	}

	const groups: PendingGroup[] = [];
	for (const groupId of ['member', 'system'] as const) {
		const categories = CATEGORY_ORDER.map((id) => byCategory.get(id)).filter(
			(entry): entry is PendingCategory & { items: PendingAction[] } => entry !== undefined && entry.group === groupId,
		);
		if (categories.length === 0) continue;
		groups.push({
			id: groupId,
			label: GROUP_LABELS[groupId],
			categories,
			count: categories.reduce((total, category) => total + category.items.length, 0),
		});
	}
	return groups;
}
