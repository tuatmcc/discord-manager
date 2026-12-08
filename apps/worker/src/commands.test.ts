import { describe, expect, it } from 'vitest';
import manifest from '../commands.json';
import './actions';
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

/** コマンド定義と操作層のズレを検出する。manifest が options を宣言し忘れると
 *  実行時に「expected string, received undefined」になるので、ここで固定する。 */
function shapeKeys(schema: unknown): string[] {
	const maybe = schema as { shape?: Record<string, unknown> };
	return maybe.shape ? Object.keys(maybe.shape) : [];
}

describe('commands.json と操作層の対応', () => {
	const commands = manifest as ManifestCommand[];

	it('サブコマンドには対応する action がある', () => {
		for (const command of commands) {
			for (const option of command.options ?? []) {
				expect(getAction(`${command.name}.${option.name}`), `${command.name} ${option.name}`).toBeDefined();
			}
		}
	});

	it('action が要求する入力は、コマンドの options として宣言されている', () => {
		for (const command of commands) {
			for (const option of command.options ?? []) {
				const action = getAction(`${command.name}.${option.name}`);
				if (!action) continue;
				const declared = new Set((option.options ?? []).map((child) => child.name));
				for (const key of shapeKeys(action.input)) {
					expect(declared.has(key), `${command.name} ${option.name}: option "${key}" が commands.json に無い`).toBe(true);
				}
			}
		}
	});

	it('member.register は user / display_name を宣言している', () => {
		const member = commands.find((command) => command.name === 'member');
		const register = member?.options?.find((option) => option.name === 'register');
		const names = new Set((register?.options ?? []).map((option) => option.name));
		expect(names.has('user')).toBe(true);
		expect(names.has('display_name')).toBe(true);
		// zod スキーマ側の必須キーと一致していること
		expect(shapeKeys(getAction('member.register')?.input).sort()).toEqual(
			['activate', 'display_name', 'enrolled_year', 'full_name', 'grade', 'student_id', 'user'].sort(),
		);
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
				for (const child of option.options ?? []) check(child.name);
			}
		}
	});

	it('コマンド名が重複していない', () => {
		const names = commands.map((command) => command.name);
		expect(new Set(names).size).toBe(names.length);
	});
});
