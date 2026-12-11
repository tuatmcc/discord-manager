import { guildApi, guildsApi } from './api';
import { compactTime, formatJst, gradeText, profileLabel, statusText } from './format';
import type { GuildSettings, MemberDetail, MemberView, PendingAction } from '@worker/agent/types';
import type { RoleJobView } from '@worker/agent/role-queue';
import type { AssignableRole } from '@worker/discord/roles';

type QueueStatus = { queued: number; done: number; failed: number; resyncing: number; resyncFailed: number };
type GuildSummary = { id: string; name: string; icon: string | null };

const GUILD_STORAGE_KEY = 'dm_guild_id';

const REFRESH_INTERVAL_MS = 30_000;
const BASE_GRADE_CHOICES: (number | null)[] = [1, 2, 3, 4, 5, 6, 10, null];
/** 画面からロールを割り当てられる学年（台帳が使う 1〜6 と OB・OG の 10）。 */
const MAPPABLE_GRADES = [1, 2, 3, 4, 5, 6, 10];
const QUEUE_STATE_LABELS: Record<string, string> = { queued: '待ち', done: '完了', failed: '失敗' };
const ROLE_OP_LABELS: Record<string, string> = { add: '付与', remove: '剥奪' };

let members: MemberView[] = [];
/** 最後に読んだ設定。ロール一覧が後から来ても描き直せるように持っておく。 */
let settings: GuildSettings | null = null;
/** ギルドのロール候補。取れなければ null（30秒ごとには取り直さない）。 */
let roles: AssignableRole[] | null = null;
/** 学年ごとの行。ロールが来たときに1回だけ組み立て、以後は値を合わせるだけにする。 */
const gradeRows = new Map<number, { select: HTMLSelectElement; current: HTMLElement }>();
let pendingTotal = 0;
/** 詳細パネルで開いている部員。自動更新でもこの人の詳細だけは取り直す。 */
let selectedMemberId: string | null = null;
let selectedMemberStatus: MemberView['status'] | null = null;
let detailBusy = false;
let inFlight: Promise<void> | null = null;
let noticeIsError = false;
/** いま見ているギルド。guildApi の URL に入る。 */
let currentGuildId: string | null = null;
let guildSelectReady = false;
let guildOptionsSignature = '';

function client() {
	if (currentGuildId === null) throw new Error('ギルドが選ばれていない');
	return guildApi(currentGuildId);
}

function el<T extends HTMLElement>(selector: string): T | null {
	return document.querySelector<T>(selector);
}

function setNotice(text: string, isError = false): void {
	const notice = el<HTMLParagraphElement>('#notice');
	if (!notice) return;
	notice.textContent = text;
	notice.className = isError ? 'note error' : 'note';
	noticeIsError = isError;
}

function message(text: string): void {
	setNotice(text);
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** URL の `?login=` は /auth/callback からの戻り。理由を日本語で出す。 */
function loginNotice(): void {
	const params = new URLSearchParams(location.search);
	const reason = params.get('login');
	if (!reason) return;
	const messages: Record<string, string> = {
		unconfigured: 'Discord ログインの設定（CLIENT_SECRET / SESSION_SECRET）がまだ入っていない。',
		state: 'ログインの state が一致しなかった。もう一度試してくれ。',
		forbidden: '管理できるギルド（サーバー管理または管理者）が無いため入れない。',
		scope: 'ログイン時にサーバー一覧の権限（guilds スコープ）が許可されなかった。管理できるギルドを確かめられない。',
		error: 'ログインに失敗した。',
	};
	// どこで落ちたかは /auth/callback が reason= で返す。
	const details: Record<string, string> = {
		client: 'Client Secret が Discord 側の値と一致していない。Developer Portal で Reset してから入れ直す必要がある。',
		code: '認可コードが無効か期限切れ。もう一度ログインし直してくれ。',
		exchange: 'Discord とのトークン交換に失敗した。時間を置いてもう一度試してくれ。',
		user: 'Discord からユーザー情報を取れなかった。',
	};
	if (reason === 'scope') {
		const notice = el<HTMLParagraphElement>('#notice');
		if (!notice) return;
		notice.textContent = '';
		notice.className = 'note';
		const link = document.createElement('a');
		link.href = '/auth/login?reauth=1';
		link.textContent = '権限を付け直してログイン';
		notice.append(`${messages.scope} `, link);
		return;
	}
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

function gradeChoices(all: MemberView[]): (number | null)[] {
	const seen = new Set(BASE_GRADE_CHOICES);
	const extra: number[] = [];
	for (const member of all) {
		if (member.grade !== null && !seen.has(member.grade)) {
			seen.add(member.grade);
			extra.push(member.grade);
		}
	}
	extra.sort((a, b) => a - b);
	return [...BASE_GRADE_CHOICES, ...extra];
}

function renderSummary(all: MemberView[], pendingCount: number): void {
	const target = el<HTMLDListElement>('#summary');
	if (!target) return;
	const active = all.filter((member) => member.status === 'active');
	target.innerHTML = '';
	appendRow(target, '在籍', String(active.length));
	appendRow(target, '承認待ち（申請）', String(pendingCount));
	appendRow(target, '退部', String(all.filter((member) => member.status === 'left').length));
	for (const grade of gradeChoices(all)) {
		appendRow(target, gradeText(grade), String(active.filter((member) => member.grade === grade).length));
	}
}

function roleName(roleId: string): string {
	return roles?.find((role) => role.id === roleId)?.name ?? roleId;
}

/** 学年とロールの対応表を1回だけ組み立てる（毎回作り直すと自動更新で選択が飛ぶ）。 */
function buildGradeRows(): void {
	const body = el<HTMLTableSectionElement>('#grade-roles tbody');
	if (!body || roles === null) return;
	body.innerHTML = '';
	gradeRows.clear();

	for (const grade of MAPPABLE_GRADES) {
		const tr = document.createElement('tr');
		const name = document.createElement('td');
		name.textContent = gradeText(grade);

		const roleCell = document.createElement('td');
		const select = document.createElement('select');
		select.setAttribute('aria-label', `${gradeText(grade)}のロール`);
		appendOption(select, '', '（未設定）');
		for (const role of roles) appendOption(select, role.id, role.name);
		roleCell.append(select);

		const current = document.createElement('td');
		const actions = document.createElement('td');
		actions.className = 'actions';
		const save = document.createElement('button');
		save.type = 'button';
		save.textContent = '保存';
		save.addEventListener('click', () => {
			save.disabled = true;
			select.disabled = true;
			void saveGradeRole(grade, select.value)
				.catch(showError)
				.finally(() => {
					save.disabled = false;
					select.disabled = false;
				});
		});
		actions.append(save);

		tr.append(name, roleCell, current, actions);
		body.append(tr);
		gradeRows.set(grade, { select, current });
	}
}

/** 台帳の設定に合わせて行を更新する。ただし操作中の select は上書きしない。 */
function syncGradeRows(): void {
	if (settings === null) return;
	for (const [grade, row] of gradeRows) {
		const roleId = settings.gradeRoleIds[grade] ?? '';
		if (row.select !== document.activeElement) row.select.value = roleId;
		row.current.textContent = roleId === '' ? '未設定' : roleName(roleId);
	}
}

function renderSettings(): void {
	const target = el<HTMLDListElement>('#settings');
	if (!target || settings === null) return;
	target.innerHTML = '';
	appendRow(target, '年度開始月', `${settings.fiscalStartMonth}月`);
	if (roles !== null && gradeRows.size === 0) buildGradeRows();
	syncGradeRows();
}

/** 選んだロールを保存する。空なら対応を消す。 */
async function saveGradeRole(grade: number, roleId: string): Promise<void> {
	const path = client().settings['grade-roles'][':grade'];
	const response =
		roleId === ''
			? await path.$delete({ param: { grade: String(grade) } })
			: await path.$put({ param: { grade: String(grade) }, json: { roleId } });

	if (response.status === 403) {
		// ログイン後に管理権限を失った。画面ごとログインに戻す。
		showAuth();
		return;
	}
	const body = await response.json();
	if (!response.ok || !('settings' in body)) {
		setNotice('error' in body ? body.error : `保存に失敗した（${response.status}）`, true);
		return;
	}
	settings = body.settings;
	syncGradeRows();
	message(roleId === '' ? `${gradeText(grade)}のロール対応を消した。` : `${gradeText(grade)}に「${roleName(roleId)}」を割り当てた。`);
}

/** 全員の再同期をキューに積む。突き合わせは worker の alarm が1人ずつ行う。 */
async function resyncRoles(): Promise<void> {
	const button = el<HTMLButtonElement>('#resync');
	if (button) button.disabled = true;
	try {
		const response = await client()['sync-roles'].$post();
		if (response.status === 403) {
			showAuth();
			return;
		}
		const body = await response.json();
		if (!response.ok || !('enqueued' in body)) {
			setNotice(`再同期を積めなかった（${response.status}）`, true);
			return;
		}
		message(
			body.enqueued === 0
				? '全員すでに再同期待ちに入っている。順に処理する。'
				: `${body.enqueued} 人を再同期キューに積んだ。順に処理する。`,
		);
		await refresh({ wait: true });
	} finally {
		if (button) button.disabled = false;
	}
}

async function resolvePending(id: string, verb: 'approve' | 'deny'): Promise<void> {
	const response = await fetch(`/api/g/${encodeURIComponent(currentGuildId ?? '')}/pending/${id}/${verb}`, {
		method: 'POST',
		credentials: 'include',
	});
	const body = (await response.json()) as { ok?: boolean; message?: string };
	await refresh({ wait: true });
	if (body.message) message(body.message);
	else if (!response.ok) setNotice(`失敗した（${response.status}）`, true);
	else message('処理した。');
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
		appendEmptyRow(body, 5, members.length === 0 ? '部員がまだ居ない。' : '条件に合う部員が居ない。');
		return;
	}
	for (const member of rows) {
		const tr = document.createElement('tr');
		for (const value of [member.displayName, gradeText(member.grade), statusText(member.status), memberTimestamp(member)]) {
			const td = document.createElement('td');
			td.textContent = value;
			tr.append(td);
		}
		const actions = document.createElement('td');
		actions.className = 'actions';
		const detail = document.createElement('button');
		detail.type = 'button';
		detail.textContent = '詳細';
		detail.addEventListener('click', () => {
			void openMemberDetail(member.discordId).catch(showError);
		});
		actions.append(detail);
		tr.append(actions);
		body.append(tr);
	}
}

type DetailOutcome = { kind: 'ok'; detail: MemberDetail } | { kind: 'auth' } | { kind: 'missing' } | { kind: 'error'; message: string };

function setDetailError(text: string): void {
	const target = el<HTMLParagraphElement>('#detail-error');
	if (!target) return;
	target.textContent = text;
	if (text === '') target.hidden = true;
	else target.hidden = false;
}

function closeMemberDetail(): void {
	selectedMemberId = null;
	selectedMemberStatus = null;
	el<HTMLElement>('#member-detail')?.setAttribute('hidden', '');
	setDetailError('');
}

function updateDetailLeaveButton(): void {
	const button = el<HTMLButtonElement>('#detail-leave');
	if (button) button.disabled = detailBusy || selectedMemberStatus === 'left';
}

/** 詳細パネルの書き込み中はボタンと学年を止める（連打で二重送信しない）。 */
function setDetailBusy(busy: boolean): void {
	detailBusy = busy;
	for (const selector of ['#detail-save', '#detail-sync']) {
		const button = el<HTMLButtonElement>(selector);
		if (button) button.disabled = busy;
	}
	updateDetailLeaveButton();
	const select = el<HTMLSelectElement>('#detail-grade');
	if (select) select.disabled = busy;
}

async function fetchMemberDetail(discordId: string): Promise<DetailOutcome> {
	try {
		const response = await client().members[':discordId'].$get({ param: { discordId } });
		if (response.status === 401 || response.status === 403) return { kind: 'auth' };
		if (response.status === 404) return { kind: 'missing' };
		const body = await response.json();
		if (!response.ok || !('member' in body)) {
			return { kind: 'error', message: `詳細を取れなかった（${response.status}）` };
		}
		return { kind: 'ok', detail: body };
	} catch (error) {
		return { kind: 'error', message: `詳細: ${errorText(error)}` };
	}
}

function applyMemberDetail(discordId: string, outcome: DetailOutcome): void {
	if (selectedMemberId !== discordId) return;
	if (outcome.kind === 'auth') {
		showAuth();
		return;
	}
	if (outcome.kind === 'missing') {
		closeMemberDetail();
		message('部員が見つからなかった。');
		return;
	}
	if (outcome.kind === 'error') {
		setDetailError(outcome.message);
		return;
	}
	setDetailError('');
	renderMemberDetail(outcome.detail);
}

async function openMemberDetail(discordId: string): Promise<void> {
	selectedMemberId = discordId;
	el<HTMLElement>('#member-detail')?.removeAttribute('hidden');
	setDetailError('');
	applyMemberDetail(discordId, await fetchMemberDetail(discordId));
}

function detailGradeSelect(): HTMLSelectElement | null {
	const select = el<HTMLSelectElement>('#detail-grade');
	if (!select) return null;
	if (select.options.length === 0) {
		for (const grade of BASE_GRADE_CHOICES) appendOption(select, grade === null ? '' : String(grade), gradeText(grade));
	}
	return select;
}

function renderMemberDetail(detail: MemberDetail): void {
	selectedMemberStatus = detail.member.status;
	updateDetailLeaveButton();
	const fields = el<HTMLDListElement>('#detail-fields');
	if (fields) {
		fields.innerHTML = '';
		appendRow(fields, '表示名', detail.member.displayName);
		appendRow(fields, '状態', statusText(detail.member.status));
		appendRow(fields, '承認', detail.member.approvedAt === null ? '-' : formatJst(detail.member.approvedAt));
		appendRow(fields, '参加', detail.member.joinedAt === null ? '-' : formatJst(detail.member.joinedAt));
	}

	const select = detailGradeSelect();
	// 操作中の select と保存中の値は上書きしない（30秒ごとの自動更新で飛ばさない）。
	if (select && !select.disabled && select !== document.activeElement) {
		select.value = detail.member.grade === null ? '' : String(detail.member.grade);
	}

	const profile = el<HTMLDListElement>('#detail-profile');
	if (profile) {
		profile.innerHTML = '';
		const entries = Object.entries(detail.profile);
		if (entries.length === 0) appendRow(profile, '個人情報', '未登録');
		for (const [key, value] of entries) appendRow(profile, profileLabel(key), value ?? '未入力');
	}

	const history = el<HTMLTableSectionElement>('#detail-history tbody');
	if (history) {
		history.innerHTML = '';
		if (detail.history.length === 0) appendEmptyRow(history, 3, '年度の履歴はまだ無い。');
		for (const record of detail.history) {
			const tr = document.createElement('tr');
			for (const value of [String(record.fiscalYear), gradeText(record.grade), record.note ?? '-']) {
				const td = document.createElement('td');
				td.textContent = value;
				tr.append(td);
			}
			history.append(tr);
		}
	}
}

async function saveMemberGrade(): Promise<void> {
	const discordId = selectedMemberId;
	const select = el<HTMLSelectElement>('#detail-grade');
	if (discordId === null || !select) return;
	const grade = select.value === '' ? null : Number(select.value);
	setDetailBusy(true);
	try {
		const response = await client().members[':discordId'].grade.$put({ param: { discordId }, json: { grade } });
		if (response.status === 401 || response.status === 403) {
			showAuth();
			return;
		}
		const body = await response.json();
		if (!response.ok) {
			setNotice('error' in body ? body.error : `学年を保存できなかった（${response.status}）`, true);
			return;
		}
		const name = members.find((member) => member.discordId === discordId)?.displayName ?? discordId;
		message('member' in body && body.member === null ? body.message : `${name} を ${gradeText(grade)} にした。`);
		await refresh({ wait: true });
	} finally {
		setDetailBusy(false);
	}
}

async function leaveMember(): Promise<void> {
	const discordId = selectedMemberId;
	if (discordId === null) return;
	const name = members.find((member) => member.discordId === discordId)?.displayName ?? discordId;
	if (!confirm(`${name} を退部にする。台帳とロールに反映する。いいか？`)) return;
	setDetailBusy(true);
	try {
		const response = await client().members[':discordId'].leave.$post({ param: { discordId } });
		if (response.status === 401 || response.status === 403) {
			showAuth();
			return;
		}
		const body = await response.json();
		if (!response.ok) {
			setNotice('error' in body ? body.error : `退部にできなかった（${response.status}）`, true);
			return;
		}
		message('member' in body && body.member === null ? body.message : `${name} を退部にした。`);
		await refresh({ wait: true });
	} finally {
		setDetailBusy(false);
	}
}

async function syncMemberRoles(): Promise<void> {
	const discordId = selectedMemberId;
	if (discordId === null) return;
	setDetailBusy(true);
	try {
		const response = await client().members[':discordId']['sync-roles'].$post({ param: { discordId } });
		if (response.status === 401 || response.status === 403) {
			showAuth();
			return;
		}
		if (!response.ok) {
			setNotice(`同期を積めなかった（${response.status}）`, true);
			return;
		}
		const body = await response.json();
		message(body.queued === 0 ? 'ロールの差分は無い。' : `${body.queued} 件のロール変更をキューに積んだ。`);
		await refresh({ wait: true });
	} finally {
		setDetailBusy(false);
	}
}

function renderQueue(queue: QueueStatus, jobs: RoleJobView[]): void {
	const target = el<HTMLDListElement>('#queue');
	if (target) {
		target.innerHTML = '';
		appendRow(target, '待ち', String(queue.queued));
		appendRow(target, '完了', String(queue.done));
		appendRow(target, '失敗', String(queue.failed), queue.failed > 0 ? 'error' : undefined);
		appendRow(target, '再同期待ち', String(queue.resyncing));
		appendRow(target, '再同期の失敗', String(queue.resyncFailed), queue.resyncFailed > 0 ? 'error' : undefined);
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
			ROLE_OP_LABELS[job.op] ?? job.op,
			roleName(job.roleId),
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
	setNotice(errorText(error), true);
}

/** 保存された選択を優先し、無ければ（並び順の）先頭にする。 */
function selectGuildFrom(guilds: GuildSummary[]): string | null {
	const stored = localStorage.getItem(GUILD_STORAGE_KEY);
	const saved = stored === null ? undefined : guilds.find((guild) => guild.id === stored);
	return saved?.id ?? guilds[0]?.id ?? null;
}

function renderGuildSelect(guilds: GuildSummary[]): void {
	const select = el<HTMLSelectElement>('#guild');
	if (!select) return;
	const signature = guilds.map((guild) => `${guild.id}:${guild.name}`).join('\n');
	if (signature !== guildOptionsSignature) {
		guildOptionsSignature = signature;
		select.innerHTML = '';
		for (const guild of guilds) appendOption(select, guild.id, guild.name);
	}
	select.value = currentGuildId ?? '';
	if (guildSelectReady) return;
	guildSelectReady = true;
	select.addEventListener('change', () => {
		if (select.value === '') return;
		localStorage.setItem(GUILD_STORAGE_KEY, select.value);
		location.reload();
	});
}

function appendOption(select: HTMLSelectElement, value: string, label: string): void {
	const option = document.createElement('option');
	option.value = value;
	option.textContent = label;
	select.append(option);
}

function setGradeOptions(): void {
	const grade = el<HTMLSelectElement>('#member-grade');
	if (!grade) return;
	const selected = grade.value;
	grade.innerHTML = '';
	appendOption(grade, '', 'すべて');
	for (const value of gradeChoices(members)) {
		appendOption(grade, value === null ? 'null' : String(value), gradeText(value));
	}
	grade.value = selected;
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

	el<HTMLSelectElement>('#member-grade')?.addEventListener('change', renderMembers);
	setGradeOptions();
}

type JsonResult = { ok: boolean; status: number };

function sectionError(label: string, result: PromiseSettledResult<JsonResult>): string {
	if (result.status === 'rejected') return `${label}: ${errorText(result.reason)}`;
	return `${label}: ${result.value.status}`;
}

function isUnauthorized(result: PromiseSettledResult<JsonResult>): boolean {
	return result.status === 'fulfilled' && result.value.status === 401;
}

async function load(): Promise<void> {
	const me = await fetch('/auth/me', { credentials: 'include' }).then((response) => response.json());
	if (!me.authenticated) {
		renderSession(null);
		showAuth();
		return;
	}
	renderSession(me.user?.name ?? '');

	const managedGuildIds = (me.user?.managedGuildIds ?? []) as string[];
	// 入部フォーム用のセッション（管理できるギルドが無い人）では dashboard を出さない。
	if (managedGuildIds.length === 0) {
		showAuth();
		return;
	}

	const guildsResponse = await guildsApi.guilds.$get();
	if (guildsResponse.status === 401) {
		showAuth();
		return;
	}
	const guildsBody = await guildsResponse.json();
	if (!('guilds' in guildsBody) || guildsBody.guilds.length === 0) {
		showAuth();
		message('管理できるギルドが見つからない。bot が参加しているか確かめてくれ。');
		return;
	}

	const selected = selectGuildFrom(guildsBody.guilds);
	if (selected === null) {
		showAuth();
		return;
	}
	currentGuildId = selected;
	localStorage.setItem(GUILD_STORAGE_KEY, selected);
	renderGuildSelect(guildsBody.guilds);

	const errors: string[] = [];
	let membersLoaded = false;

	// ロール候補は Discord から引くので、開いたときに1回だけ取る（30秒ごとには取り直さない）。
	if (roles === null) {
		try {
			const response = await client().roles.$get();
			if (response.ok) {
				const body = await response.json();
				if ('roles' in body) roles = body.roles;
			} else if (response.status === 403) {
				showAuth();
				return;
			} else {
				errors.push(`ロール一覧: ${response.status}`);
			}
		} catch (error) {
			errors.push(`ロール一覧: ${errorText(error)}`);
		}
	}

	const detailId = selectedMemberId;
	const detailTask = detailId === null ? null : fetchMemberDetail(detailId);

	const [membersResult, settingsResult, pendingResult, queueResult] = await Promise.allSettled([
		client().members.$get(),
		client().settings.$get(),
		client().pending.$get(),
		client()['role-queue'].$get(),
	]);

	if ([membersResult, settingsResult, pendingResult, queueResult].some(isUnauthorized)) {
		showAuth();
		return;
	}

	showApp();

	if (pendingResult.status === 'fulfilled' && pendingResult.value.ok) {
		try {
			const body = await pendingResult.value.json();
			if ('pending' in body) {
				pendingTotal = body.pending.length;
				renderPending(body.pending);
			}
		} catch (error) {
			errors.push(`承認待ち: ${errorText(error)}`);
		}
	} else {
		errors.push(sectionError('承認待ち', pendingResult));
	}

	if (membersResult.status === 'fulfilled' && membersResult.value.ok) {
		try {
			const body = await membersResult.value.json();
			if ('members' in body) {
				members = body.members;
				membersLoaded = true;
				setGradeOptions();
				renderMembers();
				renderSummary(members, pendingTotal);
			}
		} catch (error) {
			errors.push(`部員一覧: ${errorText(error)}`);
		}
	} else {
		errors.push(sectionError('部員一覧', membersResult));
	}

	if (settingsResult.status === 'fulfilled' && settingsResult.value.ok) {
		try {
			const body = await settingsResult.value.json();
			if ('settings' in body) {
				settings = body.settings;
				renderSettings();
			}
		} catch (error) {
			errors.push(`設定: ${errorText(error)}`);
		}
	} else {
		errors.push(sectionError('設定', settingsResult));
	}

	if (queueResult.status === 'fulfilled' && queueResult.value.ok) {
		try {
			const body = await queueResult.value.json();
			if ('jobs' in body) renderQueue(body.queue, body.jobs);
		} catch (error) {
			errors.push(`ロール同期キュー: ${errorText(error)}`);
		}
	} else {
		errors.push(sectionError('ロール同期キュー', queueResult));
	}

	if (detailId !== null && detailTask !== null) {
		if (membersLoaded && !members.some((member) => member.discordId === detailId)) closeMemberDetail();
		// 詳細の失敗はこのセクションの中だけに出す（ほかのセクションを巻き込まない）。
		applyMemberDetail(detailId, await detailTask);
	}

	if (errors.length > 0) showError(errors.join(' / '));
	else if (noticeIsError) message('');
}

/** 自動更新と手動更新で同時に走らせない。`wait` は進行中を待ってから新しいロードを始める。 */
function refresh(options: { wait?: boolean } = {}): Promise<void> {
	const previous = inFlight;
	if (previous && !options.wait) return previous;

	const button = el<HTMLButtonElement>('#refresh');
	if (button) button.disabled = true;
	const next: Promise<void> = (previous ? previous.catch(() => {}) : Promise.resolve())
		.then(() => load())
		.finally(() => {
			if (inFlight !== next) return;
			inFlight = null;
			if (button) button.disabled = false;
		});
	inFlight = next;
	return next;
}

initFilters();
el<HTMLButtonElement>('#refresh')?.addEventListener('click', () => {
	void refresh().catch(showError);
});
el<HTMLButtonElement>('#resync')?.addEventListener('click', () => {
	void resyncRoles().catch(showError);
});
el<HTMLButtonElement>('#detail-save')?.addEventListener('click', () => {
	void saveMemberGrade().catch(showError);
});
el<HTMLButtonElement>('#detail-leave')?.addEventListener('click', () => {
	void leaveMember().catch(showError);
});
el<HTMLButtonElement>('#detail-sync')?.addEventListener('click', () => {
	void syncMemberRoles().catch(showError);
});
el<HTMLButtonElement>('#detail-close')?.addEventListener('click', closeMemberDetail);
loginNotice();
void refresh().catch(showError);
window.setInterval(() => {
	void refresh().catch(showError);
}, REFRESH_INTERVAL_MS);
