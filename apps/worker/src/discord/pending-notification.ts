import { ButtonStyle } from 'discord-api-types/v10';
import { PENDING_APPROVE_COMPONENT_ID, PENDING_DENY_COMPONENT_ID } from '../domain/action-ids';
import type { PendingAction } from '../domain/types';
import { encodeComponentId } from './component-id';
import { textButton, v2Message } from './components';
import { logError } from './errors';
import { pendingDetailFields, pendingTitle } from './pending-presentation';
import type { DiscordRest } from './rest';
import { detailView } from './views';

function fallbackFields(pending: PendingAction): { label: string; value: string }[] {
	const rest = pending.summary.split('\n').slice(1).join('\n').trim();
	return rest === '' ? [] : [{ label: '内容', value: rest }];
}

export async function notifyPendingApproval(args: {
	channelId: string;
	rest: DiscordRest;
	pending: PendingAction;
	footer?: string;
}): Promise<{ id: string }> {
	const { pending } = args;
	const fields = pendingDetailFields(pending);
	const components = detailView({
		title: pendingTitle(pending),
		fields: fields.length > 0 ? fields : fallbackFields(pending),
		footer: args.footer ?? '承認すると実行します。内容を確認してから押してください。',
		buttons: [
			textButton(encodeComponentId(PENDING_APPROVE_COMPONENT_ID, pending.id), '承認', ButtonStyle.Success),
			textButton(encodeComponentId(PENDING_DENY_COMPONENT_ID, pending.id), '却下', ButtonStyle.Danger),
		],
	});
	return args.rest.sendMessage(args.channelId, v2Message(components));
}

type PendingNotificationStore = {
	getSettings(): { approvalChannelId: string | null } | Promise<{ approvalChannelId: string | null }>;
	recordPendingApprovalMessage(pendingId: string, message: { channelId: string; messageId: string }): void | Promise<void>;
};

export async function deliverPendingApproval(args: {
	store: PendingNotificationStore;
	rest: DiscordRest;
	pending: PendingAction;
	footer?: string;
}): Promise<void> {
	try {
		const channelId = (await args.store.getSettings()).approvalChannelId;
		if (channelId === null) return;
		const message = await notifyPendingApproval({
			channelId,
			rest: args.rest,
			pending: args.pending,
			footer: args.footer,
		});
		await args.store.recordPendingApprovalMessage(args.pending.id, { channelId, messageId: message.id });
	} catch (error) {
		logError('pending notification failed', error, { pendingId: args.pending.id });
	}
}
