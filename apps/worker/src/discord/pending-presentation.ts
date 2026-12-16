import type { PendingActionView, PendingField } from '../domain/types';

type PendingFieldsSource = Pick<PendingActionView, 'fields' | 'summary'>;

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

/** 申請の種類。項目が無ければ見出しの「:」より前を使い、それも無ければ null。 */
export function pendingKind(pending: PendingFieldsSource): string | null {
	const kind = pending.fields.find((field) => field.label === '申請の種類')?.value.trim();
	if (kind) return kind;
	const title = pendingTitle(pending);
	const colon = title.indexOf(':');
	return colon > 0 ? title.slice(0, colon).trim() : null;
}

/** 決着後のタイトル。何を承認・却下したかが単独で分かるようにする。 */
export function resolvedPendingTitle(state: 'approved' | 'denied' | 'expired', pending: PendingFieldsSource): string {
	const kind = pendingKind(pending);
	const verb = state === 'approved' ? '承認しました' : state === 'denied' ? '却下しました' : '期限切れ';
	if (kind !== null) return state === 'expired' ? `${kind}は期限切れ` : `${kind}を${verb}`;
	return `${verb}: ${pendingTitle(pending)}`;
}

/**
 * 決着後の結果カードに並べる項目。申請の種類はタイトルに出すので落とし、
 * 申請者と表示名は1行にまとめる。
 */
export function resolvedPendingFields(pending: PendingPresentationSource): PendingField[] {
	const fields = visiblePendingFields(pending);
	const displayName = fields.find((field) => field.label === '表示名')?.value.trim() ?? '';
	const hasRequester = fields.some((field) => field.label === '申請者');
	const mergeName = displayName !== '' && hasRequester;
	const result: PendingField[] = [];
	for (const field of fields) {
		if (field.label === '申請の種類') continue;
		if (mergeName && field.label === '表示名') continue;
		if (mergeName && field.label === '申請者') {
			const base = field.value.trim();
			result.push({ ...field, value: base.includes(displayName) ? base : `${base}（${displayName}）` });
			continue;
		}
		result.push(field);
	}
	return result;
}
