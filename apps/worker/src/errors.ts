import { DiscordApiError } from './discord/rest';

/**
 * エラーを「外に出してよい文言」に変換する。
 *
 * スタックや内部 ID は出さない。原因が分かる粒度だけ残す。
 * 詳細は呼び出し側でログに残すこと。
 */
export function describeError(error: unknown): string {
	if (error instanceof DiscordApiError) {
		return `Discord API がエラーを返した（${error.status}）。時間をおいてもう一度試してくれ。`;
	}
	if (error instanceof Error) {
		// 自分たちで投げたメッセージは利用者向けに書いてある前提。ただし長すぎるものは切る。
		const message = error.message.trim();
		return message.length > 0 && message.length <= 200 ? message : '処理に失敗した。もう一度試してくれ。';
	}
	return '処理に失敗した。もう一度試してくれ。';
}

/** ログ用。スタックは残すが、外には出さない。 */
export function logError(scope: string, error: unknown, extra: Record<string, unknown> = {}): void {
	console.error(scope, {
		...extra,
		error: error instanceof Error ? error.message : String(error),
		stack: error instanceof Error ? error.stack : undefined,
	});
}
