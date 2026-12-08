import { describe, expect, it } from 'vitest';
import manifest from '../commands.json';
import { getAction } from './actions/registry';
import './actions';

type ManifestCommand = {
	name: string;
	options?: { type: number; name: string }[];
};

describe('commands.json と操作層の対応', () => {
	const commands = manifest as ManifestCommand[];

	it('サブコマンドには対応する action がある', () => {
		for (const command of commands) {
			for (const option of command.options ?? []) {
				expect(getAction(`${command.name}.${option.name}`), `${command.name} ${option.name}`).toBeDefined();
			}
		}
	});

	it('コマンド名が重複していない', () => {
		const names = commands.map((command) => command.name);
		expect(new Set(names).size).toBe(names.length);
	});
});
