import type { ReactNode } from 'react';

const LOGIN_MESSAGES: Record<string, string> = {
	unconfigured: 'Discord ログインの設定（CLIENT_SECRET / SESSION_SECRET）がまだ入っていません。',
	state: 'ログインの確認情報が一致しませんでした。もう一度お試しください。',
	forbidden: '管理できるサーバー（サーバー管理または管理者権限）がないため、ログインできません。',
	scope: 'ログイン時にサーバー一覧の権限（guilds スコープ）が許可されませんでした。管理できるサーバーを確認できません。',
	error: 'ログインに失敗しました。',
};

const LOGIN_DETAILS: Record<string, string> = {
	client: 'Client Secret が Discord 側の値と一致していません。Developer Portal で Reset してから、もう一度ログインしてください。',
	code: '認可コードが無効か、期限切れです。もう一度ログインしてください。',
	exchange: 'Discord とのトークン交換に失敗しました。時間をおいてもう一度試してください。',
	user: 'Discord からユーザー情報を取得できませんでした。',
};

/** URL の `?login=` は /auth/callback からの戻り。理由を日本語で表示する。 */
export function loginNotice(): ReactNode | null {
	const params = new URLSearchParams(location.search);
	const reason = params.get('login');
	if (!reason) return null;
	if (reason === 'scope') {
		return (
			<>
				{LOGIN_MESSAGES.scope} <a href="/auth/login?reauth=1">権限を付け直してログイン</a>
			</>
		);
	}
	const detail = LOGIN_DETAILS[params.get('reason') ?? ''];
	const base = LOGIN_MESSAGES[reason] ?? 'ログインできませんでした。';
	return detail ? `${base} 原因: ${detail}` : base;
}
