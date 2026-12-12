import { describe, expect, it } from 'vitest';
import { describeError } from './errors';
import { DiscordApiError } from './rest';

describe('describeError', () => {
	it('Discord API のエラーは内部の本文やパスを出さない', () => {
		const message = describeError(new DiscordApiError(403, '/guilds/1/members/2', '{"message":"Missing Access","token":"secret"}'));
		expect(message).toContain('Discord API');
		expect(message).toContain('403');
		expect(message).not.toContain('Missing Access');
		expect(message).not.toContain('/guilds/');
		expect(message).not.toContain('secret');
	});

	it('自分たちのエラーはそのまま（長すぎなければ）出す', () => {
		expect(describeError(new Error('学年 8 は使用できません（学部1〜4・修士1〜2・OB・OG から選んでください）'))).toContain(
			'学年 8 は使用できません',
		);
	});

	it('長すぎるメッセージは丸める', () => {
		const message = describeError(new Error('x'.repeat(500)));
		expect(message).toBe('処理に失敗しました。もう一度試してください。');
	});

	it('Error 以外でも落ちない', () => {
		expect(describeError('boom')).toBe('処理に失敗しました。もう一度試してください。');
	});
});
