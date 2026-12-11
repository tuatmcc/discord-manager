import { DiscordApiError } from './discord/rest';

/**
 * エラーを外に出してよい文言に変換する（スタックや内部 ID は含めない）。
 */
export function describeError(error: unknown): string {
	if (error instanceof DiscordApiError) {
		return `Discord API がエラーを返した（${error.status}）。時間をおいてもう一度試してくれ。`;
	}
	if (error instanceof Error) {
		const message = error.message.trim();
		return message.length > 0 && message.length <= 200 ? message : '処理に失敗した。もう一度試してくれ。';
	}
	return '処理に失敗した。もう一度試してくれ。';
}

export function logError(scope: string, error: unknown, extra: Record<string, unknown> = {}): void {
	console.error(scope, {
		...extra,
		error: error instanceof Error ? error.message : String(error),
		stack: error instanceof Error ? error.stack : undefined,
	});
}
