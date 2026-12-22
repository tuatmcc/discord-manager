import { ACTION_IDS } from '../domain/action-ids';
import type { RoleOp } from '../domain/role-job';
import type { RoleDriftBlocker } from '../domain/role-sync';
import type { Member, MemberStatus, PendingField, Settings } from '../domain/types';
import type { AssignableRole } from '../domain/role-catalog';
import type { ChannelView } from '../discord/channels';
import type { MessageView, ReactionUserView } from '../discord/messages';
import type { MemberRoleSyncResult, MemberSyncResult } from '../store/contract';

export {
	ACTION_IDS,
	isActionId,
	PENDING_APPROVE_COMPONENT_ID,
	PENDING_DENY_COMPONENT_ID,
	REGISTER_EXECUTE_ACTION_ID,
} from '../domain/action-ids';
export type { ActionId } from '../domain/action-ids';

export type MemberPendingActionData = {
	count: number;
	pending: {
		id: string;
		actionId: string;
		summary: string;
		fields: PendingField[];
		requestedBy: string;
		requestedAt: number;
		expiresAt: number;
	}[];
};

export type PendingNotifyActionData = { id: string };

export type MemberListActionData = {
	count: number;
	grade: number | null;
	status: MemberStatus | null;
	members: { discordId: string; displayName: string; grade: number | null; status: MemberStatus }[];
};

export type MemberExportCsvActionData = { csv: string; filename: string; count: number };

export type MemberSyncActionData = MemberSyncResult & { user?: string };

export type GradeRoleCheckActionData =
	| {
			userId: string;
			status: MemberStatus;
			grade: number | null;
			effectiveGrade: number | null;
			expectedRoleId: string | null;
			missing: string[];
			unexpected: string[];
			evaluable: boolean;
			blocker: RoleDriftBlocker | null;
			inSync: boolean;
	  }
	| { userId: string; registered: false };

export type RoleListActionData = { roles: AssignableRole[] };

export type ChannelListActionData = { channels: ChannelView[] };

export type ChannelMessagesActionData = { channelId: string; messages: MessageView[] };

export type MessageGetActionData = { message: MessageView };

export type MessageReactionsActionData = {
	channelId: string;
	messageId: string;
	emoji: string;
	users: ReactionUserView[];
};

export type MemberRoleListActionData = {
	user: string;
	roles: string[];
	pending: { roleId: string; op: RoleOp }[];
};

export type MemberRoleOpActionData = { user: string; roleId: string; op: RoleOp; queued: boolean };

export type MemberRoleBulkGrantActionData = {
	roleId: string;
	results: { user: string; queued: boolean }[];
};

type SettingsActionData = { settings: Settings };

/** action ごとの `ActionOutcome.data` の型。データを返さない action は null。 */
export type ActionDataById = {
	[ACTION_IDS.memberApply]: null;
	[ACTION_IDS.memberPending]: MemberPendingActionData;
	[ACTION_IDS.pendingApprove]: null;
	[ACTION_IDS.pendingDeny]: null;
	[ACTION_IDS.pendingNotify]: PendingNotifyActionData;
	[ACTION_IDS.memberWhoami]: null;
	[ACTION_IDS.memberList]: MemberListActionData;
	[ACTION_IDS.memberExportCsv]: MemberExportCsvActionData;
	[ACTION_IDS.memberSync]: MemberSyncActionData;
	[ACTION_IDS.memberRegisterExecute]: null;
	[ACTION_IDS.gradeRoleCheck]: GradeRoleCheckActionData;
	[ACTION_IDS.gradeRoleSet]: SettingsActionData;
	[ACTION_IDS.gradeRoleClear]: SettingsActionData;
	[ACTION_IDS.roleList]: RoleListActionData;
	[ACTION_IDS.channelList]: ChannelListActionData;
	[ACTION_IDS.channelMessages]: ChannelMessagesActionData;
	[ACTION_IDS.messageGet]: MessageGetActionData;
	[ACTION_IDS.messageReactions]: MessageReactionsActionData;
	[ACTION_IDS.memberRoleList]: MemberRoleListActionData;
	[ACTION_IDS.memberRoleGrant]: MemberRoleOpActionData;
	[ACTION_IDS.memberRoleBulkGrant]: MemberRoleBulkGrantActionData;
	[ACTION_IDS.memberRoleRevoke]: MemberRoleOpActionData;
	[ACTION_IDS.pendingChannelSet]: SettingsActionData;
	[ACTION_IDS.pendingChannelClear]: SettingsActionData;
	[ACTION_IDS.settingsAutoRolloverSet]: SettingsActionData;
	[ACTION_IDS.memberReset]: null;
	[ACTION_IDS.memberResetExecute]: null;
	[ACTION_IDS.memberGrade]: { member: Member | null; roleSync: MemberRoleSyncResult | null };
	[ACTION_IDS.yearRollover]: null;
	[ACTION_IDS.yearRolloverStart]: null;
	[ACTION_IDS.memberPromotionUnreachable]: null;
};
