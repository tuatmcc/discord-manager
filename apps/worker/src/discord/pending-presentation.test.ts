import { describe, expect, it } from 'vitest';
import { pendingKind, resolvedPendingFields, resolvedPendingTitle } from './pending-presentation';

const base = {
	summary: '入部申請: <@1>',
	fields: [
		{ label: '申請の種類', value: '入部申請' },
		{ label: '申請者', value: '<@1>' },
		{ label: '表示名', value: 'OKAZU' },
		{ label: '学年', value: '学部2年' },
	],
};

describe('承認待ちの見出しと項目', () => {
	it('申請の種類を項目から取り、無ければ見出しの前から取る', () => {
		expect(pendingKind(base)).toBe('入部申請');
		expect(pendingKind({ summary: '**登録の削除: <@1>**', fields: [] })).toBe('登録の削除');
		expect(pendingKind({ summary: '2026年度の一括進級', fields: [] })).toBeNull();
	});

	it('決着後のタイトルに何を承認・却下したかを出す', () => {
		expect(resolvedPendingTitle('approved', base)).toBe('入部申請を承認しました');
		expect(resolvedPendingTitle('denied', base)).toBe('入部申請を却下しました');
		expect(resolvedPendingTitle('expired', base)).toBe('入部申請は期限切れ');
		expect(resolvedPendingTitle('approved', { summary: 'okazu を処理する', fields: [] })).toBe('承認しました: okazu を処理する');
	});

	it('結果カードでは申請の種類を落とし、申請者と表示名を1行にまとめる', () => {
		expect(
			resolvedPendingFields({
				summary: base.summary,
				fields: base.fields,
				input: { profile: { full_name: '岡図 太郎' } },
			}),
		).toEqual([
			{ label: '申請者', value: '<@1>（OKAZU）' },
			{ label: '学年', value: '学部2年' },
		]);
	});
});
