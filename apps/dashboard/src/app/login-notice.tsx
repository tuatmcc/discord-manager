import type { ReactNode } from 'react';

const LOGIN_MESSAGES: Record<string, string> = {
	unconfigured: 'Discord ログインの設定（CLIENT_SECRET / SESSION_SECRET）がまだ入っていません。',
	state: 'ログインの確認情報が一致しませんでした。もう一度お試しください。',
	forbidden: 'このサーバーの管理権限（サーバー管理または管理者権限）がないため、ログインできません。',
	error: 'ログインに失敗しました。',
};

const LOGIN_DETAILS: Record<string, string> = {
	client: 'Client Secret が Discord 側の値と一致していません。Developer Portal で Reset してから、もう一度ログインしてください。',
	code: '認可コードが無効か、期限切れです。もう一度ログインしてください。',
	exchange: 'Discord とのトークン交換に失敗しました。時間をおいてもう一度試してください。',
	user: 'Discord からユーザー情報を取得できませんでした。',
	member: 'Discord サーバーでの参加確認に失敗しました。bot の接続状態を確認してください。',
	guilds: 'Discord サーバーの権限を確認できませんでした。bot の権限か接続状態を確認してください。',
};

/** `?login=` と `?reason=` は worker の /auth/callback が付ける。 */
export function loginNotice(): ReactNode | null {
	const params = new URLSearchParams(location.search);
	const reason = params.get('login');
	if (!reason) return null;
	const detail = LOGIN_DETAILS[params.get('reason') ?? ''];
	const base = LOGIN_MESSAGES[reason] ?? 'ログインできませんでした。';
	return detail ? `${base} 原因: ${detail}` : base;
}
