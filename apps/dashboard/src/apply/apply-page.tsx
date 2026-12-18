import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ApplyState } from '../api';
import { applyApi } from '../api';
import { ToastViewport, useToast } from '../app/toast';
import { DescriptionList, type DescriptionRow } from '../components/description-list';
import { formatJst } from '../format';
import { Section } from '../ui/section';
import { Select } from '../ui/select';

type ApplyDraft = {
	full_name: string;
	furigana: string;
	gender: string;
	department: string;
	grade: string;
	student_id: string;
	email: string;
	emergency_phone: string;
	insurance: string;
	note: string;
	consent: boolean;
};

const EMPTY_DRAFT: ApplyDraft = {
	full_name: '',
	furigana: '',
	gender: '',
	department: '',
	grade: '',
	student_id: '',
	email: '',
	emergency_phone: '',
	insurance: '',
	note: '',
	consent: false,
};

const OAUTH_DRAFT_STORAGE_KEY = 'apply-form:v1';

const SELECT_PLACEHOLDER = '選択してください';

const INITIAL_STATE: ApplyState = {
	authenticated: false,
	user: null,
	inGuild: null,
	needsReauth: false,
	member: null,
	status: 'none',
	pending: null,
	csrf: null,
	options: { grades: [], departments: [], genders: [], insurances: [] },
};

function loadDraft(): ApplyDraft | null {
	try {
		const stored = sessionStorage.getItem(OAUTH_DRAFT_STORAGE_KEY);
		if (stored === null) return null;
		const values = JSON.parse(stored) as Record<string, unknown>;
		const text = (key: keyof ApplyDraft): string => (typeof values[key] === 'string' ? (values[key] as string) : '');
		return {
			full_name: text('full_name'),
			furigana: text('furigana'),
			gender: text('gender'),
			department: text('department'),
			grade: text('grade'),
			student_id: text('student_id'),
			email: text('email'),
			emergency_phone: text('emergency_phone'),
			insurance: text('insurance'),
			note: text('note'),
			consent: values.consent === true,
		};
	} catch {
		return null;
	}
}

function optionValue(options: { value: string }[], value: string | null | undefined): string {
	return value !== undefined && value !== null && options.some((option) => option.value === value) ? value : '';
}

function draftFromMember(member: NonNullable<ApplyState['member']>, options: ApplyState['options']): ApplyDraft {
	const { profile } = member;
	return {
		full_name: profile.full_name ?? '',
		furigana: profile.furigana ?? '',
		gender: optionValue(options.genders, profile.gender),
		department: optionValue(options.departments, profile.department),
		grade: optionValue(options.grades, member.grade === null ? undefined : String(member.grade)),
		student_id: profile.student_id ?? '',
		email: profile.email ?? '',
		emergency_phone: profile.emergency_phone ?? '',
		insurance: optionValue(options.insurances, profile.insurance),
		note: profile.note ?? '',
		consent: false,
	};
}

function saveDraft(draft: ApplyDraft): void {
	try {
		sessionStorage.setItem(OAUTH_DRAFT_STORAGE_KEY, JSON.stringify(draft));
	} catch {}
}

function clearDraft(): void {
	try {
		sessionStorage.removeItem(OAUTH_DRAFT_STORAGE_KEY);
	} catch {}
}

type DiscordLink = {
	status: string;
	linked: boolean;
	href: string;
	action: string;
	note: string;
};

function discordLink(state: ApplyState): DiscordLink {
	if (!state.authenticated) {
		return {
			status: '未連携',
			linked: false,
			href: '/auth/login?next=/apply',
			action: 'Discord と連携する',
			note: '必須です。連携すると、申請者と Discord アカウントが結び付きます。入力内容は連携後も保持されます。',
		};
	}
	if (state.needsReauth || state.inGuild === null) {
		return {
			status: '確認できません',
			linked: false,
			href: '/auth/login?next=/apply&reauth=1',
			action: 'Discord と連携し直す',
			note: '参加しているサーバーを確認できませんでした。連携し直してください。入力内容は保持されています。',
		};
	}
	if (!state.inGuild) {
		return {
			status: 'サーバー未参加',
			linked: false,
			href: '/auth/login?next=/apply',
			action: '参加を確認する',
			note: 'MCC の Discord サーバーに参加してから、もう一度連携してください。入力内容は保持されています。',
		};
	}
	return {
		status: state.user?.username === undefined ? 'Discord アカウント で連携済み' : `@${state.user.username} で連携済み`,
		linked: true,
		href: '/auth/login?next=/apply&reauth=1',
		action: '連携し直す',
		note: '',
	};
}

type ApplyStatusView = { title: string; rows: DescriptionRow[] };

function statusView(state: ApplyState): ApplyStatusView | null {
	switch (state.status) {
		case 'pending': {
			const rows: DescriptionRow[] = [{ label: '状態', value: '管理者の承認待ちです' }];
			if (state.pending) {
				rows.push({ label: '申請', value: state.pending.id });
				rows.push({ label: '期限', value: formatJst(state.pending.expiresAt) });
			}
			rows.push({ label: '次にできること', value: '承認されると学年ロールが付きます。取り下げたい場合は管理者に伝えてください。' });
			return { title: '承認待ち', rows };
		}
		case 'denied':
			return {
				title: '却下されました',
				rows: [{ label: '次にできること', value: '管理者に理由を確認して、もう一度このフォームから送信してください。' }],
			};
		case 'expired':
			return {
				title: '期限切れ',
				rows: [{ label: '次にできること', value: '承認されないまま期限が切れました。もう一度このフォームから送信してください。' }],
			};
		default:
			return null;
	}
}

function urlNotice(): string | null {
	const params = new URLSearchParams(location.search);
	if (params.get('join') === 'required') return 'MCC の Discord サーバーに参加してから、もう一度連携してください。';
	if (params.get('join') === 'unknown') return '参加しているサーバーを確認できませんでした。連携し直してください。';
	if (params.get('login')) return 'Discord との連携に失敗しました。もう一度お試しください。';
	return null;
}

export function ApplyPage() {
	const { showToast, dismissToast } = useToast();
	const [state, setState] = useState<ApplyState>(INITIAL_STATE);
	const initialStoredRef = useRef<ApplyDraft | null | undefined>(undefined);
	if (initialStoredRef.current === undefined) initialStoredRef.current = loadDraft();
	const [draft, setDraft] = useState<ApplyDraft>(() => initialStoredRef.current ?? EMPTY_DRAFT);
	const dirtyRef = useRef(initialStoredRef.current !== null);
	const [submitting, setSubmitting] = useState(false);
	const [discordError, setDiscordError] = useState<string | null>(null);
	const discordFieldRef = useRef<HTMLDivElement>(null);
	const discordActionRef = useRef<HTMLAnchorElement>(null);

	const update = <Key extends keyof ApplyDraft>(key: Key, value: ApplyDraft[Key]) => {
		dirtyRef.current = true;
		setDraft((current) => ({ ...current, [key]: value }));
	};

	useEffect(() => {
		if (dirtyRef.current) saveDraft(draft);
	}, [draft]);

	const load = async () => {
		const response = await applyApi.$get();
		if (!response.ok) throw new Error(`apply: ${response.status}`);
		const next = (await response.json()) as ApplyState;
		setState(next);
		if (!dirtyRef.current && next.status === 'approved' && next.member !== null) {
			setDraft(draftFromMember(next.member, next.options));
		}
		setDiscordError(null);
	};

	useEffect(() => {
		const text = urlNotice();
		if (text !== null) showToast(text, true);
		void load().catch((error: unknown) => showToast(error instanceof Error ? error.message : String(error), true));
	}, [showToast]);

	const markDiscordInvalid = (message: string) => {
		setDiscordError(message);
		discordFieldRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
		discordActionRef.current?.focus({ preventScroll: true });
	};

	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const current = state;

		if (!current.authenticated) {
			markDiscordInvalid('送信するには Discord 連携が必要です。連携しても入力内容はそのまま残ります。');
			return;
		}
		if (current.needsReauth || current.inGuild === null) {
			markDiscordInvalid('連携を確認できませんでした。Discord と連携し直してください。');
			return;
		}
		if (!current.inGuild) {
			markDiscordInvalid('MCC の Discord サーバーに参加してから、もう一度連携してください。');
			return;
		}
		if (current.csrf === null) {
			markDiscordInvalid('セッションの有効期限が切れています。Discord と連携し直してください。');
			return;
		}
		if (draft.gender === '' || draft.department === '' || draft.grade === '' || draft.insurance === '') {
			showToast('性別・学科・学年・保険加入の有無を選択してください。', true);
			return;
		}

		setSubmitting(true);
		const submittingToastId = showToast('送信中…');
		try {
			const response = await applyApi.$post({
				json: draft,
				header: { 'x-csrf-token': current.csrf },
			});
			if (response.status === 401) {
				showToast('Discord 連携の有効期限が切れています。もう一度連携してください。', true);
				await load();
				return;
			}
			if (response.status === 400) {
				const body = await response.json();
				showToast(body.issues?.map((issue) => `${issue.path}: ${issue.message}`).join(' / ') ?? '送信できませんでした', true);
				return;
			}
			const body = await response.json();
			if (response.status === 403 && 'error' in body && body.error === 'reauth required') {
				markDiscordInvalid('参加を確認できませんでした。Discord と連携し直してください。');
				await load();
				return;
			}
			if (!response.ok) {
				showToast(
					'error' in body && body.error === 'already pending'
						? 'すでに承認待ちの申請があります。'
						: `送信できませんでした（${response.status}）`,
					true,
				);
				return;
			}
			clearDraft();
			dirtyRef.current = false;
			showToast('送信しました。承認されると登録されます。');
			await load();
		} finally {
			dismissToast(submittingToastId);
			setSubmitting(false);
		}
	};

	const status = statusView(state);
	const link = discordLink(state);
	const showForm = !(state.authenticated && state.status === 'pending');
	const updating = state.status === 'approved';

	return (
		<main>
			<header className="bar">
				<h1>MCC 入部フォーム</h1>
			</header>
			{status === null ? null : (
				<Section title={status.title}>
					<DescriptionList id="status-body" rows={status.rows} />
				</Section>
			)}

			{!showForm ? null : (
				<Section
					title={updating ? '登録情報の更新申請' : '入部申請'}
					description={
						updating
							? '変更したい項目を書き換えて送信すると管理者の承認待ちになります。承認されると登録情報と学年ロールが更新されます。個人情報は登録情報にのみ保存します。'
							: '送信すると管理者の承認待ちになります。承認されると登録され、学年ロールが付きます。個人情報は登録情報にのみ保存します。'
					}
				>
					<form
						onSubmit={(event) => {
							void submit(event).catch((error: unknown) => showToast(error instanceof Error ? error.message : String(error), true));
						}}
					>
						<div className="field" id="discord-field" data-invalid={discordError !== null} ref={discordFieldRef}>
							<span className="field-label">
								Discord 連携<span className="field-required">必須</span>
							</span>
							<div className="discord-control">
								<span id="discord-status" className="discord-status" data-linked={link.linked}>
									{link.status}
								</span>
								<a id="discord-action" ref={discordActionRef} className="button" href={link.href} onClick={() => saveDraft(draft)}>
									{link.action}
								</a>
							</div>
							{(discordError ?? link.note) ? (
								<p id="discord-note" className="field-note" data-tone={discordError === null ? 'muted' : 'error'}>
									{discordError ?? link.note}
								</p>
							) : null}
						</div>
						<label>
							本名
							<input
								name="full_name"
								required
								maxLength={100}
								autoComplete="name"
								value={draft.full_name}
								placeholder={state.member?.displayName ?? undefined}
								onChange={(event) => update('full_name', event.target.value)}
							/>
						</label>
						<label>
							ふりがな
							<input
								name="furigana"
								required
								maxLength={100}
								value={draft.furigana}
								onChange={(event) => update('furigana', event.target.value)}
							/>
						</label>
						<label>
							性別
							<Select
								name="gender"
								required
								value={draft.gender}
								options={state.options.genders}
								placeholder={SELECT_PLACEHOLDER}
								ariaLabel="性別"
								onValueChange={(value) => update('gender', value)}
							/>
						</label>
						<label>
							学科
							<Select
								name="department"
								required
								value={draft.department}
								options={state.options.departments}
								placeholder={SELECT_PLACEHOLDER}
								ariaLabel="学科"
								onValueChange={(value) => update('department', value)}
							/>
						</label>
						<label>
							学年
							<Select
								name="grade"
								required
								value={draft.grade}
								options={state.options.grades}
								placeholder={SELECT_PLACEHOLDER}
								ariaLabel="学年"
								onValueChange={(value) => update('grade', value)}
							/>
						</label>
						<label>
							学籍番号
							<input
								name="student_id"
								required
								maxLength={50}
								value={draft.student_id}
								onChange={(event) => update('student_id', event.target.value)}
							/>
						</label>
						<label>
							大学のメールアドレス
							<input
								name="email"
								type="email"
								required
								maxLength={100}
								placeholder="*******@st.go.tuat.ac.jp"
								value={draft.email}
								onChange={(event) => update('email', event.target.value)}
							/>
						</label>
						<label>
							緊急連絡先の電話番号
							<input
								name="emergency_phone"
								required
								maxLength={32}
								placeholder="090-1234-5678"
								value={draft.emergency_phone}
								onChange={(event) => update('emergency_phone', event.target.value)}
							/>
						</label>
						<label>
							保険加入の有無
							<Select
								name="insurance"
								required
								value={draft.insurance}
								options={state.options.insurances}
								placeholder={SELECT_PLACEHOLDER}
								ariaLabel="保険加入の有無"
								onValueChange={(value) => update('insurance', value)}
							/>
						</label>
						<label>
							その他（任意）
							<textarea name="note" maxLength={500} rows={3} value={draft.note} onChange={(event) => update('note', event.target.value)} />
						</label>
						<label className="check">
							<input
								name="consent"
								type="checkbox"
								required
								checked={draft.consent}
								onChange={(event) => update('consent', event.target.checked)}
							/>
							個人情報の取り扱いに同意します
						</label>
						<button type="submit" className="primary" disabled={submitting}>
							{submitting ? '送信中…' : '送信する'}
						</button>
					</form>
				</Section>
			)}
			<ToastViewport />
		</main>
	);
}
