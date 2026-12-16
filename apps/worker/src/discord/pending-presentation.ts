import type { PendingActionView, PendingField } from '../domain/types';

export type PendingPresentationSource = Pick<PendingActionView, 'fields' | 'summary'> & {
	input?: Record<string, unknown>;
};

function containsProfile(input: Record<string, unknown> | undefined): boolean {
	const profile = input?.profile;
	return typeof profile === 'object' && profile !== null && Object.keys(profile).length > 0;
}

/**
 * Discord の承認チャンネルに出してよい項目。申請内容に個人情報が含まれる場合は
 * 項目名だけの行を落とす（実値はダッシュボードで確認する）。
 */
export function visiblePendingFields(pending: PendingPresentationSource): PendingField[] {
	const dropProfile = containsProfile(pending.input);
	return pending.fields.filter((field) => !(dropProfile && field.label === '個人情報'));
}

/** summary の見出し行を、Discord のタイトルとして表示できる素の文字列にする。 */
export function pendingTitle(pending: Pick<PendingActionView, 'summary'>): string {
	const first = pending.summary.split('\n')[0] ?? '';
	return first.replaceAll('**', '').trim() || '承認待ち';
}

const TITLE_FIELD_LABELS = new Set(['申請の種類', '申請者', '対象', '対象年度']);

/** 見出しに含まれる項目を除き、タイトルと重複しない項目だけを返す。 */
export function pendingDetailFields(pending: PendingPresentationSource): PendingField[] {
	const title = pendingTitle(pending);
	return visiblePendingFields(pending).filter((field) => {
		if (!TITLE_FIELD_LABELS.has(field.label)) return true;
		const value = field.value.trim();
		return value === '' || !title.includes(value);
	});
}
