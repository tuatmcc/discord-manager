import { ChannelType } from 'discord-api-types/v10';
import type { RESTGetAPIGuildChannelsResult } from 'discord-api-types/v10';

export type ApprovalChannel = {
	id: string;
	name: string;
	position: number;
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
