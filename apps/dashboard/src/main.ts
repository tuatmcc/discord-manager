import { api } from './api';
import type { MemberView } from '@worker/agent/types';

type Settings = { fiscalStartMonth: number; maxGrade: number; gradeRoleIds: Record<string, string> };
type PendingAction = { id: string; actionId: string; summary: string; requestedBy: string; expiresAt: number };
type QueueStatus = { queued: number; done: number; failed: number };

function el<T extends HTMLElement>(selector: string): T | null {
	return document.querySelector<T>(selector);
}

function message(text: string): void {
	const notice = el<HTMLParagraphElement>('#notice');
	if (!notice) return;
	notice.textContent = text;
}

/** URL の `?login=` は /auth/callback からの戻り。理由を日本語で出す。 */
function loginNotice(): void {
	const params = new URLSearchParams(location.search);
	const reason = params.get('login');
	if (!reason) return;
	const messages: Record<string, string> = {
		unconfigured: 'Discord ログインの設定（CLIENT_SECRET / SESSION_SECRET）がまだ入っていない。',
		state: 'ログインの state が一致しなかった。もう一度試してくれ。',
		forbidden: 'このギルドの管理者ではないため入れない。',
		error: 'ログインに失敗した。',
	};
	// どこで落ちたかは /auth/callback が reason= で返す。
	const details: Record<string, string> = {
		client: 'Client Secret が Discord 側の値と一致していない。Developer Portal で Reset してから入れ直す必要がある。',
		code: '認可コードが無効か期限切れ。もう一度ログインし直してくれ。',
		exchange: 'Discord とのトークン交換に失敗した。時間を置いてもう一度試してくれ。',
		user: 'Discord からユーザー情報を取れなかった。',
		guild: 'ギルド情報を取れなかった。bot のトークンとギルド ID を確認する必要がある。',
	};
	const detail = details[params.get('reason') ?? ''];
	const base = messages[reason] ?? 'ログインできなかった。';
	message(detail ? base + ' 原因: ' + detail : base);
}

function showAuth(): void {
	el<HTMLElement>('#auth-section')?.removeAttribute('hidden');
	el<HTMLElement>('#app')?.setAttribute('hidden', '');
}

function showApp(): void {
	el<HTMLElement>('#auth-section')?.setAttribute('hidden', '');
	el<HTMLElement>('#app')?.removeAttribute('hidden');
}

function renderSession(name: string | null): void {
	const target = el<HTMLDivElement>('#session');
	if (!target) return;
	target.textContent = '';
	if (!name) return;
	const label = document.createElement('span');
	label.textContent = name;
	const button = document.createElement('button');
	button.type = 'button';
	button.textContent = 'ログアウト';
	button.addEventListener('click', async () => {
		await fetch('/auth/logout', { method: 'POST', credentials: 'include' });
		location.reload();
	});
	target.append(label, button);
}

function renderSummary(counts: { grade: number | null; count: number }[], pending: number): void {
	const target = el<HTMLDListElement>('#summary');
	if (!target) return;
	const total = counts.reduce((sum, row) => sum + row.count, 0);
	target.innerHTML = '';
	const rows: [string, string][] = [
		['部員', String(total)],
		['承認待ち', String(pending)],
		...counts.map((row): [string, string] => [row.grade === null ? '学年未設定' : `${row.grade}年`, String(row.count)]),
	];
	for (const [label, value] of rows) {
		const dt = document.createElement('dt');
		dt.textContent = label;
		const dd = document.createElement('dd');
		dd.textContent = value;
		target.append(dt, dd);
	}
}

function renderSettings(settings: Settings): void {
	const target = el<HTMLDListElement>('#settings');
	if (!target) return;
	target.innerHTML = '';
	const grades = Object.keys(settings.gradeRoleIds).sort((a, b) => Number(a) - Number(b));
	const rows: [string, string][] = [
		['年度開始月', `${settings.fiscalStartMonth}月`],
		['学年上限', `${settings.maxGrade}年`],
		['学年ロール', grades.length === 0 ? '未設定（/member grade_role set で設定する）' : grades.map((grade) => `${grade}年`).join(' / ')],
	];
	for (const [label, value] of rows) {
		const dt = document.createElement('dt');
		dt.textContent = label;
		const dd = document.createElement('dd');
		dd.textContent = value;
		target.append(dt, dd);
	}
}

async function resolvePending(id: string, verb: 'approve' | 'deny'): Promise<void> {
	const response = await fetch(`/api/pending/${id}/${verb}`, { method: 'POST', credentials: 'include' });
	const body = (await response.json()) as { ok?: boolean; message?: string };
	message(body.message ?? (response.ok ? '処理した。' : `失敗した（${response.status}）`));
	await load();
}

function renderPending(pending: PendingAction[]): void {
	const body = el<HTMLTableSectionElement>('#pending tbody');
	if (!body) return;
	body.innerHTML = '';
	if (pending.length === 0) {
		const tr = document.createElement('tr');
		const td = document.createElement('td');
		td.colSpan = 2;
		td.textContent = '承認待ちは無い。';
		tr.append(td);
		body.append(tr);
		return;
	}
	for (const item of pending) {
		const tr = document.createElement('tr');
		const summary = document.createElement('td');
		summary.textContent = item.summary;
		summary.className = 'summary-text';
		const actions = document.createElement('td');
		actions.className = 'actions';

		for (const verb of ['approve', 'deny'] as const) {
			const button = document.createElement('button');
			button.type = 'button';
			button.textContent = verb === 'approve' ? '承認' : '却下';
			button.className = verb === 'approve' ? 'approve' : 'deny';
			button.addEventListener('click', () => {
				button.disabled = true;
				void resolvePending(item.id, verb).catch(showError);
			});
			actions.append(button);
		}

		tr.append(summary, actions);
		body.append(tr);
	}
}

function gradeLabel(member: MemberView): string {
	if (member.grade === null) return '-';
	return member.gradeSource === 'override' ? `${member.grade}年（上書き）` : `${member.grade}年`;
}

function renderMembers(members: MemberView[]): void {
	const body = el<HTMLTableSectionElement>('#members tbody');
	if (!body) return;
	body.innerHTML = '';
	for (const member of members) {
		const tr = document.createElement('tr');
		const values = [
			member.displayName,
			gradeLabel(member),
			member.enrolledYear === null ? '-' : `${member.enrolledYear}年度`,
			member.status,
		];
		for (const value of values) {
			const td = document.createElement('td');
			td.textContent = value;
			tr.append(td);
		}
		body.append(tr);
	}
}

function renderQueue(queue: QueueStatus): void {
	const target = el<HTMLDListElement>('#queue');
	if (!target) return;
	target.innerHTML = '';
	const rows: [string, string][] = [
		['待ち', String(queue.queued)],
		['完了', String(queue.done)],
		['失敗', String(queue.failed)],
	];
	for (const [label, value] of rows) {
		const dt = document.createElement('dt');
		dt.textContent = label;
		const dd = document.createElement('dd');
		dd.textContent = value;
		if (label === '失敗' && queue.failed > 0) dd.className = 'error';
		target.append(dt, dd);
	}
}

function showError(error: unknown): void {
	const target = el<HTMLDListElement>('#summary');
	if (!target) return;
	target.textContent = '';
	const dd = document.createElement('dd');
	dd.className = 'error';
	dd.textContent = error instanceof Error ? error.message : String(error);
	target.append(dd);
}

async function load(): Promise<void> {
	const me = await fetch('/auth/me', { credentials: 'include' }).then((response) => response.json());
	renderSession(me.authenticated ? (me.user?.name ?? '') : null);

	const [summary, members, settings, pending, queue] = await Promise.all([
		api.summary.$get(),
		api.members.$get(),
		api.settings.$get(),
		api.pending.$get(),
		api['role-queue'].$get(),
	]);
	if (summary.status === 401 || members.status === 401) {
		showAuth();
		return;
	}
	if (!summary.ok) throw new Error(`summary: ${summary.status} ${summary.statusText}`);
	if (!members.ok) throw new Error(`members: ${members.status}`);
	if (!settings.ok) throw new Error(`settings: ${settings.status}`);
	if (!pending.ok) throw new Error(`pending: ${pending.status}`);
	if (!queue.ok) throw new Error(`role-queue: ${queue.status}`);

	const summaryBody = await summary.json();
	const membersBody = await members.json();
	const settingsBody = await settings.json();
	const pendingBody = await pending.json();
	const queueBody = await queue.json();

	showApp();
	renderSummary(summaryBody.counts, summaryBody.pending);
	renderMembers(membersBody.members);
	renderSettings(settingsBody.settings as Settings);
	renderPending(pendingBody.pending as PendingAction[]);
	renderQueue(queueBody.queue as QueueStatus);
}

loginNotice();
void load().catch(showError);
