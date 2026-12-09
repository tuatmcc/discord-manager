import { describe, expect, it, vi } from 'vitest';
import { ComponentType } from 'discord-api-types/v10';
import type { APILabelComponent, APIStringSelectComponent } from 'discord-api-types/v10';
import type { GuildAgentApi } from '../agent/api';
import type { MemberView } from '../agent/types';
import type { DiscordRest } from '../discord/rest';
import { plainText } from '../discord/components';
import type { ActionContext, ActionResult } from './types';
import { REGISTER_EXECUTE_ACTION_ID } from './member';
import { APPLY_MODAL_TTL_MS, applyModal, memberApply, memberSubmit, parseApplyModalState, type ApplyModalState } from './join';

const ACTOR = '111111111111111111';
const TARGET = '222222222222222222';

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

function context(options: { isAdmin?: boolean; existing?: MemberView | null; claimed?: boolean } = {}) {
	const getMember = vi.fn(async () => options.existing ?? null);
	const claimModalToken = vi.fn(async () => options.claimed ?? true);
	const ledger = { getMember, claimModalToken } as unknown as GuildAgentApi;
	const ctx: ActionContext = {
		env: {} as Env,
		guildId: 'g',
		actor: { id: ACTOR, name: 'okazu', isAdmin: options.isAdmin ?? false },
		ledger,
		rest: {} as DiscordRest,
		approval: null,
	};
	return { ctx, getMember, claimModalToken };
}

function state(overrides: Partial<ApplyModalState> = {}): ApplyModalState {
	return { user: ACTOR, mode: 'self', issuedAt: Date.now(), nonce: 'ma_test', ...overrides };
}

function payload(value: ApplyModalState): string {
	return [value.user, value.issuedAt, value.nonce, value.mode === 'proxy' ? 'p' : 's'].join(':');
}

function stringSelect(result: ReturnType<typeof applyModal>, customId: string): APIStringSelectComponent | undefined {
	const label = result.components.find(
		(component): component is APILabelComponent =>
			component.type === ComponentType.Label && 'component' in component && component.component.custom_id === customId,
	);
	const component = label?.component;
	return component?.type === ComponentType.StringSelect ? component : undefined;
}

describe('applyModal', () => {
	it('本人の申請は同意欄つきで、カスタム ID に対象ユーザーと nonce を載せる', () => {
		const value = state();
		const result = applyModal(value);
		expect(result.title).toBe('入部申請');
		expect(result.components).toHaveLength(5);
		expect(result.custom_id.startsWith('act:member.submit:')).toBe(true);
		expect(result.custom_id.length).toBeLessThanOrEqual(100);
		expect(parseApplyModalState(payload(value))).toEqual(value);
		expect(stringSelect(result, 'grade')).toBeUndefined();
	});

	it('管理者の代理申請は register 側の学年 Select つきモーダルにする', () => {
		const value = state({ user: TARGET, mode: 'proxy' });
		const result = applyModal(value);
		expect(result.title).toBe('部員を登録');
		expect(result.components).toHaveLength(5);
		expect(parseApplyModalState(payload(value))).toEqual(value);

		const grade = stringSelect(result, 'grade');
		expect(grade?.options).toHaveLength(10);
		expect(grade?.options.map((option) => option.value)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
	});

	it('壊れた custom_id は拒否する', () => {
		expect(parseApplyModalState('')).toBeNull();
		expect(parseApplyModalState('user:1:nonce:s')).toBeNull();
		expect(parseApplyModalState(`${TARGET}:x:nonce:s`)).toBeNull();
		expect(parseApplyModalState(`${TARGET}:1:nonce:x`)).toBeNull();
		expect(parseApplyModalState(`${TARGET}:1:nonce:s:extra`)).toBeNull();
	});
});

describe('member.apply', () => {
	it('台帳を読まずに本人の申請モーダルを返す（3秒予算）', async () => {
		const { ctx, getMember, claimModalToken } = context();
		const reply = await memberApply.run(ctx, {});
		expect(reply.kind).toBe('modal');
		expect(getMember).not.toHaveBeenCalled();
		expect(claimModalToken).not.toHaveBeenCalled();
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

		// 自分の ID でも user オプション自体は管理者専用
		const self = await memberApply.run(ctx, { user: ACTOR });
		expect(self.kind).toBe('reply');
		expect(replyText(self)).toContain('管理者だけ');
	});
});

describe('member.submit', () => {
	it('任意項目の空欄は未入力として扱う', () => {
		const parsed = memberSubmit.input.parse({
			id: payload(state()),
			display_name: ' OKAZU ',
			enrolled_year: '',
			grade: '',
			full_name: '',
			student_id: '',
			consent: ' はい ',
		});
		expect(parsed.display_name).toBe('OKAZU');
		expect(parsed.enrolled_year).toBeUndefined();
		expect(parsed.grade).toBeUndefined();
		expect(parsed.full_name).toBeUndefined();
		expect(parsed.student_id).toBeUndefined();
		expect(parsed.consent).toBe('はい');
	});

	it('本人の申請は承認待ちを積み、nonce を消費する', async () => {
		const { ctx, claimModalToken } = context();
		const result = await memberSubmit.run(ctx, {
			id: payload(state()),
			display_name: 'OKAZU',
			enrolled_year: 2024,
			full_name: '岡図 太郎',
			student_id: '1234567',
			consent: 'はい',
		});
		expect(result.kind).toBe('pending');
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.actionId).toBe(REGISTER_EXECUTE_ACTION_ID);
		expect(result.input).toEqual({
			user: ACTOR,
			display_name: 'OKAZU',
			enrolled_year: 2024,
			full_name: '岡図 太郎',
			student_id: '1234567',
			activate: true,
		});
		expect(result.summary).toContain(`入部申請: <@${ACTOR}>`);
		expect(claimModalToken).toHaveBeenCalledWith('ma_test', APPLY_MODAL_TTL_MS);
	});

	it('同意が無い本人申請は積まない', async () => {
		const { ctx, claimModalToken } = context();
		const result = await memberSubmit.run(ctx, { id: payload(state()), display_name: 'OKAZU', enrolled_year: 2024 });
		expect(result.kind).toBe('reply');
		expect(replyText(result)).toContain('同意が必要');
		expect(claimModalToken).not.toHaveBeenCalled();
	});

	it('本人申請で入学年度が無いと積まない', async () => {
		const { ctx, claimModalToken } = context();
		const result = await memberSubmit.run(ctx, { id: payload(state()), display_name: 'OKAZU', consent: 'はい' });
		expect(result.kind).toBe('reply');
		expect(replyText(result)).toContain('入学年度');
		expect(claimModalToken).not.toHaveBeenCalled();
	});

	it('期限切れのモーダルは積まない', async () => {
		const { ctx, claimModalToken } = context();
		const value = state({ issuedAt: Date.now() - APPLY_MODAL_TTL_MS - 1 });
		const result = await memberSubmit.run(ctx, {
			id: payload(value),
			display_name: 'OKAZU',
			enrolled_year: 2024,
			consent: 'はい',
		});
		expect(replyText(result)).toContain('期限切れ');
		expect(claimModalToken).not.toHaveBeenCalled();
	});

	it('同じフォームの二重送信は積まない', async () => {
		const { ctx, claimModalToken } = context({ claimed: false });
		const result = await memberSubmit.run(ctx, {
			id: payload(state()),
			display_name: 'OKAZU',
			enrolled_year: 2024,
			consent: 'はい',
		});
		expect(replyText(result)).toContain('すでに送信済み');
		expect(claimModalToken).toHaveBeenCalledTimes(1);
	});

	it('本人がすでに部員なら申請を通さない', async () => {
		const { ctx, claimModalToken } = context({ existing: activeMember(ACTOR) });
		const result = await memberSubmit.run(ctx, {
			id: payload(state()),
			display_name: 'OKAZU',
			enrolled_year: 2024,
			consent: 'はい',
		});
		expect(replyText(result)).toContain('すでに部員');
		expect(claimModalToken).not.toHaveBeenCalled();
	});

	it('管理者の代理申請は対象ユーザーで承認待ちを積む', async () => {
		const { ctx, claimModalToken } = context({ isAdmin: true });
		const result = await memberSubmit.run(ctx, {
			id: payload(state({ user: TARGET, mode: 'proxy' })),
			display_name: 'OKAZU',
			enrolled_year: 2024,
			grade: 3,
		});
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.actionId).toBe(REGISTER_EXECUTE_ACTION_ID);
		expect(result.input).toMatchObject({ user: TARGET, display_name: 'OKAZU', enrolled_year: 2024, grade: 3, activate: true });
		expect(result.summary).toContain(`入部申請: <@${TARGET}>`);
		expect(result.summary).toContain(`代理申請: <@${ACTOR}>`);
		expect(claimModalToken).toHaveBeenCalledWith('ma_test', APPLY_MODAL_TTL_MS);
	});

	it('代理申請でも既存部員なら更新申請として積める', async () => {
		const { ctx } = context({ isAdmin: true, existing: activeMember(TARGET) });
		const result = await memberSubmit.run(ctx, {
			id: payload(state({ user: TARGET, mode: 'proxy' })),
			display_name: 'OKAZU',
			enrolled_year: 2024,
		});
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.summary).toContain('部員情報の更新申請');
	});

	it('非管理者が代理申請の custom_id を送っても積まない', async () => {
		const { ctx, claimModalToken } = context({ isAdmin: false });
		const result = await memberSubmit.run(ctx, {
			id: payload(state({ user: TARGET, mode: 'proxy' })),
			display_name: 'OKAZU',
			enrolled_year: 2024,
		});
		expect(replyText(result)).toContain('管理者権限');
		expect(claimModalToken).not.toHaveBeenCalled();
	});
});
