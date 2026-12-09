import { describe, expect, it, vi } from 'vitest';
import { ComponentType } from 'discord-api-types/v10';
import type { APIGuildMember, APILabelComponent, APIStringSelectComponent } from 'discord-api-types/v10';
import type { GuildAgentApi } from '../agent/api';
import type { MemberView } from '../agent/types';
import type { DiscordRest } from '../discord/rest';
import { plainText } from '../discord/components';
import type { ActionContext, ActionResult } from './types';
import { REGISTER_EXECUTE_ACTION_ID } from './member';
import {
	APPLY_MODAL_TTL_MS,
	applyModal,
	applyStep2Modal,
	applyStep3Modal,
	DEPARTMENT_OPTIONS,
	enrolledYearOptions,
	GRADE_OPTIONS,
	gradeLabel,
	memberApply,
	memberApplyStep2,
	memberApplyCancel,
	memberApplyStep3,
	memberSubmit,
	memberSubmitStep2,
	memberSubmitStep3,
	parseApplyModalState,
	parseStepPayload,
	type ApplyDraftData,
	type ApplyModalState,
} from './join';

const ACTOR = '111111111111111111';
const TARGET = '222222222222222222';
const DRAFT = 'ad_0123456789abcdef';

function replyText(result: ActionResult): string {
	if (result.kind !== 'reply') throw new Error('reply を期待した');
	return plainText(result.components);
}

function activeMember(discordId: string): MemberView {
	return {
		discordId,
		displayName: 'OKAZU',
		status: 'active',
		enrolledYear: 2024,
		gradeOverride: null,
		joinedAt: 1,
		approvedAt: 1,
		leftAt: null,
		consentAt: null,
		source: 'command',
		updatedAt: 1,
		grade: 3,
		gradeSource: 'derived',
	};
}

function guildMember(
	userId: string,
	options: { nick?: string | null; globalName?: string | null; username?: string } = {},
): APIGuildMember {
	return {
		user: {
			id: userId,
			username: options.username ?? 'okazu',
			global_name: options.globalName ?? null,
		},
		nick: options.nick ?? null,
		roles: [],
	} as unknown as APIGuildMember;
}

type DraftRow = { id: string; discordId: string; data: Record<string, unknown>; status: string; expiresAt: number };

function context(
	options: {
		isAdmin?: boolean;
		existing?: MemberView | null;
		claimed?: boolean;
		discordMember?: APIGuildMember;
		restFails?: boolean;
		restStatus?: number;
		pending?: { input: Record<string, unknown> }[];
	} = {},
) {
	const drafts = new Map<string, DraftRow>();
	const saveApplyDraft = vi.fn(async (input: { id: string; discordId: string; data: Record<string, unknown> }) => {
		const existing = drafts.get(input.id);
		drafts.set(input.id, {
			id: input.id,
			discordId: input.discordId,
			data: input.data,
			status: existing?.status ?? 'open',
			expiresAt: Date.now() + 60_000,
		});
	});
	const setApplyDraftStatus = vi.fn(async (id: string, status: string) => {
		const row = drafts.get(id);
		if (row) drafts.set(id, { ...row, status });
	});
	const supersedeApplyDrafts = vi.fn(async (discordId: string, keepId: string) => {
		for (const [id, row] of drafts) {
			if (row.discordId === discordId && id !== keepId && row.status === 'open') {
				drafts.set(id, { ...row, status: 'superseded' });
			}
		}
		return 0;
	});
	const listPending = vi.fn(async () => options.pending ?? []);
	const getApplyDraft = vi.fn(async (id: string) => drafts.get(id) ?? null);
	const deleteApplyDraft = vi.fn(async (id: string) => {
		drafts.delete(id);
	});
	const getMember = vi.fn(async () => options.existing ?? null);
	const claimModalToken = vi.fn(async () => options.claimed ?? true);
	const getSettings = vi.fn(async () => ({ fiscalStartMonth: 4, maxGrade: 4, gradeRoleIds: {} }));
	const ledger = {
		getMember,
		claimModalToken,
		getSettings,
		saveApplyDraft,
		getApplyDraft,
		deleteApplyDraft,
		setApplyDraftStatus,
		supersedeApplyDrafts,
		listPending,
	} as unknown as GuildAgentApi;
	const restGetMember = vi.fn(async (_guildId: string, userId: string) => {
		if (options.restFails) throw new Error('discord api 500');
		if (options.restStatus !== undefined) throw Object.assign(new Error('discord api error'), { status: options.restStatus });
		return options.discordMember ?? guildMember(userId, { nick: 'OKAZU' });
	});
	const ctx: ActionContext = {
		env: {} as Env,
		guildId: 'g',
		actor: { id: ACTOR, name: 'okazu', isAdmin: options.isAdmin ?? false },
		ledger,
		rest: { getMember: restGetMember } as unknown as DiscordRest,
		approval: null,
	};
	return {
		ctx,
		drafts,
		saveApplyDraft,
		getApplyDraft,
		deleteApplyDraft,
		getMember,
		getSettings,
		claimModalToken,
		listPending,
		setApplyDraftStatus,
		supersedeApplyDrafts,
		restGetMember,
	};
}

function state(overrides: Partial<ApplyModalState> = {}): ApplyModalState {
	return { user: ACTOR, mode: 'self', issuedAt: Date.now(), nonce: 'ma_test', ...overrides };
}

function payload(value: ApplyModalState): string {
	return [value.user, value.issuedAt, value.nonce, value.mode === 'proxy' ? 'p' : 's'].join(':');
}

/** モーダルに載っている入力の custom_id（ActionRow / Label のどちらの形でも拾う）。 */
function customIds(result: ReturnType<typeof applyModal>): string[] {
	const ids: string[] = [];
	for (const component of result.components) {
		if (component.type === ComponentType.ActionRow) {
			for (const inner of component.components) ids.push(inner.custom_id);
		} else if (component.type === ComponentType.Label) {
			ids.push((component as APILabelComponent).component.custom_id);
		}
	}
	return ids;
}

function select(result: ReturnType<typeof applyModal>, customId: string): APIStringSelectComponent | undefined {
	const label = result.components.find(
		(component): component is APILabelComponent =>
			component.type === ComponentType.Label && 'component' in component && component.component.custom_id === customId,
	);
	const component = label?.component;
	return component?.type === ComponentType.StringSelect ? component : undefined;
}

type WalkNode = { type: number; custom_id?: string; label?: string; components?: WalkNode[] };

function firstButton(result: ActionResult): { customId: string; label: string } | null {
	if (result.kind !== 'reply') return null;
	const walk = (nodes: readonly WalkNode[]): { customId: string; label: string } | null => {
		for (const node of nodes) {
			if (node.type === ComponentType.Button && node.custom_id) return { customId: node.custom_id, label: node.label ?? '' };
			if (node.components) {
				const found = walk(node.components);
				if (found) return found;
			}
		}
		return null;
	};
	return walk(result.components as unknown as WalkNode[]);
}

function draftData(overrides: Partial<ApplyDraftData> = {}): ApplyDraftData {
	return {
		user: ACTOR,
		mode: 'self',
		nonce: 'ma_test',
		issuedAt: Date.now(),
		fullName: '岡図 太郎',
		furigana: 'おかず たろう',
		gender: '男性',
		department: '知能情報システム工学科(A科)',
		grade: 2,
		...overrides,
	};
}

const step1Input = {
	full_name: '岡図 太郎',
	furigana: 'おかず たろう',
	gender: '男性',
	department: '知能情報システム工学科(A科)',
	grade: '2',
};

const step2Input = {
	student_id: '1234567',
	email: 'okazu@st.go.tuat.ac.jp',
	emergency_phone: '090-1234-5678',
	insurance: '有',
	enrolled_year: 2025,
};

/** 下書き（camelCase）に入る連絡先。 */
const contactDraft = {
	studentId: '1234567',
	email: 'okazu@st.go.tuat.ac.jp',
	emergencyPhone: '090-1234-5678',
	insurance: '有',
	enrolledYear: 2025,
};

it('選択式の入学年度は文字列で届き、保存は今までどおり数値', () => {
	const parsed = memberSubmitStep2.input.parse({ id: `${DRAFT}:s`, ...step2Input, enrolled_year: '2025' });
	expect(parsed.enrolled_year).toBe(2025);
});

describe('applyStep1Modal', () => {
	it('基本情報の5項目を出し、カスタム ID に対象ユーザーと nonce を載せる', () => {
		const value = state();
		const result = applyModal(value);
		expect(result.title).toBe('入部申請（1/3）');
		expect(result.components).toHaveLength(5);
		expect(result.custom_id.startsWith('act:member.submit:')).toBe(true);
		expect(result.custom_id.length).toBeLessThanOrEqual(100);
		expect(parseApplyModalState(payload(value))).toEqual(value);
		expect(customIds(result)).toEqual(['full_name', 'furigana', 'gender', 'department', 'grade']);

		expect(select(result, 'gender')?.options.map((option) => option.value)).toEqual(['男性', '女性', 'その他']);
		expect(select(result, 'department')?.options).toEqual(DEPARTMENT_OPTIONS);
		expect(select(result, 'grade')?.options).toEqual(GRADE_OPTIONS);
	});

	it('壊れた custom_id は拒否する', () => {
		expect(parseApplyModalState('')).toBeNull();
		expect(parseApplyModalState('user:1:nonce:s')).toBeNull();
		expect(parseApplyModalState(`${TARGET}:x:nonce:s`)).toBeNull();
		expect(parseApplyModalState(`${TARGET}:1:nonce:x`)).toBeNull();
		expect(parseApplyModalState(`${TARGET}:1:nonce:s:extra`)).toBeNull();
	});
});

describe('applyStep2Modal / applyStep3Modal', () => {
	it('2枚目は学籍と連絡先。下書き ID と本人/代理を custom_id に載せる', () => {
		const result = applyStep2Modal(DRAFT, 'self');
		expect(result.title).toBe('入部申請（2/3）');
		expect(customIds(result)).toEqual(['student_id', 'email', 'emergency_phone', 'insurance', 'enrolled_year']);
		expect(result.custom_id).toBe(`act:member.submit.step2:${DRAFT}:s`);
		expect(select(result, 'enrolled_year')?.options).toHaveLength(22);
		expect(select(result, 'insurance')?.options.map((option) => option.value)).toEqual(['有', '無']);
	});

	it('3枚目は備考と同意。代理申請では同意を聞かない', () => {
		const self = applyStep3Modal(DRAFT, 'self');
		expect(customIds(self)).toEqual(['note', 'consent']);
		expect(self.custom_id).toBe(`act:member.submit.step3:${DRAFT}:s`);

		const proxy = applyStep3Modal(DRAFT, 'proxy');
		expect(customIds(proxy)).toEqual(['note']);
		expect(proxy.custom_id).toBe(`act:member.submit.step3:${DRAFT}:p`);
	});

	it('壊れた下書き ID は拒否する', () => {
		expect(parseStepPayload('')).toBeNull();
		expect(parseStepPayload('ad_x:s')).toBeNull();
		expect(parseStepPayload(`${DRAFT}:x`)).toBeNull();
		expect(parseStepPayload(`${DRAFT}:s:extra`)).toBeNull();
		expect(parseStepPayload(`${DRAFT}:s`)).toEqual({ draftId: DRAFT, mode: 'self' });
	});
});

describe('選択肢', () => {
	it('入学年度は JST の今年と来年から過去20年まで', () => {
		const options = enrolledYearOptions(new Date('2026-12-09T00:00:00Z'));
		expect(options).toHaveLength(22);
		expect(options[0]).toEqual({ label: '2027年', value: '2027' });
		expect(options[1]).toEqual({ label: '2026年', value: '2026' });
		expect(options.at(-1)).toEqual({ label: '2006年', value: '2006' });

		// UTC で年をまたいでも JST の年で並べる
		expect(enrolledYearOptions(new Date('2026-12-31T16:00:00Z'))[1]?.value).toBe('2027');
	});

	it('学年は 学部1〜4年・修士1〜2年・OB/OG の7件', () => {
		expect(GRADE_OPTIONS.map((option) => option.label)).toEqual([
			'学部1年',
			'学部2年',
			'学部3年',
			'学部4年',
			'修士1年',
			'修士2年',
			'OB・OG',
		]);
		expect(GRADE_OPTIONS.map((option) => option.value)).toEqual(['1', '2', '3', '4', '5', '6', '10']);
		expect(gradeLabel(6)).toBe('修士2年');
		expect(gradeLabel(10)).toBe('OB・OG');
	});
});

describe('member.apply', () => {
	it('台帳も Discord も読まずにモーダルを返す（3秒予算）', async () => {
		const { ctx, getMember, restGetMember, saveApplyDraft } = context();
		const reply = await memberApply.run(ctx, {});
		expect(reply.kind).toBe('modal');
		expect(getMember).not.toHaveBeenCalled();
		expect(saveApplyDraft).not.toHaveBeenCalled();
		expect(restGetMember).not.toHaveBeenCalled();
		if (reply.kind !== 'modal') throw new Error('modal を期待した');
		const parsed = parseApplyModalState(reply.modal.custom_id.split(':').slice(2).join(':'));
		expect(parsed).toMatchObject({ user: ACTOR, mode: 'self' });
	});

	it('管理者は user で代理申請のモーダルを開ける', async () => {
		const { ctx } = context({ isAdmin: true });
		const reply = await memberApply.run(ctx, { user: TARGET });
		if (reply.kind !== 'modal') throw new Error('modal を期待した');
		const parsed = parseApplyModalState(reply.modal.custom_id.split(':').slice(2).join(':'));
		expect(parsed).toMatchObject({ user: TARGET, mode: 'proxy' });
	});

	it('非管理者が user を指定したらモーダルを開かない', async () => {
		const { ctx } = context({ isAdmin: false });
		const reply = await memberApply.run(ctx, { user: TARGET });
		expect(reply.kind).toBe('reply');
		expect(replyText(reply)).toContain('管理者だけ');
	});
});

describe('member.submit（ステップ1）', () => {
	it('下書きを保存して2枚目へのボタンを返す', async () => {
		const { ctx, saveApplyDraft, drafts } = context();
		const result = await memberSubmit.run(ctx, { id: payload(state()), ...step1Input });
		expect(saveApplyDraft).toHaveBeenCalledTimes(1);
		expect(drafts.size).toBe(1);

		const [draftId, draft] = [...drafts.entries()][0] as [string, DraftRow];
		expect(draft.data).toMatchObject({
			user: ACTOR,
			mode: 'self',
			fullName: '岡図 太郎',
			furigana: 'おかず たろう',
			gender: '男性',
			department: '知能情報システム工学科(A科)',
			grade: 2,
		});

		const button = firstButton(result);
		expect(button?.label).toBe('次へ（2/3）');
		expect(button?.customId).toBe(`act:member.apply.step2:${draftId}:s`);
	});

	it('新しい申請を始めると、前の下書きは置き換え（無効化）される', async () => {
		const { ctx, drafts } = context();
		const first = await memberSubmit.run(ctx, { id: payload(state()), ...step1Input });
		const firstDraftId = [...drafts.keys()][0] as string;
		expect(first.kind).toBe('reply');

		await memberSubmit.run(ctx, { id: payload(state({ nonce: 'ma_second' })), ...step1Input });
		expect(drafts.get(firstDraftId)?.status).toBe('superseded');
		expect([...drafts.values()].filter((row) => row.status === 'open')).toHaveLength(1);
	});

	it('代理申請の下書きは代理として保存する', async () => {
		const { ctx, drafts } = context({ isAdmin: true });
		await memberSubmit.run(ctx, { id: payload(state({ user: TARGET, mode: 'proxy' })), ...step1Input });
		const draft = [...drafts.values()][0];
		expect(draft?.data).toMatchObject({ user: TARGET, mode: 'proxy' });
	});

	it('期限切れのモーダルは下書きを作らない', async () => {
		const { ctx, saveApplyDraft } = context();
		const value = state({ issuedAt: Date.now() - APPLY_MODAL_TTL_MS - 1 });
		const result = await memberSubmit.run(ctx, { id: payload(value), ...step1Input });
		expect(replyText(result)).toContain('期限切れ');
		expect(saveApplyDraft).not.toHaveBeenCalled();
	});

	it('本人がすでに部員なら下書きを作らない', async () => {
		const { ctx, saveApplyDraft } = context({ existing: activeMember(ACTOR) });
		const result = await memberSubmit.run(ctx, { id: payload(state()), ...step1Input });
		expect(replyText(result)).toContain('すでに部員');
		expect(saveApplyDraft).not.toHaveBeenCalled();
	});

	it('非管理者が代理申請の custom_id を送っても下書きを作らない', async () => {
		const { ctx, saveApplyDraft } = context({ isAdmin: false });
		const result = await memberSubmit.run(ctx, { id: payload(state({ user: TARGET, mode: 'proxy' })), ...step1Input });
		expect(replyText(result)).toContain('管理者権限');
		expect(saveApplyDraft).not.toHaveBeenCalled();
	});
});

describe('member.apply.cancel', () => {
	it('自分の下書きをキャンセルする', async () => {
		const { ctx, drafts } = context();
		drafts.set(DRAFT, {
			id: DRAFT,
			discordId: ACTOR,
			data: draftData() as unknown as Record<string, unknown>,
			status: 'open',
			expiresAt: Date.now() + 60_000,
		});
		const result = await memberApplyCancel.run(ctx, { id: `${DRAFT}:s` });
		expect(replyText(result)).toContain('キャンセルした');
		expect(drafts.get(DRAFT)?.status).toBe('cancelled');
	});

	it('他人の下書きはキャンセルしない', async () => {
		const { ctx, drafts } = context();
		drafts.set(DRAFT, {
			id: DRAFT,
			discordId: TARGET,
			data: draftData() as unknown as Record<string, unknown>,
			status: 'open',
			expiresAt: Date.now() + 60_000,
		});
		await memberApplyCancel.run(ctx, { id: `${DRAFT}:s` });
		expect(drafts.get(DRAFT)?.status).toBe('open');
	});
});

describe('member.apply.step2 / step3', () => {
	it('下書き ID から次のモーダルを開く', async () => {
		const { ctx, drafts } = context();
		drafts.set(DRAFT, {
			id: DRAFT,
			discordId: ACTOR,
			data: draftData() as unknown as Record<string, unknown>,
			status: 'open',
			expiresAt: Date.now() + 60_000,
		});
		const step2 = await memberApplyStep2.run(ctx, { id: `${DRAFT}:s` });
		if (step2.kind !== 'modal') throw new Error('modal を期待した');
		expect(step2.modal.custom_id).toBe(`act:member.submit.step2:${DRAFT}:s`);

		const step3 = await memberApplyStep3.run(ctx, { id: `${DRAFT}:p` });
		if (step3.kind !== 'modal') throw new Error('modal を期待した');
		expect(step3.modal.custom_id).toBe(`act:member.submit.step3:${DRAFT}:p`);
	});

	it('古い「次へ」はモーダルを開かず、理由を返す', async () => {
		const { ctx, drafts } = context();
		drafts.set(DRAFT, {
			id: DRAFT,
			discordId: ACTOR,
			data: draftData() as unknown as Record<string, unknown>,
			status: 'superseded',
			expiresAt: Date.now() + 60_000,
		});
		const result = await memberApplyStep2.run(ctx, { id: `${DRAFT}:s` });
		expect(result.kind).toBe('reply');
		expect(replyText(result)).toContain('新しい申請に置き換わった');
	});

	it('他人の下書きの「次へ」は開かない', async () => {
		const { ctx, drafts } = context();
		drafts.set(DRAFT, {
			id: DRAFT,
			discordId: TARGET,
			data: draftData() as unknown as Record<string, unknown>,
			status: 'open',
			expiresAt: Date.now() + 60_000,
		});
		const result = await memberApplyStep3.run(ctx, { id: `${DRAFT}:s` });
		expect(result.kind).toBe('reply');
		expect(replyText(result)).toContain('使えなくなった');
	});
});

describe('member.submit.step2', () => {
	function seedDraft(overrides: Partial<DraftRow> = {}): DraftRow {
		const row: DraftRow = {
			id: DRAFT,
			discordId: ACTOR,
			data: draftData() as unknown as Record<string, unknown>,
			status: 'open',
			expiresAt: Date.now() + 60_000,
			...overrides,
		};
		return row;
	}

	it('学籍と連絡先を下書きに足して3枚目へのボタンを返す', async () => {
		const { ctx, drafts } = context();
		drafts.set(DRAFT, seedDraft());
		const result = await memberSubmitStep2.run(ctx, { id: `${DRAFT}:s`, ...step2Input });
		expect(drafts.get(DRAFT)?.data).toMatchObject({
			studentId: '1234567',
			email: 'okazu@st.go.tuat.ac.jp',
			emergencyPhone: '090-1234-5678',
			insurance: '有',
			enrolledYear: 2025,
		});
		const button = firstButton(result);
		expect(button?.customId).toBe(`act:member.apply.step3:${DRAFT}:s`);
	});

	it('他人の下書きは使えない', async () => {
		const { ctx, drafts } = context();
		drafts.set(DRAFT, seedDraft({ discordId: TARGET }));
		const result = await memberSubmitStep2.run(ctx, { id: `${DRAFT}:s`, ...step2Input });
		expect(replyText(result)).toContain('使えなくなった');
	});

	it('下書きが無い・期限切れならやり直させる', async () => {
		const { ctx } = context();
		const result = await memberSubmitStep2.run(ctx, { id: `${DRAFT}:s`, ...step2Input });
		expect(replyText(result)).toContain('使えなくなった');
	});

	it('新しい申請に置き換わった下書きは、その旨を返す', async () => {
		const { ctx, drafts } = context();
		drafts.set(DRAFT, seedDraft({ status: 'superseded' }));
		const result = await memberSubmitStep2.run(ctx, { id: `${DRAFT}:s`, ...step2Input });
		expect(replyText(result)).toContain('新しい申請に置き換わった');
	});

	it('キャンセル済みの下書きは、その旨を返す', async () => {
		const { ctx, drafts } = context();
		drafts.set(DRAFT, seedDraft({ status: 'cancelled' }));
		const result = await memberSubmitStep2.run(ctx, { id: `${DRAFT}:s`, ...step2Input });
		expect(replyText(result)).toContain('キャンセル済み');
	});
});

describe('member.submit.step3', () => {
	function seedFullDraft(overrides: Partial<ApplyDraftData> = {}): DraftRow {
		return {
			id: DRAFT,
			discordId: ACTOR,
			data: { ...draftData(), ...contactDraft, ...overrides } as unknown as Record<string, unknown>,
			status: 'open',
			expiresAt: Date.now() + 60_000,
		};
	}

	it('同意があれば承認待ちに積み、下書きを消す', async () => {
		const { ctx, drafts, claimModalToken, setApplyDraftStatus } = context();
		drafts.set(DRAFT, seedFullDraft());
		const result = await memberSubmitStep3.run(ctx, { id: `${DRAFT}:s`, note: 'よろしく', consent: 'はい' });
		expect(result.kind).toBe('pending');
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.actionId).toBe(REGISTER_EXECUTE_ACTION_ID);
		expect(result.input).toMatchObject({
			user: ACTOR,
			display_name: 'OKAZU',
			enrolled_year: 2025,
			full_name: '岡図 太郎',
			student_id: '1234567',
			profile: {
				furigana: 'おかず たろう',
				gender: '男性',
				department: '知能情報システム工学科(A科)',
				email: 'okazu@st.go.tuat.ac.jp',
				emergency_phone: '090-1234-5678',
				insurance: '有',
				note: 'よろしく',
			},
			activate: true,
		});
		expect(result.summary).toContain('学部2年（導出どおり）');
		expect(result.summary).toContain('個人情報: 本名 / 学籍番号 / ふりがな / 性別 / 学科 / メール / 緊急連絡先 / 保険 / その他');
		expect(claimModalToken).toHaveBeenCalledWith('ma_test', APPLY_MODAL_TTL_MS);
		// 二重送信に理由を返せるように、消さずに送信済みにする
		expect(setApplyDraftStatus).toHaveBeenCalledWith(DRAFT, 'submitted');
		expect(drafts.get(DRAFT)?.status).toBe('submitted');
	});

	it('同意が無い本人申請は積まない', async () => {
		const { ctx, drafts, claimModalToken } = context();
		drafts.set(DRAFT, seedFullDraft());
		const result = await memberSubmitStep3.run(ctx, { id: `${DRAFT}:s` });
		expect(replyText(result)).toContain('同意が必要');
		expect(claimModalToken).not.toHaveBeenCalled();
	});

	it('代理申請は同意なしで積める', async () => {
		const { ctx, drafts } = context({ isAdmin: true });
		drafts.set(DRAFT, seedFullDraft({ mode: 'proxy', user: TARGET }));
		const result = await memberSubmitStep3.run(ctx, { id: `${DRAFT}:p` });
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.input).toMatchObject({ user: TARGET });
		expect(result.summary).toContain(`代理申請: <@${ACTOR}>`);
	});

	it('修士・OB/OG は上書きとして保存する', async () => {
		const { ctx, drafts } = context();
		drafts.set(DRAFT, seedFullDraft({ grade: 5 }));
		const result = await memberSubmitStep3.run(ctx, { id: `${DRAFT}:s`, consent: 'はい' });
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.input).toMatchObject({ grade: 5 });
		expect(result.summary).toContain('修士1年（上書き）');
	});

	it('表示名を Discord から引けなくても、本人の申請は実行者名で積む', async () => {
		const { ctx, drafts } = context({ restFails: true });
		drafts.set(DRAFT, seedFullDraft());
		const result = await memberSubmitStep3.run(ctx, { id: `${DRAFT}:s`, consent: 'はい' });
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.input).toMatchObject({ user: ACTOR, display_name: 'okazu' });
	});

	it('学年が導出と違うときは上書きの理由を項目に出す（目立たせる）', async () => {
		const { ctx, drafts } = context();
		drafts.set(DRAFT, seedFullDraft({ grade: 3, enrolledYear: 2026 }));
		const result = await memberSubmitStep3.run(ctx, { id: `${DRAFT}:s`, consent: 'はい' });
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		const grade = result.fields?.find((field) => field.label === '学年');
		expect(grade?.value).toBe('学部3年（上書き。入学年度からは学部1年）');
		expect(grade?.emphasis).toBe(true);
	});

	it('承認待ちの申請がある本人申請は積まない', async () => {
		const { ctx, drafts } = context({ pending: [{ input: { user: ACTOR } }] });
		drafts.set(DRAFT, seedFullDraft());
		const result = await memberSubmitStep3.run(ctx, { id: `${DRAFT}:s`, consent: 'はい' });
		expect(replyText(result)).toContain('すでに承認待ちの申請がある');
	});

	it('ギルドに居ない（404）なら申請を積まない', async () => {
		const { ctx, drafts } = context({ restStatus: 404 });
		drafts.set(DRAFT, seedFullDraft());
		const result = await memberSubmitStep3.run(ctx, { id: `${DRAFT}:s`, consent: 'はい' });
		expect(replyText(result)).toContain('MCC サーバーに居ない');
	});

	it('同じ申請の二重送信は積まない', async () => {
		const { ctx, drafts, claimModalToken } = context({ claimed: false });
		drafts.set(DRAFT, seedFullDraft());
		const result = await memberSubmitStep3.run(ctx, { id: `${DRAFT}:s`, consent: 'はい' });
		expect(replyText(result)).toContain('すでに送信済み');
		expect(claimModalToken).toHaveBeenCalledTimes(1);
	});
});
