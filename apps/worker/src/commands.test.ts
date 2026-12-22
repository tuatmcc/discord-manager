import { describe, expect, it } from 'vitest';
import manifest from '../commands.json';
import './actions';
import { buildDiscordCommands } from './actions/discord-commands';
import { getAction } from './actions/registry';

type ManifestOption = {
	type: number;
	name: string;
	required?: boolean;
	options?: ManifestOption[];
};

type ManifestCommand = {
	name: string;
	options?: ManifestOption[];
};

function subcommands(command: ManifestCommand): { id: string; option: ManifestOption }[] {
	const result: { id: string; option: ManifestOption }[] = [];
	for (const option of command.options ?? []) {
		if (option.type === 1) {
			result.push({ id: `${command.name}.${option.name}`, option });
		} else if (option.type === 2) {
			for (const child of option.options ?? []) {
				if (child.type !== 1) continue;
				result.push({ id: `${command.name}.${option.name}.${child.name}`, option: child });
			}
		}
	}
	return result;
}

function shapeKeys(schema: unknown): string[] {
	const maybe = schema as { shape?: Record<string, unknown> };
	return maybe.shape ? Object.keys(maybe.shape) : [];
}

describe('commands.json と操作層の対応', () => {
	const commands = manifest as ManifestCommand[];

	it('commands.json は registry から生成された内容と一致する（手書きしない）', () => {
		expect(manifest).toEqual(buildDiscordCommands());
	});

	it('サブコマンドには対応する action がある', () => {
		for (const command of commands) {
			for (const { id } of subcommands(command)) {
				expect(getAction(id), id).toBeDefined();
			}
		}
	});

	it('action が要求する入力は、コマンドの options として宣言されている', () => {
		for (const command of commands) {
			for (const { id, option } of subcommands(command)) {
				const action = getAction(id);
				if (!action) continue;
				const declared = new Set((option.options ?? []).map((child) => child.name));
				for (const key of shapeKeys(action.input)) {
					expect(declared.has(key), `${id}: option "${key}" が commands.json に無い`).toBe(true);
				}
			}
		}
	});

	it('member.apply は引数を取らない（Web フォームの URL を返すだけ）', () => {
		const member = commands.find((command) => command.name === 'member');
		const apply = member?.options?.find((option) => option.name === 'apply');
		expect(apply?.options ?? []).toEqual([]);
		expect(shapeKeys(getAction('member.apply')?.input).sort()).toEqual([]);
	});

	it('member.register はコマンドから削除されている', () => {
		const member = commands.find((command) => command.name === 'member');
		expect(member?.options?.some((option) => option.name === 'register')).toBe(false);
		expect(getAction('member.register')).toBeUndefined();
	});

	it('部員一覧・承認待ち一覧・ロールのずれ確認はコマンドに無い（MCP の action としてはある）', () => {
		const member = commands.find((command) => command.name === 'member');
		const names = (member?.options ?? []).map((option) => option.name);
		expect(names).not.toContain('list');
		expect(names).not.toContain('pending');
		expect(names).not.toContain('roles');
		for (const id of ['member.list', 'member.pending', 'gradeRole.check']) {
			expect(getAction(id)?.surfaces?.discord, id).not.toBe(true);
			expect(getAction(id)?.surfaces?.mcp, id).toBe(true);
		}
	});

	it('承認待ちの承認・却下・通知再送はコマンドに無い（MCP の action としてはある）', () => {
		for (const id of ['pending.approve', 'pending.deny', 'pending.notify']) {
			expect(getAction(id), id).toBeDefined();
			expect(getAction(id)?.surfaces?.discord, id).not.toBe(true);
			expect(getAction(id)?.surfaces?.mcp, id).toBe(true);
		}
	});

	it('学年ロールの登録・解除はコマンドに無い（ダッシュボードの操作は action にある）', () => {
		expect(getAction('gradeRole.set')).toBeDefined();
		expect(getAction('gradeRole.clear')).toBeDefined();
		expect(getAction('gradeRole.show')).toBeUndefined();
	});

	it('部員一覧の CSV エクスポートはダッシュボード専用で Discord にも MCP にも公開しない', () => {
		expect(getAction('member.exportCsv')).toBeDefined();
		expect(getAction('member.exportCsv')?.surfaces?.discord).not.toBe(true);
		expect(getAction('member.exportCsv')?.surfaces?.mcp).not.toBe(true);
	});

	it('単発・一括のロール管理 action はまだ Discord コマンドにも MCP にも公開しない', () => {
		for (const id of ['role.list', 'member.role.list', 'member.role.grant', 'member.role.bulkGrant', 'member.role.revoke']) {
			expect(getAction(id), id).toBeDefined();
			expect(getAction(id)?.surfaces?.discord, id).not.toBe(true);
			expect(getAction(id)?.surfaces?.mcp, id).not.toBe(true);
		}
	});

	it('学年の変更はコマンドに無い（dashboard の部員詳細から action を呼ぶ）', () => {
		const member = commands.find((command) => command.name === 'member');
		const names = (member?.options ?? []).map((option) => option.name);
		expect(names).not.toContain('grade');
		expect(names).not.toContain('leave');
		expect(getAction('member.grade')).toBeDefined();
	});

	it('sync_roles はコマンドに無い（全員の再同期はダッシュボードから追加する）', () => {
		const member = commands.find((command) => command.name === 'member');
		expect(member?.options?.some((option) => option.name === 'sync_roles')).toBe(false);
		expect(getAction('member.sync_roles')).toBeUndefined();
	});

	it('year コマンドは無い（年度の操作は dashboard から action を呼ぶ）', () => {
		expect(commands.map((command) => command.name)).not.toContain('year');
		expect(getAction('year.rollover')).toBeDefined();
	});

	it('コマンド名とオプション名は Discord の制約（小文字・32文字以内）を満たす', () => {
		const check = (name: string) => {
			expect(name.length).toBeLessThanOrEqual(32);
			expect(name).toMatch(/^[-_\p{Ll}\p{N}]{1,32}$/u);
		};
		for (const command of commands) {
			check(command.name);
			for (const option of command.options ?? []) {
				check(option.name);
				for (const child of option.options ?? []) {
					check(child.name);
					for (const leaf of child.options ?? []) check(leaf.name);
				}
			}
		}
	});

	it('コマンド名が重複していない', () => {
		const names = commands.map((command) => command.name);
		expect(new Set(names).size).toBe(names.length);
	});
});
