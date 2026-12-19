const PERMISSION_HINT = 'Bot のロールを対象のロールより上に置き、「ロールの管理」権限を付けてから再同期してください。';
const NOT_FOUND_HINT =
	'部員がサーバーにいないか、ロールが削除されています。「学年とロールの対応」を確認し、部員一覧の「Discord と同期」で直してください。';

function failureDetail(status: number | undefined, message: string): string {
	if (status === 403) return `${message}（${PERMISSION_HINT}）`;
	if (status === 404) return `${message}（${NOT_FOUND_HINT}）`;
	return message;
}

export function roleFailureDetail(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	const status = (error as { status?: number }).status;
	return failureDetail(status, message);
}
