import { Hono } from 'hono';
import { csrfToken, readCookie, verifySession, type SessionPayload } from '../auth/session';
import { applyFormSchema, buildApplyPending, DEPARTMENT_OPTIONS, GENDER_OPTIONS, INSURANCE_OPTIONS, profileFromForm } from '../apply/form';
import { GRADE_OPTIONS } from '../agent/grade';
import { DiscordRest } from '../discord/rest';
import { logError } from '../errors';
import { SESSION_COOKIE } from '../routes/auth';
import type { GuildAgentApi } from '../agent/api';
import type { PendingAction } from '../agent/types';

/**
 * 入部フォームの API（dashboard の /apply）。
 *
 * 認証は Discord OAuth のセッション。ギルドに参加している人だけが送信できる。
 * 送信は承認待ちとして積み、`member.register.execute` の承認 → 台帳の経路は Discord と同じ。
 *
 * 二重送信は、開いている申請があるか・すでに部員かを DO の同じターンで見て止める。
 * CSRF はセッションに紐づくトークン（`x-csrf-token`）と Origin の一致で防ぐ。
 */

type ApplyEnv = {
	SESSION_SECRET?: string;
	DISCORD_GUILD_ID: string;
};

export type ApplyStatus = 'none' | 'pending' | 'approved' | 'denied' | 'expired';

export type ApplyState = {
	authenticated: boolean;
	user: { id: string; name: string } | null;
	/** ギルドに参加しているか（ログイン時の guilds スコープで確認した結果）。判定できなければ null。 */
	inGuild: boolean | null;
	/** 参加を判定できていない（古いセッション・スコープ不足）。連携し直しが必要。 */
	needsReauth: boolean;
	/** すでに部員ならその内容（表示名と学年だけ）。 */
	member: { displayName: string; grade: number | null; status: string } | null;
	status: ApplyStatus;
	pending: { id: string; summary: string; expiresAt: number; requestedAt: number } | null;
	csrf: string | null;
	options: {
		grades: { label: string; value: string }[];
		departments: { label: string; value: string }[];
		genders: { label: string; value: string }[];
		insurances: { label: string; value: string }[];
	};
};

export const applyApi = new Hono<{
	Bindings: Env;
	Variables: { ledger: GuildAgentApi; session: SessionPayload | null; origin: string };
}>();

function sessionSecret(env: Env): string | undefined {
	return (env as unknown as ApplyEnv).SESSION_SECRET;
}

/** リクエストからセッションを読む（app.ts のミドルウェアと同じ判定）。 */
async function readSession(c: { env: Env; req: { header: (name: string) => string | undefined } }): Promise<SessionPayload | null> {
	const secret = sessionSecret(c.env);
	if (!secret) return null;
	return verifySession(secret, readCookie(c.req.header('cookie'), SESSION_COOKIE) ?? '');
}

/** その人の申請状況。開いている承認待ち → 直近の結果、の順に見る。 */
function stateOf(pending: PendingAction[], now: number): { status: ApplyStatus; latest: PendingAction | null } {
	const open = pending.find((item) => item.state === 'open' && item.expiresAt > now);
	if (open) return { status: 'pending', latest: open };
	const latest = pending[0] ?? null;
	if (!latest) return { status: 'none', latest: null };
	if (latest.state === 'approved') return { status: 'approved', latest };
	if (latest.state === 'denied') return { status: 'denied', latest };
	if (latest.state === 'expired' || latest.expiresAt <= now) return { status: 'expired', latest };
	return { status: 'none', latest };
}

function summaryOf(pending: PendingAction | null): ApplyState['pending'] {
	if (!pending) return null;
	return {
		id: pending.id,
		summary: pending.summary,
		expiresAt: pending.expiresAt,
		requestedAt: pending.requestedAt,
	};
}

applyApi.get('/', async (c) => {
	const session = await readSession(c);
	const now = Date.now();
	const secret = sessionSecret(c.env);
	const csrf = session && secret ? await csrfToken(secret, session) : null;

	const inGuild = session === null ? null : (session.inGuild ?? null);
	const base: ApplyState = {
		authenticated: session !== null,
		user: session ? { id: session.userId, name: session.name } : null,
		inGuild,
		// 古いセッション（guilds スコープを付ける前）や判定失敗は「連携し直し」に回す。
		needsReauth: session !== null && inGuild === null,
		member: null,
		status: 'none',
		pending: null,
		csrf,
		options: {
			grades: GRADE_OPTIONS,
			departments: DEPARTMENT_OPTIONS,
			genders: GENDER_OPTIONS,
			insurances: INSURANCE_OPTIONS,
		},
	};
	if (!session) return c.json(base);

	const ledger = c.get('ledger');
	const [member, pending] = await Promise.all([ledger.getMember(session.userId), ledger.listApplyPending(session.userId)]);
	const { status, latest } = stateOf(pending, now);
	return c.json({
		...base,
		member: member ? { displayName: member.displayName, grade: member.grade, status: member.status } : null,
		status: member?.status === 'active' ? ('approved' as const) : status,
		pending: summaryOf(status === 'pending' ? latest : null),
	});
});

/** 送信元が同じオリジンか。独自ヘッダと併用して CSRF を防ぐ。 */
function sameOrigin(c: { req: { header: (name: string) => string | undefined }; get: (key: 'origin') => string }): boolean {
	const origin = c.req.header('origin');
	if (origin === undefined) return false;
	return origin === c.get('origin');
}

applyApi.post('/', async (c) => {
	const session = await readSession(c);
	if (!session) return c.json({ error: 'login required', login: '/auth/login?next=/apply' }, 401);
	if (session.inGuild === null || session.inGuild === undefined) {
		// 参加を判定できていない。再認可（同意画面つき）へ回す。
		return c.json({ error: 'reauth required', login: '/auth/login?next=/apply&reauth=1' }, 403);
	}
	if (session.inGuild !== true) return c.json({ error: 'not in guild' }, 403);

	const secret = sessionSecret(c.env);
	if (!secret) return c.json({ error: 'session secret is not configured' }, 503);

	// CSRF: 独自ヘッダ + Origin の一致。
	if (!sameOrigin(c)) return c.json({ error: 'origin mismatch' }, 403);
	const expected = await csrfToken(secret, session);
	if (c.req.header('x-csrf-token') !== expected) return c.json({ error: 'csrf token mismatch' }, 403);

	const body = await c.req.json().catch(() => null);
	const parsed = applyFormSchema.safeParse(body);
	if (!parsed.success) {
		return c.json(
			{ error: 'invalid', issues: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })) },
			400,
		);
	}

	const ledger = c.get('ledger');
	const rest = new DiscordRest({ token: c.env.DISCORD_BOT_TOKEN });
	const now = Date.now();
	const existingPending = await ledger.listApplyPending(session.userId);
	const { status, latest } = stateOf(existingPending, now);
	if (status === 'pending') return c.json({ error: 'already pending', pending: summaryOf(latest) }, 409);

	const member = await ledger.getMember(session.userId);
	// 部員は情報の更新申請として通す（入部のやり直しは /member reset）。
	const updating = member?.status === 'active';

	// 表示名は Discord から引く（ニックネーム → グローバル表示名 → ユーザー名）。
	// 引けないときにセッションの名前で黙って埋めない。
	let discordMember: { nick?: string | null; user: { global_name?: string | null; username: string } };
	try {
		discordMember = await rest.getMember(c.env.DISCORD_GUILD_ID, session.userId);
	} catch (error) {
		const status = (error as { status?: number }).status;

		if (status === 404) return c.json({ error: 'not in guild' }, 403);
		logError('apply: failed to resolve display name', error, { discordId: session.userId });
		return c.json({ error: 'discord lookup failed' }, 502);
	}
	const resolved = (discordMember.nick ?? discordMember.user.global_name ?? discordMember.user.username).trim();
	if (resolved === '') return c.json({ error: 'display name is empty' }, 502);
	const displayName = resolved.slice(0, 100);

	const request = buildApplyPending({
		user: session.userId,
		displayName,
		grade: Number(parsed.data.grade),
		profile: profileFromForm(parsed.data),
		updating,
	});

	const created = await ledger.createApplyPending({
		user: session.userId,
		actionId: request.actionId,
		input: request.input,
		fields: request.fields,
		summary: request.summary,
		requestedBy: session.userId,
	});
	if (!created.created) {
		if (created.reason === 'member') return c.json({ error: 'already member' }, 409);
		return c.json({ error: 'already pending', pending: summaryOf(created.pending ?? null) }, 409);
	}

	await ledger.recordAudit({
		actorId: session.userId,
		action: 'member.apply.submit',
		target: session.userId,
		detail: { pendingId: created.pending.id, updating },
	});

	return c.json({ ok: true, status: 'pending' as const, pending: summaryOf(created.pending) });
});
