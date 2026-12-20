import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { MemberStatus, PendingState, PromotionChoice, SyncSource } from '../domain/types';
import type { RoleOp, RoleQueueState } from '../domain/role-job';

/**
 * 永続化するデータの出どころ。テーブルを足すときは、どれに当たるかを決めてから
 * 置き場所を選ぶ。
 *
 * - owned: このシステムが正。`config`, `grade_roles`, `members.grade`,
 *   `member_profile_fields`, `member_year_records`, `pending_actions`,
 *   `pending_approval_messages`, `audit_log`, `promotion_*`, `sync_state`。
 * - mirrored: 外部が正で、写しを持つ。`members.status` と `members.username` は
 *   Discord の在籍・ユーザー名が正。外部で消えたらここも消す。
 * - outbox: 外部への反映待ち。`role_jobs`, `role_resync_jobs`。正ではなく、まだ
 *   反映していない操作を並べたもの。
 * - observed / derived: 保存しない。Discord のロール一覧・メンバーの実ロールは
 *   その場で読み、差分は毎回計算する（`domain/role-sync.ts`）。
 */

export const members = sqliteTable(
	'members',
	{
		discordId: text('discord_id').primaryKey(),
		displayName: text('display_name').notNull(),
		username: text('username'),
		avatar: text('avatar'),
		status: text('status').$type<MemberStatus>().notNull().default('pending'),
		grade: integer('grade'),
		joinedAt: integer('joined_at'),
		approvedAt: integer('approved_at'),
		leftAt: integer('left_at'),
		consentAt: integer('consent_at'),
		source: text('source'),
		updatedAt: integer('updated_at').notNull(),
	},
	(table) => [index('idx_members_status').on(table.status)],
);

export const memberProfileFields = sqliteTable(
	'member_profile_fields',
	{
		discordId: text('discord_id')
			.notNull()
			.references(() => members.discordId, { onDelete: 'cascade' }),
		fieldKey: text('field_key').notNull(),
		value: text('value'),
		updatedAt: integer('updated_at').notNull(),
	},
	(table) => [primaryKey({ columns: [table.discordId, table.fieldKey] }), index('idx_profile_key').on(table.fieldKey)],
);

export const memberYearRecords = sqliteTable(
	'member_year_records',
	{
		discordId: text('discord_id').notNull(),
		fiscalYear: integer('fiscal_year').notNull(),
		grade: integer('grade'),
		status: text('status').$type<MemberStatus>().notNull(),
		note: text('note'),
		recordedAt: integer('recorded_at').notNull(),
	},
	(table) => [primaryKey({ columns: [table.discordId, table.fiscalYear] }), index('idx_year_records_year').on(table.fiscalYear)],
);

/** 行は常に1つ（id = 1）。 */
export const config = sqliteTable('config', {
	id: integer('id').primaryKey(),
	fiscalStartMonth: integer('fiscal_start_month').notNull(),
	approvalChannelId: text('approval_channel_id'),
	autoRollover: integer('auto_rollover').notNull().default(0),
});

export const gradeRoles = sqliteTable('grade_roles', {
	grade: integer('grade').primaryKey(),
	roleId: text('role_id').notNull().unique(),
});

/** 行は常に1つ（id = 1）。全員同期が成功するたびに上書きする。 */
export const syncState = sqliteTable('sync_state', {
	id: integer('id').primaryKey(),
	lastSyncedAt: integer('last_synced_at').notNull(),
	lastSyncSource: text('last_sync_source').$type<SyncSource>().notNull(),
});

export const pendingActions = sqliteTable(
	'pending_actions',
	{
		id: text('id').primaryKey(),
		actionId: text('action_id').notNull(),
		inputJson: text('input_json').notNull(),
		inputSignature: text('input_signature').notNull(),
		fieldsJson: text('fields_json').notNull(),
		summary: text('summary').notNull(),
		requestedBy: text('requested_by').notNull(),
		requestedAt: integer('requested_at').notNull(),
		expiresAt: integer('expires_at').notNull(),
		state: text('state').$type<PendingState>().notNull().default('open'),
		resolvedBy: text('resolved_by'),
		resolvedAt: integer('resolved_at'),
	},
	(table) => [index('idx_pending_state').on(table.state)],
);

/**
 * 承認依頼を通知した Discord メッセージ。1つの申請に複数回通知（再送を含む）できるため、
 * 申請とは 1 対多。決着時に全件を最新状態へ同期するために紐づけを保持する。
 */
export const pendingApprovalMessages = sqliteTable(
	'pending_approval_messages',
	{
		pendingId: text('pending_id')
			.notNull()
			.references(() => pendingActions.id, { onDelete: 'cascade' }),
		channelId: text('channel_id').notNull(),
		messageId: text('message_id').primaryKey(),
	},
	(table) => [index('idx_pending_approval_messages_pending').on(table.pendingId)],
);

export const auditLog = sqliteTable(
	'audit_log',
	{
		id: text('id').primaryKey(),
		at: integer('at').notNull(),
		actorId: text('actor_id').notNull(),
		action: text('action').notNull(),
		target: text('target'),
		detailJson: text('detail_json'),
	},
	(table) => [index('idx_audit_at').on(table.at)],
);

export const roleJobs = sqliteTable(
	'role_jobs',
	{
		id: text('id').primaryKey(),
		discordId: text('discord_id').notNull(),
		roleId: text('role_id').notNull(),
		op: text('op').$type<RoleOp>().notNull(),
		state: text('state').$type<RoleQueueState>().notNull().default('queued'),
		attempts: integer('attempts').notNull().default(0),
		notBefore: integer('not_before').notNull(),
		lastError: text('last_error'),
		createdAt: integer('created_at').notNull(),
		updatedAt: integer('updated_at').notNull(),
	},
	(table) => [
		index('idx_role_jobs_due').on(table.state, table.notBefore),
		index('idx_role_jobs_member').on(table.discordId, table.roleId, table.op, table.state),
	],
);

export const roleResyncJobs = sqliteTable(
	'role_resync_jobs',
	{
		discordId: text('discord_id').primaryKey(),
		state: text('state').$type<RoleQueueState>().notNull().default('queued'),
		attempts: integer('attempts').notNull().default(0),
		notBefore: integer('not_before').notNull(),
		lastError: text('last_error'),
		createdAt: integer('created_at').notNull(),
		updatedAt: integer('updated_at').notNull(),
	},
	(table) => [index('idx_role_resync_due').on(table.state, table.notBefore)],
);

export const promotionCampaigns = sqliteTable('promotion_campaigns', {
	fiscalYear: integer('fiscal_year').primaryKey(),
	startedAt: integer('started_at').notNull(),
	deadlineAt: integer('deadline_at').notNull(),
	closedAt: integer('closed_at'),
	unreachableReportedAt: integer('unreachable_reported_at'),
	origin: text('origin').notNull(),
});

export const promotionTargets = sqliteTable(
	'promotion_targets',
	{
		fiscalYear: integer('fiscal_year').notNull(),
		discordId: text('discord_id').notNull(),
		gradeFrom: integer('grade_from'),
		dmState: text('dm_state').$type<'pending' | 'sent' | 'failed'>().notNull().default('pending'),
		dmError: text('dm_error'),
		reminders: integer('reminders').notNull().default(0),
		answeredAt: integer('answered_at'),
		choice: text('choice').$type<PromotionChoice>(),
		note: text('note'),
		gradeTo: integer('grade_to'),
	},
	(table) => [
		primaryKey({ columns: [table.fiscalYear, table.discordId] }),
		index('idx_promotion_targets_open').on(table.fiscalYear, table.answeredAt),
	],
);
