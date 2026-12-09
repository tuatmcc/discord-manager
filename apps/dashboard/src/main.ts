import { api } from './api';
import { compactTime, formatJst, gradeText, statusText } from './format';
import type { MemberView } from '@worker/agent/types';
import type { RoleJobView } from '@worker/agent/role-queue';

type Settings = { fiscalStartMonth: number; gradeRoleIds: Record<string, string> };
type PendingAction = { id: string; actionId: string; summary: string; requestedBy: string; expiresAt: number };
type QueueStatus = { queued: number; done: number; failed: number };

const REFRESH_INTERVAL_MS = 30_000;
const GRADE_CHOICES: (number | null)[] = [1, 2, 3, 4, 5, 6, 10, null];
const QUEUE_STATE_LABELS: Record<string, string> = { queued: '待ち', done: '完了', failed: '失敗' };

let members: MemberView[] = [];
let inFlight: Promise<void> | null = null;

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

function appendRow(target: HTMLDListElement, label: string, value: string, className?: string): void {
	const dt = document.createElement('dt');
	dt.textContent = label;
	const dd = document.createElement('dd');
	dd.textContent = value;
	if (className) dd.className = className;
	target.append(dt, dd);
}

function appendEmptyRow(body: HTMLTableSectionElement, colSpan: number, text: string): void {
	const tr = document.createElement('tr');
	const td = document.createElement('td');
	td.colSpan = colSpan;
	td.textContent = text;
	tr.append(td);
	body.append(tr);
}

function renderSummary(all: MemberView[], pendingCount: number): void {
	const target = el<HTMLDListElement>('#summary');
	if (!target) return;
	const active = all.filter((member) => member.status === 'active');
	target.innerHTML = '';
	appendRow(target, '在籍', String(active.length));
	appendRow(target, '承認待ち', String(pendingCount));
	appendRow(target, '退部', String(all.filter((member) => member.status === 'left').length));
	for (const grade of GRADE_CHOICES) {
		appendRow(target, gradeText(grade), String(active.filter((member) => member.grade === grade).length));
	}
}

function renderSettings(settings: Settings): void {
	const target = el<HTMLDListElement>('#settings');
	if (!target) return;
	target.innerHTML = '';
	const grades = Object.keys(settings.gradeRoleIds).sort((a, b) => Number(a) - Number(b));
	appendRow(target, '年度開始月', `${settings.fiscalStartMonth}月`);
	appendRow(
		target,
		'学年ロール',
		grades.length === 0 ? '未設定（/member roles set で設定する）' : grades.map((grade) => gradeText(Number(grade))).join(' / '),
	);
}

async function resolvePending(id: string, verb: 'approve' | 'deny'): Promise<void> {
	const response = await fetch(`/api/pending/${id}/${verb}`, { method: 'POST', credentials: 'include' });
	const body = (await response.json()) as { ok?: boolean; message?: string };
	message(body.message ?? (response.ok ? '処理した。' : `失敗した（${response.status}）`));
	await refresh();
}

function renderPending(pending: PendingAction[]): void {
	const body = el<HTMLTableSectionElement>('#pending tbody');
	if (!body) return;
	body.innerHTML = '';
	if (pending.length === 0) {
		appendEmptyRow(body, 3, '承認待ちは無い。');
		return;
	}
	const now = Date.now();
	for (const item of pending) {
		const tr = document.createElement('tr');
		const summary = document.createElement('td');
		summary.textContent = item.summary;
		summary.className = 'summary-text';
		const deadline = document.createElement('td');
		deadline.textContent = `${formatJst(item.expiresAt)}（${compactTime(item.expiresAt - now)}）`;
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

		tr.append(summary, deadline, actions);
		body.append(tr);
	}
}

function memberTimestamp(member: MemberView): string {
	if (member.approvedAt !== null) return `承認 ${formatJst(member.approvedAt)}`;
	if (member.joinedAt !== null) return `参加 ${formatJst(member.joinedAt)}`;
	return '-';
}

function filteredMembers(): MemberView[] {
	const status = el<HTMLSelectElement>('#member-status')?.value ?? '';
	const grade = el<HTMLSelectElement>('#member-grade')?.value ?? '';
	return members.filter((member) => {
		if (status !== '' && member.status !== status) return false;
		if (grade === '') return true;
		if (grade === 'null') return member.grade === null;
		return member.grade === Number(grade);
	});
}

function renderMembers(): void {
	const body = el<HTMLTableSectionElement>('#members tbody');
	if (!body) return;
	const rows = filteredMembers();
	const count = el<HTMLElement>('#member-count');
	if (count) count.textContent = `${rows.length} / ${members.length} 人`;
	body.innerHTML = '';
	if (rows.length === 0) {
		appendEmptyRow(body, 4, members.length === 0 ? '部員がまだ居ない。' : '条件に合う部員が居ない。');
		return;
	}
	for (const member of rows) {
		const tr = document.createElement('tr');
		for (const value of [member.displayName, gradeText(member.grade), statusText(member.status), memberTimestamp(member)]) {
			const td = document.createElement('td');
			td.textContent = value;
			tr.append(td);
		}
		body.append(tr);
	}
}

function renderQueue(queue: QueueStatus, jobs: RoleJobView[]): void {
	const target = el<HTMLDListElement>('#queue');
	if (target) {
		target.innerHTML = '';
		appendRow(target, '待ち', String(queue.queued));
		appendRow(target, '完了', String(queue.done));
		appendRow(target, '失敗', String(queue.failed), queue.failed > 0 ? 'error' : undefined);
	}

	const body = el<HTMLTableSectionElement>('#jobs tbody');
	if (!body) return;
	body.innerHTML = '';
	if (jobs.length === 0) {
		appendEmptyRow(body, 7, 'キューは空。');
		return;
	}
	const now = Date.now();
	for (const job of jobs) {
		const tr = document.createElement('tr');
		const values = [
			job.displayName ?? job.discordId,
			job.op,
			job.roleId,
			QUEUE_STATE_LABELS[job.state] ?? job.state,
			String(job.attempts),
			job.lastError ?? '-',
			`${formatJst(job.updatedAt)}（${compactTime(job.updatedAt - now)}）`,
		];
		values.forEach((value, index) => {
			const td = document.createElement('td');
			td.textContent = value;
			if (index === 3 && job.state === 'failed') td.className = 'error';
			tr.append(td);
		});
		body.append(tr);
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

function appendOption(select: HTMLSelectElement, value: string, label: string): void {
	const option = document.createElement('option');
	option.value = value;
	option.textContent = label;
	select.append(option);
}

function initFilters(): void {
	const status = el<HTMLSelectElement>('#member-status');
	if (status) {
		appendOption(status, '', 'すべて');
		appendOption(status, 'pending', statusText('pending'));
		appendOption(status, 'active', statusText('active'));
		appendOption(status, 'left', statusText('left'));
		status.addEventListener('change', renderMembers);
	}

	const grade = el<HTMLSelectElement>('#member-grade');
	if (grade) {
		appendOption(grade, '', 'すべて');
		for (const value of GRADE_CHOICES) appendOption(grade, value === null ? 'null' : String(value), gradeText(value));
		grade.addEventListener('change', renderMembers);
	}
}

async function load(): Promise<void> {
	const me = await fetch('/auth/me', { credentials: 'include' }).then((response) => response.json());
	// 入部フォーム用のセッション（管理者でない人）では dashboard を出さない。
	if (!me.authenticated || !me.user?.isAdmin) {
		renderSession(me.authenticated ? (me.user?.name ?? '') : null);
		showAuth();
		return;
	}
	renderSession(me.user?.name ?? '');

	const [membersResponse, settingsResponse, pendingResponse, queueResponse] = await Promise.all([
		api.members.$get(),
		api.settings.$get(),
		api.pending.$get(),
		api['role-queue'].$get(),
	]);
	if (membersResponse.status === 401) {
		showAuth();
		return;
	}
	if (!membersResponse.ok) throw new Error(`members: ${membersResponse.status}`);
	if (!settingsResponse.ok) throw new Error(`settings: ${settingsResponse.status}`);
	if (!pendingResponse.ok) throw new Error(`pending: ${pendingResponse.status}`);
	if (!queueResponse.ok) throw new Error(`role-queue: ${queueResponse.status}`);

	const membersBody = await membersResponse.json();
	const settingsBody = await settingsResponse.json();
	const pendingBody = await pendingResponse.json();
	const queueBody = await queueResponse.json();

	members = membersBody.members;
	showApp();
	renderSummary(members, pendingBody.pending.length);
	renderMembers();
	renderSettings(settingsBody.settings as Settings);
	renderPending(pendingBody.pending as PendingAction[]);
	renderQueue(queueBody.queue as QueueStatus, queueBody.jobs as RoleJobView[]);
}

/** 自動更新と手動更新で同時に走らせない。 */
function refresh(): Promise<void> {
	if (inFlight) return inFlight;
	const button = el<HTMLButtonElement>('#refresh');
	if (button) button.disabled = true;
	inFlight = load().finally(() => {
		inFlight = null;
		if (button) button.disabled = false;
	});
	return inFlight;
}

initFilters();
el<HTMLButtonElement>('#refresh')?.addEventListener('click', () => {
	void refresh().catch(showError);
});
loginNotice();
void refresh().catch(showError);
window.setInterval(() => {
	void refresh().catch(showError);
}, REFRESH_INTERVAL_MS);
