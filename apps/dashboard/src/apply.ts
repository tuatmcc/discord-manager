import { applyApi } from './api';
import type { ApplyState } from './api';
import { formatJst, gradeText } from './format';

type Option = ApplyState['options'][keyof ApplyState['options']][number];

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
			header: { 'x-csrf-token': state.csrf ?? '' },
		});
		if (response.status === 401) {
			notice('ログインの有効期限が切れています。もう一度ログインしてください。');
			show('form', true);
			show('login');
			return;
		}
		if (response.status === 400) {
			const body = await response.json();
			notice(body.issues?.map((issue) => `${issue.path}: ${issue.message}`).join(' / ') ?? `送信できませんでした（${response.status}）`);
			return;
		}
		const body = await response.json();
		if (response.status === 403 && 'error' in body && body.error === 'reauth required') {
			notice('参加を確認できませんでした。Discord と連携し直してください。');
			show('form', true);
			show('reauth');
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
		notice('送信しました。承認されると登録されます。');
		show('form', true);
		await load();
	} finally {
		if (button) button.disabled = false;
	}
}

async function load(): Promise<void> {
	const response = await applyApi.$get();
	if (!response.ok) throw new Error(`apply: ${response.status}`);
	const state = await response.json();

	const session = el<HTMLDivElement>('#session');
	if (session) session.textContent = state.user ? state.user.name : '';

	if (!state.authenticated) {
		show('login');
		return;
	}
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
if (params.get('join') === 'required') notice('MCC の Discord サーバーに参加してから、もう一度開いてください。');
if (params.get('join') === 'unknown') notice('参加しているサーバーを確認できませんでした。連携し直してください。');
if (params.get('login')) notice('ログインできませんでした。もう一度試してください。');

void load().catch((error: unknown) => notice(error instanceof Error ? error.message : String(error)));
