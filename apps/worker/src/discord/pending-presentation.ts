import { ACTION_IDS, type ActionId } from '../domain/action-ids';
import type { PendingActionView, PendingField, PromotionTarget } from '../domain/types';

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

export function pendingTitle(pending: Pick<PendingActionView, 'summary'>): string {
	const first = pending.summary.split('\n')[0] ?? '';
	return first.replaceAll('**', '').trim() || '承認待ち';
}

const TITLE_FIELD_LABELS = new Set(['申請の種類', '申請者', '対象', '対象年度']);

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

export function resolvedPendingTitle(state: 'approved' | 'denied' | 'expired', pending: PendingFieldsSource): string {
	const kind = pendingKind(pending);
	const verb = state === 'approved' ? '承認しました' : state === 'denied' ? '却下しました' : '期限切れ';
	if (kind !== null) return state === 'expired' ? `${kind}は期限切れ` : `${kind}を${verb}`;
	return `${verb}: ${pendingTitle(pending)}`;
}

export function resolvedPendingFields(pending: PendingPresentationSource): PendingField[] {
	const fields = visiblePendingFields(pending);
	const hasRequester = fields.some((field) => field.label === '申請者');
	return fields.filter((field) => !(field.label === '申請の種類' || (hasRequester && field.label === '表示名')));
}

export function promotionUnreachablePending(args: {
	fiscalYear: number;
	targets: readonly Pick<PromotionTarget, 'discordId' | 'dmState'>[];
	unreachable: readonly Pick<PromotionTarget, 'discordId'>[];
}): {
	actionId: ActionId;
	input: Record<string, unknown>;
	summary: string;
	fields: PendingField[];
	requestedBy: string;
} {
	const sent = args.targets.filter((target) => target.dmState === 'sent').length;
	return {
		actionId: ACTION_IDS.memberPromotionUnreachable,
		input: {
			fiscal_year: args.fiscalYear,
			discord_ids: args.unreachable.map((target) => target.discordId),
		},
		summary: `${args.fiscalYear}年度の一括進級: DM を送信できなかった人 ${args.unreachable.length} 名`,
		fields: [
			{ label: '年度', value: `${args.fiscalYear}年度` },
			{ label: 'DM 送信', value: `${sent} / ${args.targets.length} 名` },
			{ label: '送信できなかった人', value: args.unreachable.map((target) => `<@${target.discordId}>`).join(', '), emphasis: true },
			{
				label: '対応',
				value:
					'DM を受け取れない設定になっている可能性があります。サーバー内で確認し、必要ならダッシュボードの部員詳細で学年を直してください。',
			},
		],
		requestedBy: 'system',
	};
}
