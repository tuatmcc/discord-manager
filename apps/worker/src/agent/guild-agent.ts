import { DurableObject } from 'cloudflare:workers';
import { resolveGrade, fiscalYearOf } from './grade';
import * as ledger from './ledger';
import { migrate, type SqlDatabase } from './sql';
import type {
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

type PendingRow = {
	id: string;
	action_id: string;
	input_json: string;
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
		summary: row.summary,
		requestedBy: row.requested_by,
		requestedAt: row.requested_at,
		expiresAt: row.expires_at,
		state: row.state as PendingState,
		resolvedBy: row.resolved_by,
		resolvedAt: row.resolved_at,
	};
}

/**
 * ギルド単位の台帳。
 *
 * ここは決定論的な処理だけを置く。LLM を挟む処理（自然言語の解釈など）はこのオブジェクトに入れない。
 * 1ギルド = 1オブジェクトなので、ロール付与のような直列化したい書き込みはここを通す。
 */
export class GuildAgent extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		void ctx.blockConcurrencyWhile(async () => {
			migrate(this.db());
		});
	}

	private db(): SqlDatabase {
		// DO の SqlStorage は exec の戻りがカーソル。この台帳が使う範囲だけの型に寄せる。
		return this.ctx.storage.sql as unknown as SqlDatabase;
	}

	private view(member: Member, settings: GuildSettings, now: Date): MemberView {
		const { grade, source } = resolveGrade(member, now, settings);
		return { ...member, grade, gradeSource: source };
	}

	// --- 台帳 ---

	listMembers(filter: { status?: string; grade?: number } = {}): MemberView[] {
		const db = this.db();
		const settings = ledger.readSettings(db);
		const now = new Date();
		return ledger
			.listMembers(db, { status: filter.status })
			.map((member) => this.view(member, settings, now))
			.filter((view) => filter.grade === undefined || view.grade === filter.grade);
	}

	getMember(discordId: string): MemberView | null {
		const db = this.db();
		const member = ledger.getMember(db, discordId);
		return member ? this.view(member, ledger.readSettings(db), new Date()) : null;
	}

	getMemberDetail(discordId: string): MemberDetail | null {
		const db = this.db();
		const member = ledger.getMember(db, discordId);
		if (!member) return null;
		return {
			member: this.view(member, ledger.readSettings(db), new Date()),
			profile: ledger.getProfile(db, discordId),
			history: ledger.getMemberHistory(db, discordId),
		};
	}

	upsertMember(input: NewMember): MemberView {
		const db = this.db();
		const member = ledger.upsertMember(db, input);
		return this.view(member, ledger.readSettings(db), new Date());
	}

	setMemberStatus(discordId: string, status: Member['status']): MemberView | null {
		const db = this.db();
		const member = ledger.setMemberStatus(db, discordId, status);
		return member ? this.view(member, ledger.readSettings(db), new Date()) : null;
	}

	setGradeOverride(discordId: string, grade: number | null): MemberView | null {
		const db = this.db();
		const member = ledger.setGradeOverride(db, discordId, grade);
		return member ? this.view(member, ledger.readSettings(db), new Date()) : null;
	}

	countByGrade(): { grade: number | null; count: number }[] {
		const counts = new Map<number | null, number>();
		for (const member of this.listMembers({ status: 'active' })) {
			counts.set(member.grade, (counts.get(member.grade) ?? 0) + 1);
		}
		return [...counts.entries()].map(([grade, count]) => ({ grade, count })).sort((a, b) => (a.grade ?? 99) - (b.grade ?? 99));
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

	// --- 年度ごとの履歴 ---

	snapshotYear(fiscalYear?: number): { fiscalYear: number; count: number } {
		const db = this.db();
		const settings = ledger.readSettings(db);
		const now = new Date();
		const year = fiscalYear ?? fiscalYearOf(now, settings.fiscalStartMonth);

		let count = 0;
		for (const member of ledger.listMembers(db)) {
			if (member.status === 'left') continue;
			const { grade } = resolveGrade(member, now, settings);
			ledger.upsertYearRecord(db, {
				discordId: member.discordId,
				fiscalYear: year,
				grade,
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
		summary: string;
		requestedBy: string;
		ttlMs?: number;
	}): PendingAction {
		const now = Date.now();
		const id = newId('pa');
		this.ctx.storage.sql.exec(
			`INSERT INTO pending_actions (id, action_id, input_json, summary, requested_by, requested_at, expires_at, state)
			 VALUES (?, ?, ?, ?, ?, ?, ?, 'open')`,
			id,
			input.actionId,
			JSON.stringify(input.input),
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
