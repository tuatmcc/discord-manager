import { ButtonStyle } from 'discord-api-types/v10';
import type { PendingAction, PendingField } from '../domain/types';
import { encodeComponentId } from './component-id';
import { textButton, v2Message } from './components';
import type { DiscordRest } from './rest';
import { detailView } from './views';

/**
 * Discord の承認チャンネルに出してよい項目。申請内容に個人情報が含まれる場合は
 * 項目名だけの行を落とす（実値はダッシュボードで確認する）。
 */
export function visiblePendingFields(pending: PendingAction): PendingField[] {
	const profile = pending.input.profile;
	const hasProfile = typeof profile === 'object' && profile !== null && Object.keys(profile).length > 0;
	return pending.fields.filter((field) => !(hasProfile && field.label === '個人情報'));
}

export async function notifyPendingApproval(args: {
	channelId: string;
	rest: DiscordRest;
	pending: PendingAction;
	footer?: string;
}): Promise<{ id: string }> {
	const { pending } = args;
	const fields = visiblePendingFields(pending);
	const components = detailView({
		title: pending.summary.split('\n')[0] ?? '承認待ち',
		fields: fields.length > 0 ? fields : [{ label: '内容', value: pending.summary }],
		footer: args.footer ?? '承認すると実行します。内容を確認してから押してください。',
		buttons: [
			textButton(encodeComponentId('pending.approve', pending.id), '承認', ButtonStyle.Success),
			textButton(encodeComponentId('pending.deny', pending.id), '却下', ButtonStyle.Danger),
		],
	});
	return args.rest.sendMessage(args.channelId, v2Message(components));
}
