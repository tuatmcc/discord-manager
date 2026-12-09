import { describe, expect, it } from 'vitest';
import { ButtonStyle, ComponentType } from 'discord-api-types/v10';
import { detailView, section } from './views';
import { text, textButton, v2Message } from './components';

type Node = { type: number; components?: Node[]; accessory?: unknown };

function walk(nodes: Node[], visit: (node: Node, parent: Node | null) => void, parent: Node | null = null): void {
	for (const node of nodes) {
		visit(node, parent);
		if (node.components) walk(node.components, visit, node);
	}
}

describe('detailView', () => {
	const view = detailView({
		title: '登録のリセット: <@1>',
		fields: [
			{ label: '対象', value: '<@1>' },
			{ label: '個人情報', value: '9 項目' },
		],
		footer: '元に戻せない。',
		buttons: [
			textButton('act:pending.approve:pa_1', '承認', ButtonStyle.Success),
			textButton('act:pending.deny:pa_1', '却下', ButtonStyle.Danger),
		],
	});

	it('Container の中にボタン（ActionRow）を置く', () => {
		expect(view).toHaveLength(1);
		expect(view[0]?.type).toBe(ComponentType.Container);
		const containers = view[0] as Node;
		const rows = (containers.components ?? []).filter((child) => child.type === ComponentType.ActionRow);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.components?.map((button) => (button as { label?: string }).label)).toEqual(['承認', '却下']);
	});

	it('Section は accessory 付きでしか出さない（無いと Discord が 400 にする）', () => {
		walk(view as Node[], (node) => {
			if (node.type === ComponentType.Section) expect(node.accessory).toBeDefined();
		});
		// 項目は TextDisplay で積む（Section を使わない）
		walk(view as Node[], (node) => expect(node.type).not.toBe(ComponentType.Section));
	});

	it('項目・補足の本文が入る', () => {
		const texts: string[] = [];
		walk(view as Node[], (node) => {
			const content = (node as { content?: string }).content;
			if (typeof content === 'string') texts.push(content);
		});
		expect(texts.join('\n')).toContain('**対象**\n<@1>');
		expect(texts.join('\n')).toContain('**個人情報**\n9 項目');
		expect(texts.join('\n')).toContain('元に戻せない。');
	});

	it('強調は ⚠️ を付ける', () => {
		const marked = detailView({ title: 't', fields: [{ label: '学年', value: '学部4年', emphasis: true }] });
		const texts: string[] = [];
		walk(marked as Node[], (node) => {
			const content = (node as { content?: string }).content;
			if (typeof content === 'string') texts.push(content);
		});
		expect(texts.join('\n')).toContain('⚠️ **学部4年**');
	});

	it('メッセージは Components v2 で組む', () => {
		const message = v2Message(view);
		expect(message.flags).toBe(1 << 15);
		expect(message.components).toHaveLength(1);
	});
});

describe('section', () => {
	it('accessory を必ず含める', () => {
		const accessory = textButton('act:x:1', '押す', ButtonStyle.Secondary);
		expect(section([text('本文')], accessory)).toEqual({
			type: ComponentType.Section,
			components: [text('本文')],
			accessory,
		});
	});
});
