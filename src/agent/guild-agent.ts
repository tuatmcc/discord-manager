import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env';
import { SCHEMA_STATEMENTS } from './schema';
import type { AuditEntry, Member, NewMember, PendingAction, PendingState } from './types';
import { newId } from '../lib/id';

const DEFAULT_PENDING_TTL_MS = 7 * 24 * 60 * 60 * 1000;

type MemberRow = {
	discord_id: string;
	display_name: string;
	real_name: string | null;
	student_id: string | null;
	grade: number | null;
	status: string;
	joined_at: number | null;
	approved_at: number | null;
	consent_at: number | null;
	source: string | null;
	updated_at: number;
};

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

function toMember(row: MemberRow): Member {
	return {
		discordId: row.discord_id,
		displayName: row.display_name,
		realName: row.real_name,
		studentId: row.student_id,
		grade: row.grade,
		status: row.status as Member['status'],
		joinedAt: row.joined_at,
		approvedAt: row.approved_at,
		consentAt: row.consent_at,
		source: row.source,
		updatedAt: row.updated_at,
	};
}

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
			this.migrate();
		});
	}

	private migrate(): void {
		for (const statement of SCHEMA_STATEMENTS) {
			this.ctx.storage.sql.exec(statement);
		}
	}

	// --- 台帳 ---

	listMembers(filter: { status?: string; grade?: number } = {}): Member[] {
		const clauses: string[] = [];
		const params: unknown[] = [];
		if (filter.status) {
			clauses.push('status = ?');
			params.push(filter.status);
		}
		if (filter.grade !== undefined) {
			clauses.push('grade = ?');
			params.push(filter.grade);
		}
		const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
		const rows = this.ctx.storage.sql
			.exec<MemberRow>(`SELECT * FROM members ${where} ORDER BY grade NULLS LAST, display_name`, ...params)
			.toArray();
		return rows.map(toMember);
	}

	getMember(discordId: string): Member | null {
		const row = this.ctx.storage.sql.exec<MemberRow>('SELECT * FROM members WHERE discord_id = ?', discordId).toArray()[0];
		return row ? toMember(row) : null;
	}

	upsertMember(input: NewMember): Member {
		const now = Date.now();
		const status = input.status ?? 'pending';
		this.ctx.storage.sql.exec(
			`INSERT INTO members (discord_id, display_name, real_name, student_id, grade, status, joined_at, approved_at, consent_at, source, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(discord_id) DO UPDATE SET
				display_name = excluded.display_name,
				real_name    = COALESCE(excluded.real_name, members.real_name),
				student_id   = COALESCE(excluded.student_id, members.student_id),
				grade        = COALESCE(excluded.grade, members.grade),
				status       = excluded.status,
				joined_at    = COALESCE(excluded.joined_at, members.joined_at),
				consent_at   = COALESCE(excluded.consent_at, members.consent_at),
				source       = COALESCE(excluded.source, members.source),
				updated_at   = excluded.updated_at`,
			input.discordId,
			input.displayName,
			input.realName ?? null,
			input.studentId ?? null,
			input.grade ?? null,
			status,
			input.joinedAt ?? now,
			status === 'active' ? now : null,
			input.consentAt ?? null,
			input.source ?? null,
			now,
		);
		const member = this.getMember(input.discordId);
		if (!member) throw new Error('upsert failed');
		return member;
	}

	setMemberStatus(discordId: string, status: Member['status']): Member | null {
		const now = Date.now();
		const approvedAt = status === 'active' ? now : null;
		this.ctx.storage.sql.exec(
			'UPDATE members SET status = ?, approved_at = COALESCE(?, approved_at), updated_at = ? WHERE discord_id = ?',
			status,
			approvedAt,
			now,
			discordId,
		);
		return this.getMember(discordId);
	}

	countByGrade(): { grade: number | null; count: number }[] {
		return this.ctx.storage.sql
			.exec<{ grade: number | null; count: number }>(
				`SELECT grade, COUNT(*) AS count FROM members WHERE status = 'active' GROUP BY grade ORDER BY grade NULLS LAST`,
			)
			.toArray();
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
