import { describe, expect, it } from 'vitest';
import type { MemberDetail } from './types';
import { memberDetailsToCsv, memberExportFilename } from './member-export';

const member: MemberDetail['member'] = {
	discordId: '111111111111111111',
	displayName: '山田 "太郎", テスト',
	username: 'yamada',
	status: 'active',
	grade: 3,
	joinedAt: Date.UTC(2026, 0, 2, 3, 4),
	approvedAt: Date.UTC(2026, 0, 1, 15, 0),
	leftAt: null,
	consentAt: 1,
	source: 'command',
	updatedAt: 1,
};

const detail: MemberDetail = {
	member,
	profile: {
		full_name: '山田 太郎',
		furigana: 'ヤマダ タロウ',
		gender: '男性',
		department: '知能情報システム工学科(A科)',
		student_id: 'T0000001',
		email: 'yamada@example.invalid',
		emergency_phone: '090-0000-0000',
		insurance: '有',
		note: '一行目\n二行目',
	},
	history: [],
};

describe('memberDetailsToCsv', () => {
	it('ヘッダーと登録情報・個人情報を CSV にする', () => {
		const csv = memberDetailsToCsv([detail]);
		const lines = csv.split('\r\n');
		expect(lines[0]).toBe(
			'Discord ID,表示名,ユーザー名,状態,学年,本名,ふりがな,性別,学科,学籍番号,メール,緊急連絡先,保険,その他,参加日,承認日,脱退日',
		);
		expect(lines[1]).toBe(
			[
				'111111111111111111',
				'"山田 ""太郎"", テスト"',
				'yamada',
				'在籍',
				'学部3年',
				'山田 太郎',
				'ヤマダ タロウ',
				'男性',
				'知能情報システム工学科(A科)',
				'T0000001',
				'yamada@example.invalid',
				'090-0000-0000',
				'有',
				'"一行目\n二行目"',
				'2026-01-02 12:04',
				'2026-01-02 00:00',
				'',
			].join(','),
		);
		expect(lines[2]).toBe('');
	});

	it('未登録の項目と日時は空欄にし、学年不明・状態を日本語で出す', () => {
		const csv = memberDetailsToCsv([
			{
				member: {
					...member,
					displayName: '山田太郎',
					username: null,
					status: 'left',
					grade: null,
					joinedAt: null,
					approvedAt: null,
					leftAt: 1,
				},
				profile: {},
				history: [],
			},
		]);
		const cells = csv.split('\r\n')[1]?.split(',');
		expect(cells?.slice(0, 6)).toEqual(['111111111111111111', '山田太郎', '', '脱退', '学年不明', '']);
		expect(cells?.slice(-3)).toEqual(['', '', '1970-01-01 09:00']);
	});

	it('複数人を渡された順に並べる', () => {
		const csv = memberDetailsToCsv([
			detail,
			{ member: { ...member, discordId: '222222222222222222', displayName: '佐藤' }, profile: {}, history: [] },
		]);
		expect(
			csv
				.split('\r\n')
				.slice(1, 3)
				.map((line) => line.split(',')[0]),
		).toEqual(['111111111111111111', '222222222222222222']);
	});
});

describe('memberExportFilename', () => {
	it('JST の日時でファイル名を作る', () => {
		expect(memberExportFilename(Date.UTC(2026, 11, 22, 15, 4, 5))).toBe('members-20261223-000405.csv');
	});
});
