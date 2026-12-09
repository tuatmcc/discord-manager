/**
 * 入部フォーム（/apply）。
 *
 * Discord でログインしたセッションで本人を特定し、そのまま回答してもらう。
 * 送信は POST /api/apply。承認待ちの重複・二重送信・期限はサーバ側でも止める。
 */

type Option = { label: string; value: string };

type ApplyState = {
	authenticated: boolean;
	user: { id: string; name: string } | null;
	inGuild: boolean | null;
	needsReauth: boolean;
	member: { displayName: string; grade: number | null; status: string } | null;
	status: 'none' | 'pending' | 'approved' | 'denied' | 'expired';
	pending: { id: string; summary: string; expiresAt: number; requestedAt: number } | null;
	csrf: string | null;
	options: { grades: Option[]; departments: Option[]; genders: Option[]; insurances: Option[] };
};

function el<T extends HTMLElement>(selector: string): T | null {
	return document.querySelector<T>(selector);
}

function show(id: 'login' | 'join' | 'reauth' | 'status' | 'form', hidden = false): void {
	const target = el<HTMLElement>(`#${id}`);
	if (!target) return;
	if (hidden) target.setAttribute('hidden', '');
	else target.removeAttribute('hidden');
}

function notice(text: string): void {
	const target = el<HTMLParagraphElement>('#notice');
	if (target) target.textContent = text;
}

function formatJst(ms: number): string {
	const date = new Date(ms + 9 * 60 * 60 * 1000);
	const pad = (value: number) => String(value).padStart(2, '0');
	return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

function gradeText(grade: number | null): string {
	if (grade === null) return '学年不明';
	const labels: Record<number, string> = {
		1: '学部1年',
		2: '学部2年',
		3: '学部3年',
		4: '学部4年',
		5: '修士1年',
		6: '修士2年',
		10: 'OB・OG',
	};
	return labels[grade] ?? `${grade}年`;
}

function fillSelect(name: string, options: Option[]): void {
	const select = el<HTMLSelectElement>(`select[name="${name}"]`);
	if (!select) return;
	select.innerHTML = '';
	const placeholder = document.createElement('option');
	placeholder.value = '';
	placeholder.textContent = '選ぶ';
	placeholder.disabled = true;
	placeholder.selected = true;
	select.append(placeholder);
	for (const option of options) {
		const item = document.createElement('option');
		item.value = option.value;
		item.textContent = option.label;
		select.append(item);
	}
}

function renderStatus(state: ApplyState): void {
	const title = el<HTMLElement>('#status-title');
	const body = el<HTMLDListElement>('#status-body');
	if (!title || !body) return;
	body.innerHTML = '';

	const rows: [string, string][] = [];
	switch (state.status) {
		case 'pending':
			title.textContent = '承認待ち';
			rows.push(['状態', '管理者の承認を待っている']);
			if (state.pending) {
				rows.push(['申請', state.pending.id]);
				rows.push(['期限', formatJst(state.pending.expiresAt)]);
			}
			rows.push(['次にできること', '承認されると学年ロールが付く。取り下げたいときは管理者に伝えてくれ。']);
			break;
		case 'approved':
			title.textContent = '登録済み';
			if (state.member) {
				rows.push(['表示名', state.member.displayName]);
				rows.push(['学年', gradeText(state.member.grade)]);
			}
			rows.push(['次にできること', '内容を変えたいときは、もう一度このフォームから送ると更新申請になる。']);
			break;
		case 'denied':
			title.textContent = '却下された';
			rows.push(['次にできること', '管理者に理由を聞いて、もう一度このフォームから送ってくれ。']);
			break;
		case 'expired':
			title.textContent = '期限切れ';
			rows.push(['次にできること', '承認されないまま期限が切れた。もう一度このフォームから送ってくれ。']);
			break;
		default:
			return;
	}

	for (const [label, value] of rows) {
		const dt = document.createElement('dt');
		dt.textContent = label;
		const dd = document.createElement('dd');
		dd.textContent = value;
		body.append(dt, dd);
	}
	show('status');
}

async function submit(state: ApplyState, event: SubmitEvent): Promise<void> {
	event.preventDefault();
	const form = event.currentTarget as HTMLFormElement;
	const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
	const data = new FormData(form);
	/** 入力欄の値は文字列（未入力なら空文字）。 */
	const field = (name: string): string => {
		const value = data.get(name);
		return typeof value === 'string' ? value : '';
	};
	const payload = {
		full_name: field('full_name'),
		furigana: field('furigana'),
		gender: field('gender'),
		department: field('department'),
		grade: field('grade'),
		student_id: field('student_id'),
		email: field('email'),
		emergency_phone: field('emergency_phone'),
		insurance: field('insurance'),
		note: field('note'),
		consent: data.get('consent') === 'on',
	};

	if (button) button.disabled = true;
	notice('送信中…');
	try {
		const response = await fetch('/api/apply', {
			method: 'POST',
			credentials: 'include',
			headers: { 'content-type': 'application/json', 'x-csrf-token': state.csrf ?? '' },
			body: JSON.stringify(payload),
		});
		const body = (await response.json()) as { error?: string; issues?: { path: string; message: string }[] };
		if (response.status === 401) {
			notice('ログインが切れている。もう一度ログインしてくれ。');
			show('form', true);
			show('login');
			return;
		}
		if (response.status === 403 && body.error === 'reauth required') {
			notice('参加の確認ができなかった。Discord と連携し直してくれ。');
			show('form', true);
			show('reauth');
			return;
		}
		if (!response.ok) {
			const issues = body.issues?.map((issue) => `${issue.path}: ${issue.message}`).join(' / ');
			notice(body.error === 'already pending' ? 'すでに承認待ちの申請がある。' : (issues ?? `送信できなかった（${response.status}）`));
			return;
		}
		notice('送信した。承認されると登録される。');
		show('form', true);
		await load();
	} finally {
		if (button) button.disabled = false;
	}
}

async function load(): Promise<void> {
	const response = await fetch('/api/apply', { credentials: 'include' });
	if (!response.ok) throw new Error(`apply: ${response.status}`);
	const state = (await response.json()) as ApplyState;

	const session = el<HTMLDivElement>('#session');
	if (session) session.textContent = state.user ? state.user.name : '';

	if (!state.authenticated) {
		show('login');
		return;
	}
	// 参加を判定できていない（古いセッション・guilds スコープ不足）なら連携し直してもらう。
	if (state.inGuild === null || state.needsReauth) {
		show('reauth');
		return;
	}
	if (state.inGuild === false) {
		show('join');
		return;
	}

	renderStatus(state);
	if (state.status === 'pending') {
		show('form', true);
		return;
	}

	const form = el<HTMLFormElement>('#form');
	if (!form) return;
	fillSelect('gender', state.options.genders);
	fillSelect('department', state.options.departments);
	fillSelect('grade', state.options.grades);
	fillSelect('insurance', state.options.insurances);
	if (state.member) {
		const name = form.querySelector<HTMLInputElement>('input[name="full_name"]');
		if (name && state.member.displayName) name.placeholder = state.member.displayName;
	}
	show('form');
	form.addEventListener('submit', (event) => {
		void submit(state, event).catch((error: unknown) => notice(error instanceof Error ? error.message : String(error)));
	});
}

const params = new URLSearchParams(location.search);
if (params.get('join') === 'required') notice('MCC の Discord サーバーに参加してから、もう一度開いてくれ。');
if (params.get('join') === 'unknown') notice('参加しているサーバーを確認できなかった。連携し直してくれ。');
if (params.get('login')) notice('ログインできなかった。もう一度試してくれ。');

void load().catch((error: unknown) => notice(error instanceof Error ? error.message : String(error)));
