import { ChannelType } from 'discord-api-types/v10';
import type { RESTGetAPIGuildChannelsResult } from 'discord-api-types/v10';

export type ApprovalChannel = {
	id: string;
	name: string;
	position: number;
};

export type ChannelView = {
	id: string;
	name: string;
	type: string;
	parentId: string | null;
	position: number;
	topic: string | null;
};

const CHANNEL_TYPE_NAMES: Partial<Record<ChannelType, string>> = {
	[ChannelType.GuildText]: 'text',
	[ChannelType.GuildVoice]: 'voice',
	[ChannelType.GuildCategory]: 'category',
	[ChannelType.GuildAnnouncement]: 'announcement',
	[ChannelType.GuildStageVoice]: 'stage',
	[ChannelType.GuildForum]: 'forum',
	[ChannelType.GuildMedia]: 'media',
	[ChannelType.GuildDirectory]: 'directory',
};

export function approvalChannels(channels: RESTGetAPIGuildChannelsResult): ApprovalChannel[] {
	return channels
		.filter((channel) => channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement)
		.map((channel) => ({
			id: channel.id,
			name: channel.name,
			position: 'position' in channel && typeof channel.position === 'number' ? channel.position : 0,
		}))
		.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, 'ja'));
}

export function channelViews(channels: RESTGetAPIGuildChannelsResult): ChannelView[] {
	return channels
		.map((channel) => ({
			id: channel.id,
			name: 'name' in channel ? channel.name : '',
			type: CHANNEL_TYPE_NAMES[channel.type] ?? `type:${channel.type}`,
			parentId: 'parent_id' in channel ? (channel.parent_id ?? null) : null,
			position: 'position' in channel && typeof channel.position === 'number' ? channel.position : 0,
			topic: 'topic' in channel && typeof channel.topic === 'string' ? channel.topic : null,
		}))
		.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, 'ja'));
}
