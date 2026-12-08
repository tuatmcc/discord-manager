import { describe, expect, it } from 'vitest';
import {
	actionRow,
	container,
	plainText,
	separator,
	text,
	textButton,
	v2Message,
	MAX_COMPONENTS_PER_MESSAGE,
	MAX_TEXT_LENGTH,
} from './components';

describe('v2Message', () => {
	it('IS_COMPONENTS_V2 と ephemeral を flags に立てる', () => {
		const message = v2Message([container([text('hello')])], { ephemeral: true });
		expect(message.flags).toBe((1 << 15) | (1 << 6));
		expect(message.components[0]).toMatchObject({ type: 17, components: [{ type: 10, content: 'hello' }] });
	});

	it('4000文字を超える Text Display を送信前に落とす', () => {
		expect(() => v2Message([container([text('a'.repeat(MAX_TEXT_LENGTH + 1))])])).toThrow(/exceeds/);
	});

	it('plainText は Text Display を連結する（v2 を送れないときのフォールバック）', () => {
		expect(plainText([container([text('1行目'), separator(), actionRow([textButton('act:x:1', 'b')]), text('2行目')])])).toBe(
			'1行目\n\n2行目',
		);
	});

	it('40 コンポーネントを超えたら落とす', () => {
		const components = Array.from({ length: MAX_COMPONENTS_PER_MESSAGE + 1 }, () => text('x'));
		expect(() => v2Message(components)).toThrow(/more than/);
	});

	it('Action Row のボタンは5個まで', () => {
		const buttons = Array.from({ length: 6 }, (_, i) => textButton(`act:x:${i}`, `b${i}`));
		expect(() => v2Message([container([actionRow(buttons)])])).toThrow(/at most 5/);
	});
});
