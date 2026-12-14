import type { PendingAction } from '../../api';
import { compactTime, profileLabel } from '../../format';

const KIND_LABEL = '申請の種類';
const NAME_LABEL = '表示名';
const REQUESTER_LABEL = '申請者';
const LEGACY_PROFILE_LABEL = '個人情報';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type ExpiryTone = 'normal' | 'soon' | 'urgent' | 'expired';

export type PendingDisplay = {
	/** 申請の種類（入部申請など）。項目がなければ null。 */
	kind: string | null;
	title: string;
	/** `@` 付きの Discord ユーザー ID。分からなければ null。 */
	requester: string | null;
	fields: { label: string; value: string; emphasis: boolean }[];
	/** 申請された個人情報。承認判断のためダッシュボードだけで表示する。 */
	profile: { label: string; value: string }[];
	/** 項目に含まれない補足（承認時の注意など）。 */
	notes: string[];
};

/** メンションと Markdown を、ダッシュボードで読める素の文字列にする。 */
function readableText(value: string): string {
	return value
		.replaceAll('**', '')
		.replace(/<@!?(\d+)>/g, '@$1')
		.trim();
}

function fieldValue(pending: PendingAction, label: string): string | null {
	const value = pending.fields.find((field) => field.label === label)?.value;
	return value === undefined ? null : readableText(value);
}

export function pendingDisplay(pending: PendingAction): PendingDisplay {
	const summaryLines = pending.summary
		.split('\n')
		.map(readableText)
		.filter((line) => line !== '');
	const fieldLines = new Set(pending.fields.map((field) => readableText(`${field.label}: ${field.value}`)));
	const requester = fieldValue(pending, REQUESTER_LABEL);
	// 旧形式の入部申請は「個人情報」項目に項目名だけを持つ。実値の表示に置き換える。
	const hasProfile = Object.keys(pending.profile).length > 0;
	const definedFields = pending.fields.filter(
		(field) =>
			field.label !== KIND_LABEL &&
			field.label !== NAME_LABEL &&
			field.label !== REQUESTER_LABEL &&
			!(hasProfile && field.label === LEGACY_PROFILE_LABEL),
	);

	return {
		kind: fieldValue(pending, KIND_LABEL),
		title: fieldValue(pending, NAME_LABEL) ?? summaryLines[0] ?? '承認待ち',
		requester: requester ?? (pending.requestedBy === 'system' ? null : `@${pending.requestedBy}`),
		fields: definedFields.map((field) => ({
			label: field.label,
			value: readableText(field.value),
			emphasis: field.emphasis === true,
		})),
		profile: Object.entries(pending.profile).map(([key, value]) => ({ label: profileLabel(key), value })),
		notes: summaryLines.slice(1).filter((line) => !fieldLines.has(line)),
	};
}

export function expiryTone(expiresAt: number, now: number): ExpiryTone {
	const remaining = expiresAt - now;
	if (remaining <= 0) return 'expired';
	if (remaining <= 6 * HOUR_MS) return 'urgent';
	if (remaining <= 2 * DAY_MS) return 'soon';
	return 'normal';
}

export function expiryText(expiresAt: number, now: number): string {
	if (expiresAt <= now) return '期限切れ';
	return `期限まで${compactTime(expiresAt - now)}`;
}
