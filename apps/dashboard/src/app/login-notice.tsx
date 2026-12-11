import type { ReactNode } from 'react';

const LOGIN_MESSAGES: Record<string, string> = {
	unconfigured: 'Discord ログインの設定（CLIENT_SECRET / SESSION_SECRET）がまだ入っていない。',
	state: 'ログインの state が一致しなかった。もう一度試してくれ。',
	forbidden: '管理できるギルド（サーバー管理または管理者）が無いため入れない。',
	scope: 'ログイン時にサーバー一覧の権限（guilds スコープ）が許可されなかった。管理できるギルドを確かめられない。',
	error: 'ログインに失敗した。',
};

const LOGIN_DETAILS: Record<string, string> = {
	client: 'Client Secret が Discord 側の値と一致していない。Developer Portal で Reset してから入れ直す必要がある。',
	code: '認可コードが無効か期限切れ。もう一度ログインし直してくれ。',
	exchange: 'Discord とのトークン交換に失敗した。時間を置いてもう一度試してくれ。',
	user: 'Discord からユーザー情報を取れなかった。',
};

/** URL の `?login=` は /auth/callback からの戻り。理由を日本語で出す。 */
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
	const base = LOGIN_MESSAGES[reason] ?? 'ログインできなかった。';
	return detail ? `${base} 原因: ${detail}` : base;
}
