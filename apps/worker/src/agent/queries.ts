import { and, asc, count, desc, eq, getTableColumns, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { alias, type SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { GradeRoleSetResult, ResetCounts } from '../guild-store/contract';
import type {
	MemberStatus,
	NewMember,
	ProfileField,
	ProfileFields,
	GuildSettings,
	PromotionCampaign,
	PromotionTarget,
	YearRecord,
} from '../domain/types';
import { DEFAULT_FISCAL_START_MONTH } from '../domain/grade';
import { isPromotionTarget, nextPromotionGrade, promotionNote } from '../domain/promotion';
import * as tables from './schema';
import type { Database } from './database';

type MemberFilter = { status?: string; grade?: number };

function memberConditions(filter: MemberFilter): SQL[] {
	const conditions: (SQL | undefined)[] = [];
	if (filter.status) conditions.push(eq(tables.members.status, filter.status as MemberStatus));
	if (filter.grade !== undefined) conditions.push(eq(tables.members.grade, filter.grade));
	return conditions.filter((condition): condition is SQL => condition !== undefined);
}

const memberOrder = [sql`${tables.members.grade} NULLS LAST`, asc(tables.members.displayName)];

export function listMembers(db: Database, filter: MemberFilter = {}) {
	return db
		.select()
		.from(tables.members)
		.where(and(...memberConditions(filter)))
		.orderBy(...memberOrder)
		.all();
}

export function listDashboardMembers(db: Database, filter: MemberFilter = {}) {
	const name = alias(tables.memberProfileFields, 'name');
	const department = alias(tables.memberProfileFields, 'department');
	return db
		.select({ ...getTableColumns(tables.members), fullName: name.value, department: department.value })
		.from(tables.members)
		.leftJoin(name, and(eq(name.discordId, tables.members.discordId), eq(name.fieldKey, 'full_name')))
		.leftJoin(department, and(eq(department.discordId, tables.members.discordId), eq(department.fieldKey, 'department')))
		.where(and(...memberConditions(filter)))
		.orderBy(...memberOrder)
		.all();
}

export function getMember(db: Database, discordId: string) {
	return db.select().from(tables.members).where(eq(tables.members.discordId, discordId)).get() ?? null;
}

/**
 * `grade` は undefined なら既存値を残し、null を渡すと「学年不明」にする。
 */
export function upsertMember(db: Database, input: NewMember, now: number = Date.now()) {
	return db.transaction((tx) => {
		const existing = getMember(db, input.discordId);
		const status = input.status ?? existing?.status ?? 'pending';
		const username = input.username === undefined ? (existing?.username ?? null) : input.username;
		const grade = input.grade === undefined ? (existing?.grade ?? null) : input.grade;
		const joinedAt = input.joinedAt ?? existing?.joinedAt ?? now;
		const approvedAt = status === 'active' ? (existing?.approvedAt ?? now) : (existing?.approvedAt ?? null);
		const leftAt = status === 'left' ? (existing?.leftAt ?? now) : status === 'active' ? null : (existing?.leftAt ?? null);
		const consentAt = input.consentAt ?? existing?.consentAt ?? null;
		const source = input.source ?? existing?.source ?? null;
		const values = {
			discordId: input.discordId,
			displayName: input.displayName,
			username,
			status,
			grade,
			joinedAt,
			approvedAt,
			leftAt,
			consentAt,
			source,
			updatedAt: now,
		};

		if (existing) {
			const { discordId: _discordId, ...changes } = values;
			tx.update(tables.members).set(changes).where(eq(tables.members.discordId, input.discordId)).run();
		} else {
			tx.insert(tables.members).values(values).run();
		}

		for (const [key, value] of Object.entries(input.profile ?? {})) {
			setProfileField(db, input.discordId, key, value, now);
		}

		const member = getMember(db, input.discordId);
		if (!member) throw new Error('member upsert failed');
		return member;
	});
}

/** Discord から取得したユーザー名だけを更新し、登録上の表示名は維持する。 */
export function setMemberUsername(db: Database, discordId: string, username: string, now: number = Date.now()): void {
	db.update(tables.members)
		.set({ username, updatedAt: now })
		.where(and(eq(tables.members.discordId, discordId), sql`${tables.members.username} IS NOT ${username}`))
		.run();
}

/** Discord サーバーからいなくなった部員を脱退にする。すでに脱退なら脱退日は変えない。 */
export function markMemberLeft(db: Database, discordId: string, now: number = Date.now()): void {
	db.update(tables.members)
		.set({ status: 'left', leftAt: sql`COALESCE(${tables.members.leftAt}, ${now})`, updatedAt: now })
		.where(and(eq(tables.members.discordId, discordId), eq(tables.members.status, 'active')))
		.run();
}

/** 脱退していた部員がサーバーに戻ってきたら在籍に戻す。 */
export function markMemberPresent(db: Database, discordId: string, now: number = Date.now()): void {
	db.update(tables.members)
		.set({
			status: 'active',
			leftAt: null,
			approvedAt: sql`COALESCE(${tables.members.approvedAt}, ${now})`,
			updatedAt: now,
		})
		.where(and(eq(tables.members.discordId, discordId), eq(tables.members.status, 'left')))
		.run();
}

export function setMemberGrade(db: Database, discordId: string, grade: number | null, now: number = Date.now()) {
	db.update(tables.members).set({ grade, updatedAt: now }).where(eq(tables.members.discordId, discordId)).run();
	return getMember(db, discordId);
}

export function getProfileFields(db: Database, discordId: string): ProfileField[] {
	return db
		.select({
			key: tables.memberProfileFields.fieldKey,
			value: tables.memberProfileFields.value,
			updatedAt: tables.memberProfileFields.updatedAt,
		})
		.from(tables.memberProfileFields)
		.where(eq(tables.memberProfileFields.discordId, discordId))
		.orderBy(asc(tables.memberProfileFields.fieldKey))
		.all();
}

export function getProfile(db: Database, discordId: string): ProfileFields {
	const fields: ProfileFields = {};
	for (const field of getProfileFields(db, discordId)) fields[field.key] = field.value;
	return fields;
}

export function setProfileField(db: Database, discordId: string, key: string, value: string | null, now: number = Date.now()): void {
	if (value === null) {
		db.delete(tables.memberProfileFields)
			.where(and(eq(tables.memberProfileFields.discordId, discordId), eq(tables.memberProfileFields.fieldKey, key)))
			.run();
		return;
	}
	db.insert(tables.memberProfileFields)
		.values({ discordId, fieldKey: key, value, updatedAt: now })
		.onConflictDoUpdate({
			target: [tables.memberProfileFields.discordId, tables.memberProfileFields.fieldKey],
			set: { value, updatedAt: now },
		})
		.run();
}

export const SETTINGS_KEYS = {
	fiscalStartMonth: 'fiscal.start_month',
	gradeRolePrefix: 'grade.role.',
	approvalChannel: 'pending.approval_channel',
	/** 入部申請だけを送っていた頃のキー。設定を失わないように読むだけ残す。 */
	legacyApplyApprovalChannel: 'apply.approval_channel',
} as const;

export function defaultSettings(): GuildSettings {
	return { fiscalStartMonth: DEFAULT_FISCAL_START_MONTH, gradeRoleIds: {}, approvalChannelId: null };
}

export function readSettings(db: Database): GuildSettings {
	const settings = defaultSettings();
	const rows = db.select({ key: tables.guildSettings.key, value: tables.guildSettings.value }).from(tables.guildSettings).all();
	const channelId = channelIdFrom(rows, SETTINGS_KEYS.approvalChannel) ?? channelIdFrom(rows, SETTINGS_KEYS.legacyApplyApprovalChannel);
	settings.approvalChannelId = channelId;

	for (const row of rows) {
		if (row.key === SETTINGS_KEYS.fiscalStartMonth) {
			const month = Number(row.value);
			if (Number.isInteger(month) && month >= 1 && month <= 12) settings.fiscalStartMonth = month;
			continue;
		}
		if (row.key.startsWith(SETTINGS_KEYS.gradeRolePrefix)) {
			const grade = Number(row.key.slice(SETTINGS_KEYS.gradeRolePrefix.length));
			if (Number.isInteger(grade) && grade > 0) settings.gradeRoleIds[grade] = row.value;
		}
	}

	return settings;
}

function channelIdFrom(rows: { key: string; value: string }[], key: string): string | null {
	const row = rows.find((candidate) => candidate.key === key);
	return row !== undefined && /^\d{17,20}$/.test(row.value) ? row.value : null;
}

export function writeSetting(db: Database, key: string, value: string, now: number = Date.now()): void {
	db.insert(tables.guildSettings)
		.values({ key, value, updatedAt: now })
		.onConflictDoUpdate({ target: tables.guildSettings.key, set: { value, updatedAt: now } })
		.run();
}

export function clearSetting(db: Database, key: string): void {
	db.delete(tables.guildSettings).where(eq(tables.guildSettings.key, key)).run();
}

export function setGradeRole(db: Database, grade: number, roleId: string, now: number = Date.now()): GradeRoleSetResult {
	const settings = readSettings(db);
	for (const [key, value] of Object.entries(settings.gradeRoleIds)) {
		const otherGrade = Number(key);
		if (otherGrade !== grade && value === roleId) return { settings, conflictGrade: otherGrade };
	}

	writeSetting(db, `${SETTINGS_KEYS.gradeRolePrefix}${grade}`, roleId, now);
	return { settings: readSettings(db), conflictGrade: null };
}

export function clearGradeRole(db: Database, grade: number): void {
	const rows = db.select({ key: tables.guildSettings.key }).from(tables.guildSettings).all();
	for (const { key } of rows) {
		if (!key.startsWith(SETTINGS_KEYS.gradeRolePrefix)) continue;
		if (Number(key.slice(SETTINGS_KEYS.gradeRolePrefix.length)) !== grade) continue;
		clearSetting(db, key);
	}
}

export function listYearRecords(db: Database, fiscalYear: number): YearRecord[] {
	return db
		.select()
		.from(tables.memberYearRecords)
		.where(eq(tables.memberYearRecords.fiscalYear, fiscalYear))
		.orderBy(sql`${tables.memberYearRecords.grade} NULLS LAST`, asc(tables.memberYearRecords.discordId))
		.all();
}

export function getMemberHistory(db: Database, discordId: string): YearRecord[] {
	return db
		.select()
		.from(tables.memberYearRecords)
		.where(eq(tables.memberYearRecords.discordId, discordId))
		.orderBy(desc(tables.memberYearRecords.fiscalYear))
		.all();
}

export function upsertYearRecord(db: Database, record: YearRecord, now: number = Date.now()): void {
	db.insert(tables.memberYearRecords)
		.values({
			discordId: record.discordId,
			fiscalYear: record.fiscalYear,
			grade: record.grade,
			status: record.status,
			note: record.note,
			recordedAt: record.recordedAt || now,
		})
		.onConflictDoUpdate({
			target: [tables.memberYearRecords.discordId, tables.memberYearRecords.fiscalYear],
			set: {
				grade: record.grade,
				status: record.status,
				note: sql`COALESCE(${record.note}, ${tables.memberYearRecords.note})`,
				recordedAt: record.recordedAt || now,
			},
		})
		.run();
}

function countRows(db: Database, table: SQLiteTable, where: SQL | undefined): number {
	return db.select({ count: count() }).from(table).where(where).get()?.count ?? 0;
}

function pendingIdsFor(db: Database, discordId: string): string[] {
	const rows = db
		.select({ id: tables.pendingActions.id, requestedBy: tables.pendingActions.requestedBy, inputJson: tables.pendingActions.inputJson })
		.from(tables.pendingActions)
		.where(eq(tables.pendingActions.state, 'open'))
		.all();
	return rows
		.filter((row) => {
			if (row.requestedBy === discordId) return true;
			let parsed: { user?: unknown };
			try {
				parsed = JSON.parse(row.inputJson) as { user?: unknown };
			} catch (error) {
				throw new Error(`承認待ち ${row.id} の入力を読み取れません: ${error instanceof Error ? error.message : String(error)}`);
			}
			return parsed.user === discordId;
		})
		.map((row) => row.id);
}

export function resetStats(db: Database, discordId: string): ResetCounts {
	return countResetRows(db, discordId, pendingIdsFor(db, discordId).length);
}

function countResetRows(db: Database, discordId: string, pending: number): ResetCounts {
	return {
		profileFields: countRows(db, tables.memberProfileFields, eq(tables.memberProfileFields.discordId, discordId)),
		yearRecords: countRows(db, tables.memberYearRecords, eq(tables.memberYearRecords.discordId, discordId)),
		pending,
		promotionTargets: countRows(db, tables.promotionTargets, eq(tables.promotionTargets.discordId, discordId)),
		queuedRoles: countRows(db, tables.roleJobs, and(eq(tables.roleJobs.discordId, discordId), eq(tables.roleJobs.state, 'queued'))),
	};
}

export function resetMember(db: Database, discordId: string): ResetCounts {
	return db.transaction(() => {
		const pendingIds = pendingIdsFor(db, discordId);
		const counts = countResetRows(db, discordId, pendingIds.length);

		db.delete(tables.memberProfileFields).where(eq(tables.memberProfileFields.discordId, discordId)).run();
		db.delete(tables.memberYearRecords).where(eq(tables.memberYearRecords.discordId, discordId)).run();
		db.delete(tables.promotionTargets).where(eq(tables.promotionTargets.discordId, discordId)).run();
		db.delete(tables.members).where(eq(tables.members.discordId, discordId)).run();
		if (pendingIds.length > 0) db.delete(tables.pendingActions).where(inArray(tables.pendingActions.id, pendingIds)).run();
		db.delete(tables.roleJobs)
			.where(and(eq(tables.roleJobs.discordId, discordId), eq(tables.roleJobs.state, 'queued')))
			.run();

		return counts;
	});
}

export function getPromotionCampaign(db: Database, fiscalYear: number): PromotionCampaign | null {
	return db.select().from(tables.promotionCampaigns).where(eq(tables.promotionCampaigns.fiscalYear, fiscalYear)).get() ?? null;
}

export function getOpenPromotionCampaign(db: Database): PromotionCampaign | null {
	return (
		db
			.select()
			.from(tables.promotionCampaigns)
			.where(isNull(tables.promotionCampaigns.closedAt))
			.orderBy(desc(tables.promotionCampaigns.fiscalYear))
			.limit(1)
			.get() ?? null
	);
}

/**
 * open なキャンペーンは常に1つだけ（別年度のものが実行中なら作らない）。
 * 作成と同時に対象者の学年を機械的に進め、履歴を残す。
 */
export function startPromotionCampaign(
	db: Database,
	input: { fiscalYear: number; startedAt: number; deadlineAt: number; origin: string | null },
): { created: boolean; campaign: PromotionCampaign; targets: PromotionTarget[] } {
	const open = getOpenPromotionCampaign(db);
	if (open) return { created: false, campaign: open, targets: listPromotionTargets(db, open.fiscalYear) };

	const existing = getPromotionCampaign(db, input.fiscalYear);
	if (existing) return { created: false, campaign: existing, targets: listPromotionTargets(db, input.fiscalYear) };

	return db.transaction(() => {
		createPromotionCampaign(db, {
			fiscalYear: input.fiscalYear,
			startedAt: input.startedAt,
			deadlineAt: input.deadlineAt,
			closedAt: null,
			origin: input.origin,
		});

		const advanced = listMembers(db, { status: 'active' }).flatMap((member) => {
			if (!isPromotionTarget(member.grade)) return [];
			const gradeTo = nextPromotionGrade(member.grade);
			if (gradeTo === null) return [];
			setMemberGrade(db, member.discordId, gradeTo);
			upsertYearRecord(db, {
				discordId: member.discordId,
				fiscalYear: input.fiscalYear,
				grade: gradeTo,
				status: member.status,
				note: promotionNote(member.grade, gradeTo),
				recordedAt: input.startedAt,
			});
			return [{ discordId: member.discordId, gradeFrom: member.grade, gradeTo, choice: 'auto' as const, answeredAt: input.startedAt }];
		});
		addPromotionTargets(db, input.fiscalYear, advanced);

		const campaign = getPromotionCampaign(db, input.fiscalYear);
		if (!campaign) throw new Error('promotion campaign create failed');
		return { created: true, campaign, targets: listPromotionTargets(db, input.fiscalYear) };
	});
}

export function createPromotionCampaign(db: Database, campaign: PromotionCampaign): void {
	db.insert(tables.promotionCampaigns)
		.values(campaign)
		.onConflictDoUpdate({
			target: tables.promotionCampaigns.fiscalYear,
			set: {
				startedAt: campaign.startedAt,
				deadlineAt: campaign.deadlineAt,
				closedAt: null,
				origin: campaign.origin,
			},
		})
		.run();
}

export function addPromotionTargets(
	db: Database,
	fiscalYear: number,
	targets: readonly {
		discordId: string;
		gradeFrom: number | null;
		gradeTo?: number | null;
		choice?: PromotionTarget['choice'];
		answeredAt?: number | null;
	}[],
): void {
	for (const target of targets) {
		db.insert(tables.promotionTargets)
			.values({
				fiscalYear,
				discordId: target.discordId,
				gradeFrom: target.gradeFrom,
				gradeTo: target.gradeTo ?? null,
				answeredAt: target.answeredAt ?? null,
				choice: target.choice ?? null,
			})
			.onConflictDoNothing({ target: [tables.promotionTargets.fiscalYear, tables.promotionTargets.discordId] })
			.run();
	}
}

export function listPromotionTargets(db: Database, fiscalYear: number): PromotionTarget[] {
	return db
		.select()
		.from(tables.promotionTargets)
		.where(eq(tables.promotionTargets.fiscalYear, fiscalYear))
		.orderBy(sql`${tables.promotionTargets.gradeFrom} NULLS LAST`, asc(tables.promotionTargets.discordId))
		.all();
}

export function getPromotionTarget(db: Database, fiscalYear: number, discordId: string): PromotionTarget | null {
	return (
		db
			.select()
			.from(tables.promotionTargets)
			.where(and(eq(tables.promotionTargets.fiscalYear, fiscalYear), eq(tables.promotionTargets.discordId, discordId)))
			.get() ?? null
	);
}

export function markPromotionDm(
	db: Database,
	fiscalYear: number,
	discordId: string,
	state: 'sent' | 'failed',
	error: string | null = null,
): void {
	db.update(tables.promotionTargets)
		.set({ dmState: state, dmError: error })
		.where(and(eq(tables.promotionTargets.fiscalYear, fiscalYear), eq(tables.promotionTargets.discordId, discordId)))
		.run();
}

export function promotionUnreachableReportedAt(db: Database, fiscalYear: number): number | null {
	return (
		db
			.select({ value: tables.promotionCampaigns.unreachableReportedAt })
			.from(tables.promotionCampaigns)
			.where(eq(tables.promotionCampaigns.fiscalYear, fiscalYear))
			.get()?.value ?? null
	);
}

export function markPromotionUnreachableReported(db: Database, fiscalYear: number, now: number = Date.now()): void {
	db.update(tables.promotionCampaigns)
		.set({ unreachableReportedAt: now })
		.where(eq(tables.promotionCampaigns.fiscalYear, fiscalYear))
		.run();
}

export function closePromotionCampaign(db: Database, fiscalYear: number, now: number = Date.now()): number {
	const unanswered = db
		.select({ discordId: tables.promotionTargets.discordId })
		.from(tables.promotionTargets)
		.where(and(eq(tables.promotionTargets.fiscalYear, fiscalYear), isNull(tables.promotionTargets.answeredAt)))
		.all();
	for (const row of unanswered) {
		db.update(tables.promotionTargets)
			.set({
				answeredAt: now,
				choice: 'unanswered',
				note: null,
				gradeTo: sql`${tables.promotionTargets.gradeFrom}`,
			})
			.where(
				and(
					eq(tables.promotionTargets.fiscalYear, fiscalYear),
					eq(tables.promotionTargets.discordId, row.discordId),
					isNull(tables.promotionTargets.answeredAt),
				),
			)
			.run();
	}
	db.update(tables.promotionCampaigns).set({ closedAt: now }).where(eq(tables.promotionCampaigns.fiscalYear, fiscalYear)).run();
	return unanswered.length;
}
