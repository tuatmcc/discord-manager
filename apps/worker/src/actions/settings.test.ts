import { beforeEach, describe, expect, it } from 'vitest';
import type { GuildAgentApi } from '../agent/api';
import * as ledger from '../agent/ledger';
import { migrate, type SqlDatabase } from '../agent/sql';
import { testDatabase } from '../agent/test-db';
import { plainText } from '../discord/components';
import type { DiscordRest } from '../discord/rest';
import { gradeRoleClear, gradeRoleSet } from './settings';
import type { ActionContext, ActionResult } from './types';

const ROLE_A = '123456789012345678';
const ROLE_B = '987654321098765432';

let db: SqlDatabase & { close(): void };

beforeEach(() => {
	db = testDatabase();
	migrate(db);
});

function replyText(result: ActionResult): string {
	if (result.kind !== 'reply') throw new Error('reply を期待した');
	return plainText(result.components);
}

function context(): ActionContext {
	const setGradeRole = async (grade: number, roleId: string) => ledger.setGradeRole(db, grade, roleId);
	const clearGradeRole = async (grade: number) => {
		ledger.clearGradeRole(db, grade);
		return ledger.readSettings(db);
	};
	return {
		env: {} as Env,
		guildId: 'g',
		actor: { id: 'admin', name: 'admin', isAdmin: true },
		ledger: { setGradeRole, clearGradeRole } as unknown as GuildAgentApi,
		rest: {} as DiscordRest,
		approval: null,
	};
}

describe('member.roles.set', () => {
	it('別の学年が使っているロールは設定せず、相手の学年を返す', async () => {
		await gradeRoleSet.run(context(), { grade: 2, roleId: ROLE_A });

		const reply = await gradeRoleSet.run(context(), { grade: 3, roleId: ROLE_A });

		expect(replyText(reply)).toContain('学部2年');
		expect(replyText(reply)).toContain('先にそちらを外してくれ');
		expect(ledger.readSettings(db).gradeRoleIds).toEqual({ 2: ROLE_A });
	});

	it('別のロールなら設定する', async () => {
		await gradeRoleSet.run(context(), { grade: 2, roleId: ROLE_A });

		const reply = await gradeRoleSet.run(context(), { grade: 3, roleId: ROLE_B });

		expect(replyText(reply)).toContain('学部3年');
		expect(ledger.readSettings(db).gradeRoleIds).toEqual({ 2: ROLE_A, 3: ROLE_B });
	});

	it('台帳に残った使わない学年が相手でも、落ちずに学年7として返す', async () => {
		ledger.writeSetting(db, 'grade.role.7', ROLE_A);

		const reply = await gradeRoleSet.run(context(), { grade: 2, roleId: ROLE_A });

		expect(replyText(reply)).toContain('学年7');
		expect(replyText(reply)).toContain('先にそちらを外してくれ');
		expect(ledger.readSettings(db).gradeRoleIds).toEqual({ 7: ROLE_A });
	});
});

describe('member.roles.clear', () => {
	it('台帳に残った使わない学年の対応も消せる', async () => {
		ledger.writeSetting(db, 'grade.role.7', ROLE_A);

		const reply = await gradeRoleClear.run(context(), { grade: 7 });

		expect(replyText(reply)).toContain('学年7');
		expect(ledger.readSettings(db).gradeRoleIds).toEqual({});
	});
});
