import { ButtonStyle } from 'discord-api-types/v10';
import type { PendingAction } from '../domain/types';
import type { GuildStoreApi } from '../guild-store/contract';
import { encodeComponentId } from '../discord/component-id';
import { textButton, v2Message } from '../discord/components';
import type { DiscordRest } from '../discord/rest';
import { detailView } from '../discord/views';

/** 入部フォームの承認待ちを、設定されたチャンネルへ承認ボタン付きで送る。送らなければ false。 */
export async function notifyApplyPending(args: { guildStore: GuildStoreApi; rest: DiscordRest; pending: PendingAction }): Promise<boolean> {
	const channelId = (await args.guildStore.getSettings()).applyApprovalChannelId;
	if (channelId === null) return false;

	const { pending } = args;
	const components = detailView({
		title: pending.summary.split('\n')[0] ?? '承認待ち',
		fields: pending.fields.length > 0 ? pending.fields : [{ label: '内容', value: pending.summary }],
		footer: '承認すると登録され、学年ロールが付く。',
		buttons: [
			textButton(encodeComponentId('pending.approve', pending.id), '承認', ButtonStyle.Success),
			textButton(encodeComponentId('pending.deny', pending.id), '却下', ButtonStyle.Danger),
		],
	});
	await args.rest.sendMessage(channelId, v2Message(components));
	return true;
}
