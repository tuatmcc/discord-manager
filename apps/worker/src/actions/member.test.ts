import { describe, expect, it, vi } from 'vitest';
import { ComponentType } from 'discord-api-types/v10';
import type { APILabelComponent, APIStringSelectComponent } from 'discord-api-types/v10';
import type { GuildAgentApi } from '../agent/api';
import type { MemberView, NewMember } from '../agent/types';
import type { DiscordRest } from '../discord/rest';
import { plainText } from '../discord/components';
import type { ActionContext, ActionResult } from './types';
import {
	memberRegister,
	memberRegisterSubmit,
	parseRegisterModalState,
	registerModal,
	REGISTER_MODAL_TTL_MS,
	type RegisterModalState,
} from './member';

const TARGET = '111111111111111111';

function replyText(result: ActionResult): string {
	if (result.kind !== 'reply') throw new Error('reply を期待した');
	return plainText(result.components);
}

function context(options: { claimed?: boolean; syncError?: Error } = {}) {
	const claimModalToken = vi.fn(async () => options.claimed ?? true);
	const upsertMember = vi.fn(async (input: NewMember): Promise<MemberView> => ({
		discordId: input.discordId,
		displayName: input.displayName,
		status: input.status ?? 'pending',
		enrolledYear: input.enrolledYear ?? null,
		gradeOverride: input.gradeOverride ?? null,
		joinedAt: 1,
		approvedAt: null,
		leftAt: null,
		consentAt: input.consentAt ?? null,
		source: input.source ?? null,
		updatedAt: 1,
		grade: input.gradeOverride ?? 2,
		gradeSource: input.gradeOverride === undefined ? 'derived' : 'override',
	}));
	const syncMemberRoles = vi.fn(async () => {
		if (options.syncError) throw options.syncError;
		return { queued: 1 };
	});
	const ledger = { claimModalToken, upsertMember, syncMemberRoles } as unknown as GuildAgentApi;
	const ctx: ActionContext = {
		env: {} as Env,
		guildId: 'g',
		actor: { id: 'admin', name: 'admin', isAdmin: true },
		ledger,
		rest: {} as DiscordRest,
		approval: null,
	};
	return { ctx, claimModalToken, upsertMember, syncMemberRoles };
}

function state(overrides: Partial<RegisterModalState> = {}): RegisterModalState {
	return { user: TARGET, activate: true, issuedAt: Date.now(), nonce: 'mr_test', ...overrides };
}

function payload(value: RegisterModalState): string {
	return [value.user, value.issuedAt, value.nonce, value.activate ? '1' : '0'].join(':');
}

describe('registerModal', () => {
	it('5項目に収め、学年は 1〜10 の任意 String Select にする', () => {
		const result = registerModal(state());
		expect(result.title.length).toBeLessThanOrEqual(45);
		expect(result.components).toHaveLength(5);

		const gradeLabel = result.components.find(
			(component): component is APILabelComponent =>
				component.type === ComponentType.Label && 'component' in component && component.component.custom_id === 'grade',
		);
		expect(gradeLabel).toBeDefined();
		const grade = gradeLabel?.component as APIStringSelectComponent;
		expect(grade.type).toBe(ComponentType.StringSelect);
		expect(grade.required).toBe(false);
		expect(grade.options).toHaveLength(10);
		expect(grade.options.map((option) => option.value)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
		// 未指定なら入学年度からの導出を維持するため、既定値は置かない
		expect(grade.options.some((option) => option.default === true)).toBe(false);
	});

	it('custom_id は 100 字以内で、対象ユーザーと activate を往復できる', () => {
		const value = state({ activate: false });
		const customId = registerModal(value).custom_id;
		expect(customId.length).toBeLessThanOrEqual(100);
		expect(customId.startsWith('act:member.register.submit:')).toBe(true);
		expect(parseRegisterModalState(payload(value))).toEqual(value);
	});

	it('壊れた custom_id は拒否する', () => {
		expect(parseRegisterModalState('')).toBeNull();
		expect(parseRegisterModalState('user:1:nonce:1')).toBeNull();
		expect(parseRegisterModalState(`${TARGET}:x:nonce:1`)).toBeNull();
		expect(parseRegisterModalState(`${TARGET}:1:nonce:2`)).toBeNull();
	});
});

describe('member.register', () => {
	it('台帳を読まずにモーダルを返す（3秒予算）', async () => {
		const { ctx, claimModalToken, upsertMember } = context();
		const reply = await memberRegister.run(ctx, { user: TARGET, activate: true });
		expect(reply.kind).toBe('modal');
		expect(claimModalToken).not.toHaveBeenCalled();
		expect(upsertMember).not.toHaveBeenCalled();
	});
});

describe('member.register.submit', () => {
	it('任意項目の空欄は未入力として扱う', () => {
		const parsed = memberRegisterSubmit.input.parse({
			id: payload(state()),
			display_name: ' OKAZU ',
			enrolled_year: '',
			grade: '',
			full_name: '',
			student_id: '',
		});
		expect(parsed.display_name).toBe('OKAZU');
		expect(parsed.enrolled_year).toBeUndefined();
		expect(parsed.grade).toBeUndefined();
		expect(parsed.full_name).toBeUndefined();
		expect(parsed.student_id).toBeUndefined();
	});

	it('成功したら結果を返し、ロール付与キューを積む', async () => {
		const { ctx, claimModalToken, upsertMember, syncMemberRoles } = context();
		const reply = await memberRegisterSubmit.run(ctx, {
			id: payload(state()),
			display_name: 'OKAZU',
			enrolled_year: 2024,
			grade: 3,
			full_name: '岡図 太郎',
			student_id: '1234567',
		});
		expect(replyText(reply)).toContain('登録した。');
		expect(replyText(reply)).toContain('学年ロール: 1 件をキューに積んだ。');
		expect(claimModalToken).toHaveBeenCalledWith('mr_test', REGISTER_MODAL_TTL_MS);
		expect(upsertMember).toHaveBeenCalledWith(
			expect.objectContaining({
				discordId: TARGET,
				displayName: 'OKAZU',
				enrolledYear: 2024,
				gradeOverride: 3,
				status: 'active',
				profile: { full_name: '岡図 太郎', student_id: '1234567' },
			}),
		);
		expect(syncMemberRoles).toHaveBeenCalledWith(TARGET);
	});

	it('期限切れのモーダルは登録しない', async () => {
		const { ctx, claimModalToken, upsertMember } = context();
		const value = state({ issuedAt: Date.now() - REGISTER_MODAL_TTL_MS - 1 });
		const reply = await memberRegisterSubmit.run(ctx, { id: payload(value), display_name: 'OKAZU' });
		expect(replyText(reply)).toContain('期限切れ');
		expect(claimModalToken).not.toHaveBeenCalled();
		expect(upsertMember).not.toHaveBeenCalled();
	});

	it('同じフォームの二重送信は登録しない', async () => {
		const { ctx, claimModalToken, upsertMember } = context({ claimed: false });
		const reply = await memberRegisterSubmit.run(ctx, { id: payload(state()), display_name: 'OKAZU' });
		expect(replyText(reply)).toContain('すでに送信済み');
		expect(claimModalToken).toHaveBeenCalledTimes(1);
		expect(upsertMember).not.toHaveBeenCalled();
	});
});
