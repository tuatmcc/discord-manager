import { ButtonStyle } from 'discord-api-types/v10';
import type { PendingAction } from '../domain/types';
import { encodeComponentId } from './component-id';
import { textButton, v2Message } from './components';
import type { DiscordRest } from './rest';
import { detailView } from './views';

/** 承認待ちを、指定されたチャンネルへ承認ボタン付きで送る。 */
export async function notifyPendingApproval(args: {
	channelId: string;
	rest: DiscordRest;
	pending: PendingAction;
	footer?: string;
}): Promise<void> {
	const { pending } = args;
	const components = detailView({
		title: pending.summary.split('\n')[0] ?? '承認待ち',
		fields: pending.fields.length > 0 ? pending.fields : [{ label: '内容', value: pending.summary }],
		footer: args.footer ?? '承認すると実行します。内容を確認してから押してください。',
		buttons: [
			textButton(encodeComponentId('pending.approve', pending.id), '承認', ButtonStyle.Success),
			textButton(encodeComponentId('pending.deny', pending.id), '却下', ButtonStyle.Danger),
		],
	});
	await args.rest.sendMessage(args.channelId, v2Message(components));
}
