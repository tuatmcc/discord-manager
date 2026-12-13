import { applyApi } from './api';
import type { ApplyState } from './api';
import { formatJst, gradeText } from './format';

type Option = ApplyState['options'][keyof ApplyState['options']][number];
type FormControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Discord 連携の往復（OAuth）で入力内容を失わないための退避先。タブを閉じると消える。 */
const FORM_STORAGE_KEY = 'apply-form:v1';

let currentState: ApplyState | null = null;
let formRestored = false;

function el<T extends HTMLElement>(selector: string): T | null {
	return document.querySelector<T>(selector);
}

function show(id: 'status' | 'form', hidden = false): void {
	const target = el<HTMLElement>(`#${id}`);
	if (!target) return;
	if (hidden) target.setAttribute('hidden', '');
	else target.removeAttribute('hidden');
}

function notice(text: string): void {
	const target = el<HTMLParagraphElement>('#notice');
	if (target) target.textContent = text;
}

function fillSelect(name: string, options: Option[]): void {
	const select = el<HTMLSelectElement>(`select[name="${name}"]`);
	if (!select) return;
	select.innerHTML = '';
	const placeholder = document.createElement('option');
	placeholder.value = '';
	placeholder.textContent = '選択してください';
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

function formControls(): FormControl[] {
	const form = el<HTMLFormElement>('#form');
	if (!form) return [];
	return [...form.elements].filter(
		(element): element is FormControl =>
			element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement,
	);
}

function saveForm(): void {
	const values: Record<string, string | boolean> = {};
	for (const control of formControls()) {
		if (control.name === '') continue;
		values[control.name] = control instanceof HTMLInputElement && control.type === 'checkbox' ? control.checked : control.value;
	}
	try {
		sessionStorage.setItem(FORM_STORAGE_KEY, JSON.stringify(values));
	} catch {
		// ストレージが使えなくても入力自体は続けられる。
	}
}

function restoreForm(): void {
	if (formRestored) return;
	formRestored = true;

	let values: Record<string, unknown>;
	try {
		const stored = sessionStorage.getItem(FORM_STORAGE_KEY);
		if (stored === null) return;
		values = JSON.parse(stored) as Record<string, unknown>;
	} catch {
		return;
	}

	for (const control of formControls()) {
		const value = values[control.name];
		if (control instanceof HTMLInputElement && control.type === 'checkbox') {
			control.checked = value === true;
		} else if (typeof value === 'string') {
			control.value = value;
		}
	}
}

function clearSavedForm(): void {
	try {
		sessionStorage.removeItem(FORM_STORAGE_KEY);
	} catch {
		// 失敗しても送信結果には影響しない。
	}
}

function renderDiscordField(state: ApplyState): void {
	const field = el<HTMLElement>('#discord-field');
	const status = el<HTMLElement>('#discord-status');
	const action = el<HTMLAnchorElement>('#discord-action');
	const note = el<HTMLElement>('#discord-note');
	if (!field || !status || !action || !note) return;

	const render = (statusText: string, linked: boolean, href: string, actionText: string, noteText: string) => {
		status.textContent = statusText;
		status.dataset.linked = linked ? 'true' : 'false';
		action.href = href;
		action.textContent = actionText;
		note.textContent = noteText;
		note.dataset.tone = 'muted';
		delete field.dataset.invalid;
	};

	if (!state.authenticated) {
		render(
			'未連携',
			false,
			'/auth/login?next=/apply',
			'Discord と連携する',
			'必須です。連携すると、申請者と Discord アカウントが結び付きます。入力内容は連携後も保持されます。',
		);
		return;
	}
	if (state.needsReauth || state.inGuild === null) {
		render(
			'確認できません',
			false,
			'/auth/login?next=/apply&reauth=1',
			'Discord と連携し直す',
			'参加しているサーバーを確認できませんでした。連携し直してください。入力内容は保持されています。',
		);
		return;
	}
	if (!state.inGuild) {
		render(
			'サーバー未参加',
			false,
			'/auth/login?next=/apply',
			'参加を確認する',
			'MCC の Discord サーバーに参加してから、もう一度連携してください。入力内容は保持されています。',
		);
		return;
	}

	render(
		`${state.user?.name ?? 'Discord アカウント'} で連携済み`,
		true,
		'/auth/login?next=/apply&reauth=1',
		'連携し直す',
		'このアカウントで申請します。別のアカウントにする場合は連携し直してください。',
	);
}

function markDiscordInvalid(message: string): void {
	const field = el<HTMLElement>('#discord-field');
	const note = el<HTMLElement>('#discord-note');
	if (field) {
		field.dataset.invalid = 'true';
		field.scrollIntoView({ block: 'center', behavior: 'smooth' });
	}
	if (note) {
		note.textContent = message;
		note.dataset.tone = 'error';
	}
	el<HTMLAnchorElement>('#discord-action')?.focus({ preventScroll: true });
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
			rows.push(['状態', '管理者の承認待ちです']);
			if (state.pending) {
				rows.push(['申請', state.pending.id]);
				rows.push(['期限', formatJst(state.pending.expiresAt)]);
			}
			rows.push(['次にできること', '承認されると学年ロールが付きます。取り下げたい場合は管理者に伝えてください。']);
			break;
		case 'approved':
			title.textContent = '登録済み';
			if (state.member) {
				rows.push(['表示名', state.member.displayName]);
				rows.push(['学年', gradeText(state.member.grade)]);
			}
			rows.push(['次にできること', '内容を変更したい場合は、もう一度このフォームから送信すると更新申請になります。']);
			break;
		case 'denied':
			title.textContent = '却下されました';
			rows.push(['次にできること', '管理者に理由を確認して、もう一度このフォームから送信してください。']);
			break;
		case 'expired':
			title.textContent = '期限切れ';
			rows.push(['次にできること', '承認されないまま期限が切れました。もう一度このフォームから送信してください。']);
			break;
		default:
			show('status', true);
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

async function submit(event: SubmitEvent): Promise<void> {
	event.preventDefault();
	const state = currentState;
	if (state === null) return;

	if (!state.authenticated) {
		markDiscordInvalid('送信するには Discord 連携が必要です。連携しても入力内容はそのまま残ります。');
		return;
	}
	if (state.needsReauth || state.inGuild === null) {
		markDiscordInvalid('連携を確認できませんでした。Discord と連携し直してください。');
		return;
	}
	if (!state.inGuild) {
		markDiscordInvalid('MCC の Discord サーバーに参加してから、もう一度連携してください。');
		return;
	}
	if (state.csrf === null) {
		markDiscordInvalid('セッションの有効期限が切れています。Discord と連携し直してください。');
		return;
	}

	const form = event.currentTarget as HTMLFormElement;
	const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
	const data = new FormData(form);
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
		const response = await applyApi.$post({
			json: payload,
			header: { 'x-csrf-token': state.csrf },
		});
		if (response.status === 401) {
			notice('Discord 連携の有効期限が切れています。もう一度連携してください。');
			await load();
			return;
		}
		if (response.status === 400) {
			const body = await response.json();
			notice(body.issues?.map((issue) => `${issue.path}: ${issue.message}`).join(' / ') ?? `送信できませんでした（${response.status}）`);
			return;
		}
		const body = await response.json();
		if (response.status === 403 && 'error' in body && body.error === 'reauth required') {
			markDiscordInvalid('参加を確認できませんでした。Discord と連携し直してください。');
			await load();
			return;
		}
		if (!response.ok) {
			notice(
				'error' in body && body.error === 'already pending'
					? 'すでに承認待ちの申請があります。'
					: `送信できませんでした（${response.status}）`,
			);
			return;
		}
		clearSavedForm();
		notice('送信しました。承認されると登録されます。');
		await load();
	} finally {
		if (button) button.disabled = false;
	}
}

async function load(): Promise<void> {
	const response = await applyApi.$get();
	if (!response.ok) throw new Error(`apply: ${response.status}`);
	const state = await response.json();
	currentState = state;

	const session = el<HTMLDivElement>('#session');
	if (session) session.textContent = state.user ? state.user.name : '';

	renderDiscordField(state);
	renderStatus(state);

	if (state.authenticated && state.status === 'pending') {
		show('form', true);
		return;
	}

	fillSelect('gender', state.options.genders);
	fillSelect('department', state.options.departments);
	fillSelect('grade', state.options.grades);
	fillSelect('insurance', state.options.insurances);

	if (!formRestored) restoreForm();
	const form = el<HTMLFormElement>('#form');
	if (form && state.member?.displayName) {
		const name = form.querySelector<HTMLInputElement>('input[name="full_name"]');
		if (name) name.placeholder = state.member.displayName;
	}
	show('form');
}

const form = el<HTMLFormElement>('#form');
if (form) {
	form.addEventListener('input', saveForm);
	form.addEventListener('change', saveForm);
	form.addEventListener('submit', (event) => {
		void submit(event).catch((error: unknown) => notice(error instanceof Error ? error.message : String(error)));
	});
}
window.addEventListener('pagehide', saveForm);
el<HTMLAnchorElement>('#discord-action')?.addEventListener('click', saveForm);

const params = new URLSearchParams(location.search);
if (params.get('join') === 'required') notice('MCC の Discord サーバーに参加してから、もう一度連携してください。');
if (params.get('join') === 'unknown') notice('参加しているサーバーを確認できませんでした。連携し直してください。');
if (params.get('login')) notice('Discord との連携に失敗しました。もう一度お試しください。');

void load().catch((error: unknown) => notice(error instanceof Error ? error.message : String(error)));
