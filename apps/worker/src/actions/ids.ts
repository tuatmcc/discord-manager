import { ACTION_IDS } from '../domain/action-ids';
import type { RoleDriftBlocker } from '../domain/role-sync';
import type { Member, MemberStatus, Settings } from '../domain/types';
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
	pending: { id: string; summary: string; requestedBy: string }[];
};

export type MemberListActionData = {
	count: number;
	grade: number | null;
	status: MemberStatus | null;
	members: { discordId: string; displayName: string; grade: number | null; status: MemberStatus }[];
};

export type MemberSyncActionData = MemberSyncResult & { user?: string };

export type MemberRolesCheckActionData =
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

type SettingsActionData = { settings: Settings };

/** action ごとの `ActionOutcome.data` の型。データを返さない action は null。 */
export type ActionDataById = {
	[ACTION_IDS.memberApply]: null;
	[ACTION_IDS.memberPending]: MemberPendingActionData;
	[ACTION_IDS.memberWhoami]: null;
	[ACTION_IDS.memberList]: MemberListActionData;
	[ACTION_IDS.memberSync]: MemberSyncActionData;
	[ACTION_IDS.memberRegisterExecute]: null;
	[ACTION_IDS.memberRolesCheck]: MemberRolesCheckActionData;
	[ACTION_IDS.memberRolesSet]: SettingsActionData;
	[ACTION_IDS.memberRolesClear]: SettingsActionData;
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
