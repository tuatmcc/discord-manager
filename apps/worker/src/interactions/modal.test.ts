import { describe, expect, it } from 'vitest';
import { ComponentType } from 'discord-api-types/v10';
import type { APIModalSubmitInteraction } from 'discord-api-types/v10';
import { modalValues } from './modal';

function submission(components: unknown[]): APIModalSubmitInteraction {
	return {
		id: '1',
		application_id: '2',
		token: 't',
		type: 5,
		data: { custom_id: 'act:test.submit:', components },
	} as unknown as APIModalSubmitInteraction;
}

describe('modalValues', () => {
	it('Label の中の Text Input と String Select を開く', () => {
		const values = modalValues(
			submission([
				{
					type: ComponentType.Label,
					component: { type: ComponentType.TextInput, custom_id: 'display_name', value: 'OKAZU' },
				},
				{
					type: ComponentType.Label,
					component: { type: ComponentType.StringSelect, custom_id: 'grade', values: ['3'] },
				},
			]),
		);
		expect(values).toEqual({ display_name: 'OKAZU', grade: '3' });
	});

	it('従来の Action Row / Text Input も読める', () => {
		const values = modalValues(
			submission([
				{
					type: ComponentType.ActionRow,
					components: [{ type: ComponentType.TextInput, custom_id: 'full_name', value: '岡図' }],
				},
			]),
		);
		expect(values).toEqual({ full_name: '岡図' });
	});

	it('未選択の String Select は空文字にする', () => {
		const values = modalValues(
			submission([{ type: ComponentType.Label, component: { type: ComponentType.StringSelect, custom_id: 'grade', values: [] } }]),
		);
		expect(values).toEqual({ grade: '' });
	});
});
