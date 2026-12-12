import { DiscordApiError } from './rest';

/**
 * エラーを外に出してよい文言に変換する（スタックや内部 ID は含めない）。
 */
export function describeError(error: unknown): string {
	if (error instanceof DiscordApiError) {
		return `Discord API がエラーを返しました（${error.status}）。時間をおいてもう一度試してください。`;
	}
	if (error instanceof Error) {
		const message = error.message.trim();
		return message.length > 0 && message.length <= 200 ? message : '処理に失敗しました。もう一度試してください。';
	}
	return '処理に失敗しました。もう一度試してください。';
}

export function logError(scope: string, error: unknown, extra: Record<string, unknown> = {}): void {
	console.error(scope, {
		...extra,
		error: error instanceof Error ? error.message : String(error),
		stack: error instanceof Error ? error.stack : undefined,
	});
}
