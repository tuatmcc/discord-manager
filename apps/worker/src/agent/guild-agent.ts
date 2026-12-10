import { DurableObject } from 'cloudflare:workers';
import { parseGuildAgentName } from './client';
import { REGISTER_EXECUTE_ACTION_ID } from './apply';
import { fiscalYearOf, OB_OG_GRADE } from './grade';
import { isPlausibleCorrection, isPromotionTarget, PROMOTION_REMINDER_OFFSETS_MS, promotionOutcome } from './promotion';
import { promotionDmMessage } from '../discord/promotion';
import * as ledger from './ledger';
import { diffGradeRoles } from './role-sync';
import {
	claimDueResync,
	enqueueResyncJob,
	listRoleJobs,
	markResyncDone,
	markResyncRetry,
	nextDueDelay,
	nextResyncDueDelay,
	queueCounts,
	queueRoleDiff,
	resyncCounts,
	ROLE_QUEUE_MAX_DELAY_MS,
	ROLE_QUEUE_SPACING_MS,
	runRoleQueueOnce,
	type RoleJobView,
	type RoleQueueState,
} from './role-queue';
import { migrate, type SqlDatabase } from './sql';
import { DiscordRest } from '../discord/rest';
import type {
	PendingField,
	PromotionCampaign,
	PromotionChoice,
	PromotionTarget,
	AuditEntry,
	GuildSettings,
	Member,
	MemberDetail,
	MemberView,
	NewMember,
	PendingAction,
	PendingState,
	YearRecord,
} from './types';
import { newId } from '../lib/id';

const DEFAULT_PENDING_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** キューの最初の一歩までの待ち（interaction の応答を待たせないための小休止）。 */
const ROLE_START_DELAY_MS = 500;

type PendingRow = {
	id: string;
	action_id: string;
	input_json: string;
	fields_json: string | null;
	summary: string;
	requested_by: string;
	requested_at: number;
	expires_at: number;
	state: string;
	resolved_by: string | null;
	resolved_at: number | null;
};

function toPending(row: PendingRow): PendingAction {
	return {
		id: row.id,
		actionId: row.action_id,
		input: JSON.parse(row.input_json) as Record<string, unknown>,
		fields: parsePendingFields(row.fields_json),
		summary: row.summary,
		requestedBy: row.requested_by,
		requestedAt: row.requested_at,
		expiresAt: row.expires_at,
		state: row.state as PendingState,
		resolvedBy: row.resolved_by,
		resolvedAt: row.resolved_at,
	};
}

/** 承認待ちの表示用項目。壊れていたら空にして summary にフォールバックする。 */
function parsePendingFields(json: string | null): PendingField[] {
	if (!json) return [];
	try {
		const parsed = JSON.parse(json) as unknown;
		if (!Array.isArray(parsed)) return [];
		return parsed.filter(
			(field): field is PendingField =>
				typeof field === 'object' &&
				field !== null &&
				typeof (field as PendingField).label === 'string' &&
				typeof (field as PendingField).value === 'string',
		);
	} catch (error) {
		// 壊れた fields_json を「項目なし」で隠さない。表示できないなら失敗として返す。
		throw new Error(`pending の表示項目が壊れている: ${error instanceof Error ? error.message : String(error)}`);
	}
}

/**
 * ギルド単位の台帳。
 *
 * ここは決定論的な処理だけを置く。LLM を挟む処理（自然言語の解釈など）はこのオブジェクトに入れない。
 * 1ギルド = 1オブジェクトなので、ロール付与のような直列化したい書き込みはここを通す。
 */
export class GuildAgent extends DurableObject<Env> {
	private readonly guildId: string;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		const guildId = parseGuildAgentName(ctx.id.name);
		if (guildId === null) {
			throw new Error(`GuildAgent は guild:<guildId> という名前でしか作れない: ${ctx.id.name ?? '(名前なし)'}`);
		}
		this.guildId = guildId;
		void ctx.blockConcurrencyWhile(async () => {
			migrate(this.db());
			// デプロイで isolate が落ちても、未処理のロールジョブ・再同期は拾い直す。
			if (nextDueDelay(this.db()) !== null || nextResyncDueDelay(this.db()) !== null) await this.scheduleAlarm(1_000);
		});
	}

	private db(): SqlDatabase {
		// DO の SqlStorage は exec の戻りがカーソル。この台帳が使う範囲だけの型に寄せる。
		return this.ctx.storage.sql as unknown as SqlDatabase;
	}

	// --- 台帳 ---

	listMembers(filter: { status?: string; grade?: number } = {}): MemberView[] {
		return ledger.listMembers(this.db(), filter);
	}

	getMember(discordId: string): MemberView | null {
		return ledger.getMember(this.db(), discordId);
	}

	getMemberDetail(discordId: string): MemberDetail | null {
		const db = this.db();
		const member = ledger.getMember(db, discordId);
		if (!member) return null;
		return {
			member,
			profile: ledger.getProfile(db, discordId),
			history: ledger.getMemberHistory(db, discordId),
		};
	}

	upsertMember(input: NewMember): MemberView {
		return ledger.upsertMember(this.db(), input);
	}

	setMemberStatus(discordId: string, status: Member['status']): MemberView | null {
		return ledger.setMemberStatus(this.db(), discordId, status);
	}

	setMemberGrade(discordId: string, grade: number | null): MemberView | null {
		return ledger.setMemberGrade(this.db(), discordId, grade);
	}

	// --- 設定 ---

	getSettings(): GuildSettings {
		return ledger.readSettings(this.db());
	}

	setSetting(key: string, value: string): GuildSettings {
		const db = this.db();
		ledger.writeSetting(db, key, value);
		return ledger.readSettings(db);
	}

	setGradeRole(grade: number, roleId: string): GuildSettings {
		const db = this.db();
		ledger.setGradeRole(db, grade, roleId);
		return ledger.readSettings(db);
	}

	clearGradeRole(grade: number): GuildSettings {
		const db = this.db();
		ledger.clearGradeRole(db, grade);
		return ledger.readSettings(db);
	}

	// --- ロール付与キュー ---

	private async scheduleAlarm(delayMs: number): Promise<void> {
		const at = Date.now() + Math.max(0, delayMs);
		const current = await this.ctx.storage.getAlarm();
		// すでに近い時刻の alarm があれば、それを後ろにずらさない。
		if (current !== null && current <= at) return;
		await this.ctx.storage.setAlarm(at);
	}

	/**
	 * 台帳の学年と実際のロールを突き合わせ、差分をキューに積む。
	 * 実送信は alarm が 1件ずつ行う（ギルド単位で直列・レート制限つき）。
	 */
	async syncMemberRoles(discordId: string): Promise<{ queued: number }> {
		const member = this.getMember(discordId);
		if (!member) return { queued: 0 };

		const settings = ledger.readSettings(this.db());
		const rest = new DiscordRest({ token: this.env.DISCORD_BOT_TOKEN });
		let actualRoleIds: string[] = [];
		try {
			const discordMember = await rest.getMember(this.guildId, discordId);
			actualRoleIds = discordMember.roles;
		} catch (error) {
			// まだギルドに居ない / 退出済みならロールの話はできない。
			if ((error as { status?: number }).status === 404) return { queued: 0 };
			throw error;
		}

		// 在籍（active）だけが学年ロールを持つ。承認待ちの間は付与しない。
		const expectedGrade = member.status === 'active' ? member.grade : null;
		const drift = diffGradeRoles({ grade: expectedGrade, settings, actualRoleIds });
		const queued = queueRoleDiff(this.db(), { discordId, missing: drift.missing, unexpected: drift.unexpected });
		if (queued > 0) await this.scheduleAlarm(ROLE_START_DELAY_MS);
		return { queued };
	}

	/**
	 * 全員のロール再同期をキューに積む（対応表の変更を既存部員へ遡及させる入口）。
	 * 実際の突き合わせは alarm が1人ずつ行うので、ここでは積むだけ。
	 */
	async enqueueRoleResync(): Promise<{ enqueued: number }> {
		const db = this.db();
		let enqueued = 0;
		for (const member of ledger.listMembers(db)) {
			if (enqueueResyncJob(db, member.discordId)) enqueued += 1;
		}
		if (enqueued > 0) await this.scheduleAlarm(ROLE_START_DELAY_MS);
		return { enqueued };
	}

	roleQueueStatus(): { queued: number; done: number; failed: number; resyncing: number; resyncFailed: number } {
		const resync = resyncCounts(this.db());
		return { ...queueCounts(this.db()), resyncing: resync.queued, resyncFailed: resync.failed };
	}

	listRoleJobs(input: { states?: RoleQueueState[]; limit?: number } = {}): RoleJobView[] {
		return listRoleJobs(this.db(), { states: input.states, limit: input.limit ?? 20 });
	}

	// --- 登録のリセット ---

	resetStats(discordId: string) {
		return ledger.resetStats(this.db(), discordId);
	}

	resetMember(discordId: string) {
		return ledger.resetMember(this.db(), discordId);
	}

	async queueRoleRemovals(discordId: string, roleIds: readonly string[]): Promise<{ queued: number }> {
		const queued = queueRoleDiff(this.db(), { discordId, missing: [], unexpected: [...roleIds] });
		if (queued > 0) await this.scheduleAlarm(ROLE_START_DELAY_MS);
		return { queued };
	}

	/**
	 * 再同期を1人分進める。1人ごとに間隔を空け、Discord のレート制限に当てない。
	 * 突き合わせで積まれたロール操作は、次の alarm が1件ずつ適用する。
	 */
	private async runRoleResyncTick(): Promise<number | null> {
		const now = Date.now();
		const job = claimDueResync(this.db(), now);
		if (!job) return null;

		try {
			await this.syncMemberRoles(job.discordId);
			markResyncDone(this.db(), job.discordId, now);
		} catch (error) {
			console.error('role resync failed', { discordId: job.discordId, error: String(error) });
			markResyncRetry(this.db(), job.discordId, error instanceof Error ? error.message : String(error), now);
		}

		const delay = nextResyncDueDelay(this.db(), now);
		if (delay === null) return null;
		return Math.min(Math.max(delay, ROLE_QUEUE_SPACING_MS), ROLE_QUEUE_MAX_DELAY_MS);
	}

	/** ロールキューを1件進める。次のジョブがあれば alarm を引き直す。 */
	async alarm(): Promise<void> {
		const rest = new DiscordRest({ token: this.env.DISCORD_BOT_TOKEN });
		const result = await runRoleQueueOnce({
			db: this.db(),
			guildId: this.guildId,
			rest,
		});
		for (const job of result.processed) {
			console.log('role queue', job.op, { discordId: job.discordId, roleId: job.roleId, ok: job.ok, error: job.error });
		}

		// 失敗したら握りつぶさず投げる（alarm は Cloudflare が再試行し、ログにも残る）。
		const nextResync = await this.runRoleResyncTick();
		const nextPromotion = await this.promotionTick();

		const delays = [result.nextDelayMs, nextResync, nextPromotion].filter((value): value is number => value !== null);
		if (delays.length > 0) await this.ctx.storage.setAlarm(Date.now() + Math.min(...delays));
	}

	// --- 進級確認（4月の DM） ---

	private async ensureAlarm(at: number): Promise<void> {
		const current = await this.ctx.storage.getAlarm();
		if (current === null || at < current) await this.ctx.storage.setAlarm(at);
	}

	/** キャンペーンを作り、対象者（学部1〜修士2の在籍者）を並べる。既にあれば作らない。 */
	async startPromotionCampaign(
		fiscalYear: number,
		deadlineAt: number,
	): Promise<{ created: boolean; campaign: PromotionCampaign; targets: PromotionTarget[] }> {
		const db = this.db();
		const existing = ledger.getPromotionCampaign(db, fiscalYear);
		if (existing) {
			return { created: false, campaign: existing, targets: ledger.listPromotionTargets(db, fiscalYear) };
		}

		const startedAt = Date.now();
		ledger.createPromotionCampaign(db, { fiscalYear, startedAt, deadlineAt, closedAt: null });
		const targets = ledger
			.listMembers(db, { status: 'active' })
			.flatMap((member) => (isPromotionTarget(member.grade) ? [{ discordId: member.discordId, gradeFrom: member.grade }] : []));
		ledger.addPromotionTargets(db, fiscalYear, targets);

		const campaign = ledger.getPromotionCampaign(db, fiscalYear);
		if (!campaign) throw new Error('promotion campaign create failed');
		await this.ensureAlarm(deadlineAt - (PROMOTION_REMINDER_OFFSETS_MS[0] ?? 0));
		return { created: true, campaign, targets: ledger.listPromotionTargets(db, fiscalYear) };
	}

	getPromotionCampaign(fiscalYear: number): PromotionCampaign | null {
		return ledger.getPromotionCampaign(this.db(), fiscalYear);
	}

	getOpenPromotionCampaign(): PromotionCampaign | null {
		return ledger.getOpenPromotionCampaign(this.db());
	}

	/** その他の回答を承認したときに、学年と年度履歴を反映する。 */
	applyPromotionGrade(discordId: string, fiscalYear: number, grade: number, note: string | null): Member | null {
		const db = this.db();
		const member = ledger.setMemberGrade(db, discordId, grade);
		if (!member) return null;
		ledger.upsertYearRecord(db, {
			discordId,
			fiscalYear,
			grade,
			status: member.status,
			note,
			recordedAt: Date.now(),
		});
		return ledger.getMember(db, discordId);
	}

	listPromotionTargets(fiscalYear: number): PromotionTarget[] {
		return ledger.listPromotionTargets(this.db(), fiscalYear);
	}

	markPromotionDm(fiscalYear: number, discordId: string, state: 'sent' | 'failed', error: string | null = null): void {
		ledger.markPromotionDm(this.db(), fiscalYear, discordId, state, error);
	}

	/** 回答（進級・据え置き・卒業）を受け付けて学年を更新する。 */
	answerPromotion(
		fiscalYear: number,
		discordId: string,
		choice: PromotionChoice,
	):
		| { ok: true; gradeFrom: number; gradeTo: number; note: string | null }
		| { ok: false; reason: 'closed' | 'deadline' | 'answered' | 'not-target' | 'unknown-grade' | 'invalid' } {
		const db = this.db();
		const campaign = ledger.getPromotionCampaign(db, fiscalYear);
		if (!campaign || campaign.closedAt !== null) return { ok: false, reason: 'closed' };
		if (Date.now() > campaign.deadlineAt) return { ok: false, reason: 'deadline' };

		const target = ledger.getPromotionTarget(db, fiscalYear, discordId);
		if (!target) return { ok: false, reason: 'not-target' };
		if (target.answeredAt !== null) return { ok: false, reason: 'answered' };

		const member = ledger.getMember(db, discordId);
		if (!member || member.grade === null) return { ok: false, reason: 'unknown-grade' };
		const outcome = promotionOutcome(member.grade, choice);
		if (!outcome) return { ok: false, reason: 'invalid' };

		if (!ledger.markPromotionAnswered(db, fiscalYear, discordId, choice, outcome.grade, null)) {
			return { ok: false, reason: 'answered' };
		}

		const gradeFrom = member.grade;
		ledger.setMemberGrade(db, discordId, outcome.grade);
		ledger.upsertYearRecord(db, {
			discordId,
			fiscalYear,
			grade: outcome.grade,
			status: member.status,
			note: outcome.note,
			recordedAt: Date.now(),
		});
		return { ok: true, gradeFrom, gradeTo: outcome.grade, note: outcome.note };
	}

	/** その他の回答を受け付ける（学年の決定は管理者の承認待ち）。 */
	/** 「違う」で選ばれた学年をそのまま反映する（留年・計算どおりの進級だけ）。 */
	correctPromotion(
		fiscalYear: number,
		discordId: string,
		grade: number,
	):
		| { ok: true; gradeFrom: number; gradeTo: number; note: string }
		| { ok: false; reason: 'closed' | 'deadline' | 'answered' | 'not-target' | 'unknown-grade' | 'invalid' } {
		const db = this.db();
		const campaign = ledger.getPromotionCampaign(db, fiscalYear);
		if (!campaign || campaign.closedAt !== null) return { ok: false, reason: 'closed' };
		if (Date.now() > campaign.deadlineAt) return { ok: false, reason: 'deadline' };

		const target = ledger.getPromotionTarget(db, fiscalYear, discordId);
		if (!target) return { ok: false, reason: 'not-target' };
		if (target.answeredAt !== null) return { ok: false, reason: 'answered' };

		const member = ledger.getMember(db, discordId);
		if (!member || member.grade === null) return { ok: false, reason: 'unknown-grade' };
		if (!isPlausibleCorrection(member.grade, grade)) return { ok: false, reason: 'invalid' };

		if (!ledger.markPromotionAnswered(db, fiscalYear, discordId, 'correct', grade, null)) {
			return { ok: false, reason: 'answered' };
		}

		const gradeFrom = member.grade;
		// OB/OG を選んだら卒業扱い（年度レコードの理由も卒業にする）。
		const note = grade === OB_OG_GRADE ? '卒業' : '本人の申告';
		ledger.setMemberGrade(db, discordId, grade);
		ledger.upsertYearRecord(db, {
			discordId,
			fiscalYear,
			grade,
			status: member.status,
			note,
			recordedAt: Date.now(),
		});
		return { ok: true, gradeFrom, gradeTo: grade, note };
	}

	markPromotionOther(fiscalYear: number, discordId: string, note: string): boolean {
		const db = this.db();
		const campaign = ledger.getPromotionCampaign(db, fiscalYear);
		if (!campaign || campaign.closedAt !== null || Date.now() > campaign.deadlineAt) return false;
		const target = ledger.getPromotionTarget(db, fiscalYear, discordId);
		if (!target || target.answeredAt !== null) return false;
		return ledger.markPromotionAnswered(db, fiscalYear, discordId, 'other', null, note);
	}

	/**
	 * リマインドと締め切り。次の確認までのミリ秒を返す（無ければ null）。
	 * 期限を過ぎた未回答は据え置きとして閉じる。
	 */
	async promotionTick(): Promise<number | null> {
		const db = this.db();
		const campaign = ledger.getOpenPromotionCampaign(db);
		if (!campaign) return null;

		const now = Date.now();
		if (now >= campaign.deadlineAt) {
			const unanswered = ledger.closePromotionCampaign(db, campaign.fiscalYear, now);
			console.log('promotion campaign closed', { fiscalYear: campaign.fiscalYear, unanswered });
			return null;
		}

		let next = campaign.deadlineAt - now;
		const rest = new DiscordRest({ token: this.env.DISCORD_BOT_TOKEN });
		for (const target of ledger.listPromotionTargets(db, campaign.fiscalYear)) {
			if (target.answeredAt !== null || target.dmState !== 'sent') continue;
			if (target.reminders >= PROMOTION_REMINDER_OFFSETS_MS.length) continue;
			const offset = PROMOTION_REMINDER_OFFSETS_MS[target.reminders];
			if (offset === undefined) continue;
			const at = campaign.deadlineAt - offset;
			if (now < at) {
				next = Math.min(next, at - now);
				continue;
			}
			try {
				const dm = await rest.createDM(target.discordId);
				await rest.sendMessage(dm.id, promotionDmMessage(campaign, target, { reminder: true }));
				ledger.bumpPromotionReminder(db, campaign.fiscalYear, target.discordId);
			} catch (error) {
				console.error('promotion reminder failed', { discordId: target.discordId, error: String(error) });
				ledger.markPromotionDm(db, campaign.fiscalYear, target.discordId, 'failed', String(error));
			}
		}
		return next;
	}

	// --- 年度ごとの履歴 ---

	snapshotYear(fiscalYear?: number): { fiscalYear: number; count: number } {
		const db = this.db();
		const settings = ledger.readSettings(db);
		const now = new Date();
		const year = fiscalYear ?? fiscalYearOf(now, settings.fiscalStartMonth);

		let count = 0;
		for (const member of ledger.listMembers(db)) {
			if (member.status === 'left') continue;
			ledger.upsertYearRecord(db, {
				discordId: member.discordId,
				fiscalYear: year,
				grade: member.grade,
				status: member.status,
				note: null,
				recordedAt: Date.now(),
			});
			count += 1;
		}
		return { fiscalYear: year, count };
	}

	listYearRecords(fiscalYear: number): YearRecord[] {
		return ledger.listYearRecords(this.db(), fiscalYear);
	}

	// --- 承認待ち ---

	createPending(input: {
		actionId: string;
		input: Record<string, unknown>;
		fields?: PendingField[];
		summary: string;
		requestedBy: string;
		ttlMs?: number;
	}): PendingAction {
		const now = Date.now();
		const id = newId('pa');
		this.ctx.storage.sql.exec(
			`INSERT INTO pending_actions (id, action_id, input_json, fields_json, summary, requested_by, requested_at, expires_at, state)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
			id,
			input.actionId,
			JSON.stringify(input.input),
			input.fields && input.fields.length > 0 ? JSON.stringify(input.fields) : null,
			input.summary,
			input.requestedBy,
			now,
			now + (input.ttlMs ?? DEFAULT_PENDING_TTL_MS),
		);
		const created = this.getPending(id);
		if (!created) throw new Error('pending create failed');
		return created;
	}

	getPending(id: string): PendingAction | null {
		const row = this.ctx.storage.sql.exec<PendingRow>('SELECT * FROM pending_actions WHERE id = ?', id).toArray()[0];
		return row ? toPending(row) : null;
	}

	/** その人の入部申請の承認待ち（状態を問わず新しい順）。 */
	listApplyPending(discordId: string): PendingAction[] {
		return this.ctx.storage.sql
			.exec<PendingRow>('SELECT * FROM pending_actions WHERE action_id = ? ORDER BY requested_at DESC', REGISTER_EXECUTE_ACTION_ID)
			.toArray()
			.map(toPending)
			.filter((pending) => (pending.input as { user?: unknown }).user === discordId);
	}

	/**
	 * 入部申請の承認待ちを作る。
	 *
	 * 「開いている申請がある」「すでに部員」を同じターンで判定してから作る（DO は直列なので競合しない）。
	 * Web フォームの二重送信はここで止まる。
	 */
	createApplyPending(input: {
		user: string;
		actionId: string;
		input: Record<string, unknown>;
		fields?: PendingField[];
		summary: string;
		requestedBy: string;
	}): { created: true; pending: PendingAction } | { created: false; reason: 'open' | 'member'; pending?: PendingAction } {
		const open = this.listApplyPending(input.user).find((pending) => pending.state === 'open' && pending.expiresAt > Date.now());
		if (open) return { created: false, reason: 'open', pending: open };

		const member = this.getMember(input.user);
		if (member?.status === 'active') return { created: false, reason: 'member' };

		const pending = this.createPending({
			actionId: input.actionId,
			input: input.input,
			fields: input.fields,
			summary: input.summary,
			requestedBy: input.requestedBy,
		});
		return { created: true, pending };
	}

	listPending(state: string = 'open'): PendingAction[] {
		return this.ctx.storage.sql
			.exec<PendingRow>('SELECT * FROM pending_actions WHERE state = ? ORDER BY requested_at', state)
			.toArray()
			.map(toPending);
	}

	resolvePending(id: string, state: PendingState, resolvedBy: string): PendingAction | null {
		this.ctx.storage.sql.exec(
			`UPDATE pending_actions SET state = ?, resolved_by = ?, resolved_at = ? WHERE id = ? AND state = 'open'`,
			state,
			resolvedBy,
			Date.now(),
			id,
		);
		return this.getPending(id);
	}

	// --- 監査ログ ---

	recordAudit(entry: AuditEntry): void {
		this.ctx.storage.sql.exec(
			'INSERT INTO audit_log (id, at, actor_id, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)',
			newId('au'),
			Date.now(),
			entry.actorId,
			entry.action,
			entry.target ?? null,
			entry.detail === undefined || entry.detail === null ? null : JSON.stringify(entry.detail),
		);
	}

	listAudit(limit = 20): { at: number; actorId: string; action: string; target: string | null }[] {
		return this.ctx.storage.sql
			.exec<{ at: number; actor_id: string; action: string; target: string | null }>(
				'SELECT at, actor_id, action, target FROM audit_log ORDER BY at DESC LIMIT ?',
				Math.min(limit, 100),
			)
			.toArray()
			.map((row) => ({ at: row.at, actorId: row.actor_id, action: row.action, target: row.target }));
	}
}
