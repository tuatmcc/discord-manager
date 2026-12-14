import { ButtonStyle } from 'discord-api-types/v10';
import type { PendingAction } from '../domain/types';
import { encodeComponentId } from './component-id';
import { textButton, v2Message } from './components';
import type { DiscordRest } from './rest';
import { detailView } from './views';

export async function notifyPendingApproval(args: {
	channelId: string;
	rest: DiscordRest;
	pending: PendingAction;
	footer?: string;
}): Promise<void> {
	const { pending } = args;
	// 個人情報の実値はダッシュボードで確認する。旧形式の入部申請にある項目名だけの行もここでは出さない。
	const profile = pending.input.profile;
	const hasProfile = typeof profile === 'object' && profile !== null && Object.keys(profile).length > 0;
	const fields = pending.fields.filter((field) => !(hasProfile && field.label === '個人情報'));
	const components = detailView({
		title: pending.summary.split('\n')[0] ?? '承認待ち',
		fields: fields.length > 0 ? fields : [{ label: '内容', value: pending.summary }],
		footer: args.footer ?? '承認すると実行します。内容を確認してから押してください。',
		buttons: [
			textButton(encodeComponentId('pending.approve', pending.id), '承認', ButtonStyle.Success),
			textButton(encodeComponentId('pending.deny', pending.id), '却下', ButtonStyle.Danger),
		],
	});
	await args.rest.sendMessage(args.channelId, v2Message(components));
}
