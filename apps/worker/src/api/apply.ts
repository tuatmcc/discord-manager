import { Hono, type Context } from 'hono';
import type { input } from 'zod';
import { csrfToken, type SessionPayload } from '../auth/session';
import { applyFormSchema, buildApplyPending, DEPARTMENT_OPTIONS, GENDER_OPTIONS, INSURANCE_OPTIONS, profileFromForm } from '../apply/form';
import { GRADE_OPTIONS } from '../domain/grade';
import type { DiscordRest } from '../discord/rest';
import { logError } from '../discord/errors';
import type { StoreApi } from '../store/contract';
import type { PendingActionView } from '../domain/types';
import { notifyPendingApproval } from '../discord/pending-notification';
import { actionInputSignatureOf, isPendingExecutable } from '../actions/registry';

export type ApplyStatus = 'none' | 'pending' | 'approved' | 'denied' | 'expired';

export type ApplyState = {
	authenticated: boolean;
	user: { id: string; username: string } | null;
	/** サーバーに参加しているか（bot で確認した結果）。判定できなければ null。 */
	inGuild: boolean | null;
	needsReauth: boolean;
	member: { displayName: string; grade: number | null; status: string; profile: Record<string, string | null> } | null;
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

type ApplyApiEnv = {
	Variables: {
		store: StoreApi;
		origin: string;
		session: SessionPayload | null;
		sessionSecret: string | undefined;
		rest: DiscordRest;
	};
};

type ApplySubmission = {
	in: { json: Omit<input<typeof applyFormSchema>, 'consent'> & { consent: boolean }; header: { 'x-csrf-token': string } };
};

function stateOf(pending: PendingActionView[], now: number): { status: ApplyStatus; latest: PendingActionView | null } {
	const open = pending.find((item) => item.state === 'open' && item.expiresAt > now);
	if (open) return { status: 'pending', latest: open };
	const latest = pending[0] ?? null;
	if (!latest) return { status: 'none', latest: null };
	if (latest.state === 'approved') return { status: 'approved', latest };
	if (latest.state === 'denied') return { status: 'denied', latest };
	if (latest.state === 'expired' || latest.expiresAt <= now) return { status: 'expired', latest };
	return { status: 'none', latest };
}

async function resolveApplyState(
	store: StoreApi,
	pending: PendingActionView[],
	now: number,
): Promise<{ status: ApplyStatus; latest: PendingActionView | null }> {
	const state = stateOf(pending, now);
	if (state.status !== 'pending' || state.latest === null) return state;

	const full = await store.getPending(state.latest.id);
	if (full === null || isPendingExecutable(full)) return state;

	if (!(await store.resolvePending(full.id, 'expired', 'system'))) {
		return stateOf(await store.listApplyPending(full.requestedBy), now);
	}
	await store.recordAudit({
		actorId: 'system',
		action: 'pending.expire',
		target: full.actionId,
		detail: { pendingId: full.id, reason: 'unusable' },
	});
	return { status: 'expired', latest: full };
}

function summaryOf(pending: PendingActionView | null): ApplyState['pending'] {
	if (!pending) return null;
	return {
		id: pending.id,
		summary: pending.summary,
		expiresAt: pending.expiresAt,
		requestedAt: pending.requestedAt,
	};
}

async function getApplyState(c: Context<ApplyApiEnv, '/'>) {
	const session = c.get('session');
	const now = Date.now();
	const secret = c.get('sessionSecret');
	const csrf = session && secret ? await csrfToken(secret, session) : null;

	const inGuild = session === null ? null : (session.inGuild ?? null);
	const base: ApplyState = {
		authenticated: session !== null,
		user: session ? { id: session.userId, username: session.username ?? session.name } : null,
		inGuild,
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
	if (!session) return c.json(base, 200);

	const store = c.get('store');
	const [detail, pending] = await Promise.all([store.getMemberDetail(session.userId), store.listApplyPending(session.userId)]);
	const { status, latest } = await resolveApplyState(store, pending, now);
	return c.json({
		...base,
		member: detail
			? {
					displayName: detail.member.displayName,
					grade: detail.member.grade,
					status: detail.member.status,
					profile: detail.member.status === 'active' ? detail.profile : {},
				}
			: null,
		status: detail?.member.status === 'active' ? ('approved' as const) : status,
		pending: summaryOf(status === 'pending' ? latest : null),
	});
}

function sameOrigin(c: { req: { header: (name: string) => string | undefined }; get: (key: 'origin') => string }): boolean {
	const origin = c.req.header('origin');
	if (origin === undefined) return false;
	return origin === c.get('origin');
}

async function submitApplication(c: Context<ApplyApiEnv, '/', ApplySubmission>) {
	const session = c.get('session');
	if (!session) return c.json({ error: 'login required', login: '/auth/login?next=/apply' }, 401);
	if (session.inGuild === null || session.inGuild === undefined) {
		return c.json({ error: 'reauth required', login: '/auth/login?next=/apply&reauth=1' }, 403);
	}
	if (session.inGuild !== true) return c.json({ error: 'not in guild' }, 403);

	const secret = c.get('sessionSecret');
	if (!secret) return c.json({ error: 'session secret is not configured' }, 503);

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

	const store = c.get('store');
	const rest = c.get('rest');
	const now = Date.now();
	const existingPending = await store.listApplyPending(session.userId);
	const { status, latest } = await resolveApplyState(store, existingPending, now);
	if (status === 'pending') return c.json({ error: 'already pending', pending: summaryOf(latest) }, 409);

	const member = await store.getMember(session.userId);
	const updating = member?.status === 'active';

	let discordMember: { nick?: string | null; user: { global_name?: string | null; username: string } };
	try {
		discordMember = await rest.getMember(session.userId);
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
		username: discordMember.user.username,
		displayName,
		grade: Number(parsed.data.grade),
		profile: profileFromForm(parsed.data),
		updating,
	});

	const created = await store.createApplyPending({
		user: session.userId,
		actionId: request.actionId,
		input: request.input,
		inputSignature: actionInputSignatureOf(request.actionId),
		fields: request.fields,
		summary: request.summary,
		requestedBy: session.userId,
	});
	if (!created.created) {
		if (created.reason === 'member') return c.json({ error: 'already member' }, 409);
		return c.json({ error: 'already pending', pending: summaryOf(created.pending ?? null) }, 409);
	}

	await store.recordAudit({
		actorId: session.userId,
		action: 'member.apply.submit',
		target: session.userId,
		detail: { pendingId: created.pending.id, updating },
	});

	try {
		const channelId = (await store.getSettings()).approvalChannelId;
		if (channelId !== null) {
			const message = await notifyPendingApproval({
				channelId,
				rest,
				pending: created.pending,
				footer: '承認すると登録され、学年ロールが付きます。',
			});
			await store.recordPendingApprovalMessage(created.pending.id, { channelId, messageId: message.id });
		}
	} catch (error) {
		logError('apply: failed to notify approval channel', error, { pendingId: created.pending.id });
	}

	return c.json({ ok: true, status: 'pending' as const, pending: summaryOf(created.pending) }, 200);
}

export const applyApi = new Hono<ApplyApiEnv>().get('/', getApplyState).post('/', submitApplication);

export type ApplyApiType = typeof applyApi;
