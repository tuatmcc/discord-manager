export const ACTION_IDS = {
	memberApply: 'member.apply',
	memberPending: 'member.pending',
	pendingApprove: 'pending.approve',
	pendingDeny: 'pending.deny',
	pendingNotify: 'pending.notify',
	memberWhoami: 'member.whoami',
	memberList: 'member.list',
	memberExportCsv: 'member.exportCsv',
	memberSync: 'member.sync',
	memberRegisterExecute: 'member.register.execute',
	gradeRoleCheck: 'gradeRole.check',
	gradeRoleSet: 'gradeRole.set',
	gradeRoleClear: 'gradeRole.clear',
	roleList: 'role.list',
	channelList: 'channel.list',
	channelMessages: 'channel.messages',
	messageGet: 'message.get',
	messageReactions: 'message.reactions',
	memberRoleList: 'member.role.list',
	memberRoleGrant: 'member.role.grant',
	memberRoleBulkGrant: 'member.role.bulkGrant',
	memberRoleRevoke: 'member.role.revoke',
	pendingChannelSet: 'pending.channel.set',
	pendingChannelClear: 'pending.channel.clear',
	settingsAutoRolloverSet: 'settings.autoRollover.set',
	memberReset: 'member.reset',
	memberResetExecute: 'member.reset.execute',
	memberGrade: 'member.grade',
	yearRollover: 'year.rollover',
	yearRolloverStart: 'year.rollover.start',
	memberPromotionUnreachable: 'member.promotion.unreachable',
} as const;

export type ActionId = (typeof ACTION_IDS)[keyof typeof ACTION_IDS];

const ACTION_ID_VALUES: ReadonlySet<string> = new Set(Object.values(ACTION_IDS));

export function isActionId(value: string): value is ActionId {
	return ACTION_ID_VALUES.has(value);
}

export const REGISTER_EXECUTE_ACTION_ID = ACTION_IDS.memberRegisterExecute;

/**
 * 承認待ちの承認・却下ボタンの custom_id に使うコンポーネント ID。
 * 同じ名前の action（MCP からも呼べる）と揃えている。
 */
export const PENDING_APPROVE_COMPONENT_ID = ACTION_IDS.pendingApprove;
export const PENDING_DENY_COMPONENT_ID = ACTION_IDS.pendingDeny;
