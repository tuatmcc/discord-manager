import { describe, expect, it } from 'vitest';
import { InteractionSchema, type Interaction } from '../discord/protocol';
import { encodeComponentId, resolveInteraction } from './resolve';

function interaction(partial: Record<string, unknown>): Interaction {
	return InteractionSchema.parse({
		id: '1',
		application_id: '2',
		token: 't',
		guild_id: 'g',
		member: { user: { id: 'u', username: 'okazu' } },
		...partial,
	});
}

describe('resolveInteraction', () => {
	it('サブコマンドを action id に変換する', () => {
		const resolved = resolveInteraction(
			interaction({
				type: 2,
				data: { name: 'member', options: [{ type: 1, name: 'whoami', options: [] }] },
			}),
		);
		expect(resolved).toEqual({ kind: 'action', actionId: 'member.whoami', input: {} });
	});

	it('オプション値を input に平坦化する', () => {
		const resolved = resolveInteraction(
			interaction({
				type: 2,
				data: { name: 'member', options: [{ type: 1, name: 'list', options: [{ type: 4, name: 'grade', value: '2' }] }] },
			}),
		);
		expect(resolved).toEqual({ kind: 'action', actionId: 'member.list', input: { grade: '2' } });
	});

	it('承認ボタンを pending に解決する', () => {
		const resolved = resolveInteraction(interaction({ type: 3, data: { custom_id: encodeComponentId('pending.approve', 'pa_123') } }));
		expect(resolved).toEqual({ kind: 'pending', verb: 'approve', pendingId: 'pa_123' });
	});

	it('未知の custom_id は落とす', () => {
		expect(() => resolveInteraction(interaction({ type: 3, data: { custom_id: 'unknown' } }))).toThrow(/未知の custom_id/);
	});
});
