import { describe, expect, it } from 'vitest';
import { failureReply, failureText, unansweredReply } from './failure';

describe('unansweredReply', () => {
	it('失敗した assistant エントリの errorMessage を理由に添える', () => {
		const failure = unansweredReply('model_error', [
			{ kind: 'pi.user' },
			{ kind: 'pi.assistant', errorMessage: 'AiError: Model @cf/example is not available on the Workers Free plan' },
		]);

		expect(failure.errorMessage).toBe('AiError: Model @cf/example is not available on the Workers Free plan');
		expect(failure.text).toBe(
			'応答を生成できませんでした（model_error）。\nAiError: Model @cf/example is not available on the Workers Free plan',
		);
	});

	it('モデルメッセージ側の errorMessage も読む', () => {
		const failure = unansweredReply('model_error', [
			{ kind: 'pi.assistant', model: [{ role: 'assistant', errorMessage: 'AiError: 403 auth' }] },
		]);

		expect(failure.errorMessage).toBe('AiError: 403 auth');
	});

	it('errorMessage が無ければ理由だけを返す', () => {
		const failure = unansweredReply('aborted', [{ kind: 'pi.assistant', model: [{ role: 'assistant' }] }]);

		expect(failure.errorMessage).toBeUndefined();
		expect(failure.text).toBe('応答を生成できませんでした（aborted）。');
	});

	it('messages が想定外の形でも例外を投げない', () => {
		for (const messages of [undefined, null, 'broken', 42, {}, [{ kind: 'pi.assistant', model: 'broken' }]]) {
			const failure = unansweredReply('model_error', messages);

			expect(failure.errorMessage).toBeUndefined();
			expect(failure.text).toBe('応答を生成できませんでした（model_error）。');
		}
	});
});

describe('failureReply / failureText', () => {
	it('例外のメッセージを理由に添える', () => {
		const failure = failureReply('model_error', failureText(new Error('set model failed')));

		expect(failure.errorMessage).toBe('set model failed');
		expect(failure.text).toBe('応答を生成できませんでした（model_error）。\nset model failed');
	});

	it('例外でない値や空のメッセージは理由だけにする', () => {
		expect(failureText(undefined)).toBeUndefined();
		expect(failureText(new Error('   '))).toBeUndefined();
		expect(failureReply('model_error', undefined).text).toBe('応答を生成できませんでした（model_error）。');
	});
});
