import type { APIAttachment, APIEmbed, APIMessage, APIReaction, APIUser } from 'discord-api-types/v10';

export type MessageReactionView = {
	emoji: string;
	count: number;
	me: boolean;
};

export type MessageAttachmentView = {
	id: string;
	filename: string;
	url: string;
	contentType: string | null;
	size: number;
};

export type ReactionUserView = {
	id: string;
	username: string;
	displayName: string;
	bot: boolean;
};

export type MessageView = {
	id: string;
	channelId: string;
	author: {
		id: string;
		username: string;
		displayName: string;
		bot: boolean;
	};
	content: string;
	timestamp: string;
	editedTimestamp: string | null;
	reactions: MessageReactionView[];
	attachments: MessageAttachmentView[];
	embeds: APIEmbed[];
	replyTo: string | null;
	pinned: boolean;
};

function emojiLabel(emoji: APIReaction['emoji']): string {
	if (emoji.id) return `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`;
	return emoji.name ?? '';
}

function reactionView(reaction: APIReaction): MessageReactionView {
	return { emoji: emojiLabel(reaction.emoji), count: reaction.count, me: reaction.me };
}

function attachmentView(attachment: APIAttachment): MessageAttachmentView {
	return {
		id: attachment.id,
		filename: attachment.filename,
		url: attachment.url,
		contentType: attachment.content_type ?? null,
		size: attachment.size,
	};
}

export function describeMessage(message: MessageView): string {
	const lines = [
		`- ${message.author.displayName}${message.author.bot ? ' (bot)' : ''} (\`${message.id}\`) ${message.timestamp}${message.editedTimestamp === null ? '' : '（編集済み）'}`,
	];
	if (message.content !== '') lines.push(...message.content.split('\n').map((line) => `  ${line}`));
	if (message.replyTo !== null) lines.push(`  返信先: ${message.replyTo}`);
	if (message.reactions.length > 0) {
		lines.push(`  リアクション: ${message.reactions.map((reaction) => `${reaction.emoji} ${reaction.count}`).join(' / ')}`);
	}
	if (message.attachments.length > 0) {
		lines.push(`  添付: ${message.attachments.map((attachment) => attachment.filename).join(', ')}`);
	}
	if (message.embeds.length > 0) lines.push(`  埋め込み: ${message.embeds.length} 件`);
	if (message.pinned) lines.push('  ピン留め');
	return lines.join('\n');
}

export function reactionUserView(user: APIUser): ReactionUserView {
	return {
		id: user.id,
		username: user.username,
		displayName: user.global_name ?? user.username,
		bot: user.bot === true,
	};
}

export function messageView(message: APIMessage): MessageView {
	return {
		id: message.id,
		channelId: message.channel_id,
		author: {
			id: message.author.id,
			username: message.author.username,
			displayName: message.author.global_name ?? message.author.username,
			bot: message.author.bot === true,
		},
		content: message.content,
		timestamp: message.timestamp,
		editedTimestamp: message.edited_timestamp ?? null,
		reactions: (message.reactions ?? []).map(reactionView),
		attachments: message.attachments.map(attachmentView),
		embeds: message.embeds,
		replyTo: message.message_reference?.message_id ?? null,
		pinned: message.pinned,
	};
}
