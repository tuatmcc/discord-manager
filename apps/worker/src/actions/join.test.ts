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
	enrolledYearOptions,
	memberApply,
	memberSubmit,
	parseApplyModalState,
	type ApplyModalState,
} from './join';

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

function context(
	options: {
		isAdmin?: boolean;
		existing?: MemberView | null;
		claimed?: boolean;
		discordMember?: APIGuildMember;
		restFails?: boolean;
	} = {},
) {
	const getMember = vi.fn(async () => options.existing ?? null);
	const claimModalToken = vi.fn(async () => options.claimed ?? true);
	const ledger = { getMember, claimModalToken } as unknown as GuildAgentApi;
	const restGetMember = vi.fn(async (_guildId: string, userId: string) => {
		if (options.restFails) throw new Error('discord api 500');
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
	return { ctx, getMember, claimModalToken, restGetMember };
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

function stringSelect(result: ReturnType<typeof applyModal>, customId: string): APIStringSelectComponent | undefined {
	const label = result.components.find(
		(component): component is APILabelComponent =>
			component.type === ComponentType.Label && 'component' in component && component.component.custom_id === customId,
	);
	const component = label?.component;
	return component?.type === ComponentType.StringSelect ? component : undefined;
}

describe('applyModal', () => {
	it('本人の申請は同意欄つきで、表示名はフォームで聞かない', () => {
		const value = state();
		const result = applyModal(value);
		expect(result.title).toBe('入部申請');
		expect(result.components).toHaveLength(4);
		expect(result.custom_id.startsWith('act:member.submit:')).toBe(true);
		expect(result.custom_id.length).toBeLessThanOrEqual(100);
		expect(parseApplyModalState(payload(value))).toEqual(value);
		expect(customIds(result)).toEqual(['enrolled_year', 'full_name', 'student_id', 'consent']);
		expect(stringSelect(result, 'grade')).toBeUndefined();

		// 入学年度はテキストではなく選択式（今年と来年 + 過去10年）
		const year = stringSelect(result, 'enrolled_year');
		expect(year?.required).toBe(true);
		expect(year?.options).toHaveLength(12);
		expect(year?.options.every((option) => /^\d{4}$/.test(option.value))).toBe(true);
	});

	it('管理者の代理申請は学年 Select つきで、表示名はフォームで聞かない', () => {
		const value = state({ user: TARGET, mode: 'proxy' });
		const result = applyModal(value);
		expect(result.title).toBe('部員を登録');
		expect(result.components).toHaveLength(4);
		expect(parseApplyModalState(payload(value))).toEqual(value);
		expect(customIds(result)).toEqual(['enrolled_year', 'grade', 'full_name', 'student_id']);

		// 入学年度も学年も選択式。どちらも任意。
		const year = stringSelect(result, 'enrolled_year');
		expect(year?.required).toBe(false);
		expect(year?.options).toHaveLength(12);

		const grade = stringSelect(result, 'grade');
		expect(grade?.options).toHaveLength(10);
		expect(grade?.options.map((option) => option.value)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
	});

	it('入学年度の選択肢は JST の今年と来年から過去10年まで', () => {
		const options = enrolledYearOptions(new Date('2026-12-09T00:00:00Z'));
		expect(options.map((option) => option.value)).toEqual([
			'2027',
			'2026',
			'2025',
			'2024',
			'2023',
			'2022',
			'2021',
			'2020',
			'2019',
			'2018',
			'2017',
			'2016',
		]);
		expect(options[0]).toEqual({ label: '2027年', value: '2027' });

		// UTC で年をまたいでも JST の年で並べる
		expect(enrolledYearOptions(new Date('2026-12-31T16:00:00Z'))[1]?.value).toBe('2027');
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
	it('台帳も Discord も読まずに本人の申請モーダルを返す（3秒予算）', async () => {
		const { ctx, getMember, claimModalToken, restGetMember } = context();
		const reply = await memberApply.run(ctx, {});
		expect(reply.kind).toBe('modal');
		expect(getMember).not.toHaveBeenCalled();
		expect(claimModalToken).not.toHaveBeenCalled();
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
			enrolled_year: '',
			grade: '',
			full_name: '',
			student_id: '',
			consent: ' はい ',
		});
		expect(parsed.enrolled_year).toBeUndefined();
		expect(parsed.grade).toBeUndefined();
		expect(parsed.full_name).toBeUndefined();
		expect(parsed.student_id).toBeUndefined();
		expect(parsed.consent).toBe('はい');
	});

	it('選択式の入学年度・学年は文字列で届き、保存は今までどおり数値', () => {
		const parsed = memberSubmit.input.parse({
			id: payload(state({ mode: 'proxy', user: TARGET })),
			enrolled_year: '2025',
			grade: '3',
			consent: 'はい',
		});
		expect(parsed.enrolled_year).toBe(2025);
		expect(parsed.grade).toBe(3);
	});

	it('本人の申請は承認待ちを積み、表示名は Discord のニックネームから取る', async () => {
		const { ctx, claimModalToken, restGetMember } = context({
			discordMember: guildMember(ACTOR, { nick: 'OKAZU', globalName: 'おかず' }),
		});
		const result = await memberSubmit.run(ctx, {
			id: payload(state()),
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
		expect(result.summary).toContain('表示名: OKAZU');
		expect(restGetMember).toHaveBeenCalledWith('g', ACTOR);
		expect(claimModalToken).toHaveBeenCalledWith('ma_test', APPLY_MODAL_TTL_MS);
	});

	it('ニックネームが無ければグローバル表示名 → ユーザー名の順で使う', async () => {
		const named = context({ discordMember: guildMember(ACTOR, { globalName: 'おかず' }) });
		const globalName = await memberSubmit.run(named.ctx, { id: payload(state()), enrolled_year: 2024, consent: 'はい' });
		if (globalName.kind !== 'pending') throw new Error('pending を期待した');
		expect(globalName.input).toMatchObject({ display_name: 'おかず' });

		const unnamed = context({ discordMember: guildMember(ACTOR, {}) });
		const username = await memberSubmit.run(unnamed.ctx, { id: payload(state()), enrolled_year: 2024, consent: 'はい' });
		if (username.kind !== 'pending') throw new Error('pending を期待した');
		expect(username.input).toMatchObject({ display_name: 'okazu' });
	});

	it('Discord から表示名を引けなくても、本人の申請は実行者名で積む', async () => {
		const { ctx } = context({ restFails: true });
		const result = await memberSubmit.run(ctx, { id: payload(state()), enrolled_year: 2024, consent: 'はい' });
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.input).toMatchObject({ user: ACTOR, display_name: 'okazu' });
	});

	it('同意が無い本人申請は積まない', async () => {
		const { ctx, claimModalToken } = context();
		const result = await memberSubmit.run(ctx, { id: payload(state()), enrolled_year: 2024 });
		expect(result.kind).toBe('reply');
		expect(replyText(result)).toContain('同意が必要');
		expect(claimModalToken).not.toHaveBeenCalled();
	});

	it('本人申請で入学年度が無いと積まない', async () => {
		const { ctx, claimModalToken } = context();
		const result = await memberSubmit.run(ctx, { id: payload(state()), consent: 'はい' });
		expect(result.kind).toBe('reply');
		expect(replyText(result)).toContain('入学年度');
		expect(claimModalToken).not.toHaveBeenCalled();
	});

	it('期限切れのモーダルは積まない', async () => {
		const { ctx, claimModalToken } = context();
		const value = state({ issuedAt: Date.now() - APPLY_MODAL_TTL_MS - 1 });
		const result = await memberSubmit.run(ctx, {
			id: payload(value),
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
			enrolled_year: 2024,
			consent: 'はい',
		});
		expect(replyText(result)).toContain('すでに部員');
		expect(claimModalToken).not.toHaveBeenCalled();
	});

	it('管理者の代理申請は対象ユーザーの表示名で承認待ちを積む', async () => {
		const { ctx, claimModalToken, restGetMember } = context({
			isAdmin: true,
			discordMember: guildMember(TARGET, { nick: 'OKAZU' }),
		});
		const result = await memberSubmit.run(ctx, {
			id: payload(state({ user: TARGET, mode: 'proxy' })),
			enrolled_year: 2024,
			grade: 3,
		});
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.actionId).toBe(REGISTER_EXECUTE_ACTION_ID);
		expect(result.input).toMatchObject({ user: TARGET, display_name: 'OKAZU', enrolled_year: 2024, grade: 3, activate: true });
		expect(result.summary).toContain(`入部申請: <@${TARGET}>`);
		expect(result.summary).toContain(`代理申請: <@${ACTOR}>`);
		expect(restGetMember).toHaveBeenCalledWith('g', TARGET);
		expect(claimModalToken).toHaveBeenCalledWith('ma_test', APPLY_MODAL_TTL_MS);
	});

	it('代理申請で対象の表示名を引けなければ積まない', async () => {
		const { ctx, claimModalToken } = context({ isAdmin: true, restFails: true });
		const result = await memberSubmit.run(ctx, { id: payload(state({ user: TARGET, mode: 'proxy' })), enrolled_year: 2024 });
		expect(replyText(result)).toContain('表示名');
		expect(claimModalToken).not.toHaveBeenCalled();
	});

	it('代理申請でも既存部員なら更新申請として積める', async () => {
		const { ctx } = context({ isAdmin: true, existing: activeMember(TARGET) });
		const result = await memberSubmit.run(ctx, {
			id: payload(state({ user: TARGET, mode: 'proxy' })),
			enrolled_year: 2024,
		});
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.summary).toContain('部員情報の更新申請');
	});

	it('非管理者が代理申請の custom_id を送っても積まない', async () => {
		const { ctx, claimModalToken } = context({ isAdmin: false });
		const result = await memberSubmit.run(ctx, {
			id: payload(state({ user: TARGET, mode: 'proxy' })),
			enrolled_year: 2024,
		});
		expect(replyText(result)).toContain('管理者権限');
		expect(claimModalToken).not.toHaveBeenCalled();
	});
});
