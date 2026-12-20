import { Link } from '@tanstack/react-router';
import type { LoginScreen } from './dashboard-screen';

export function LoginView({ screen, next }: { screen: LoginScreen; next: string }) {
	if (screen.kind === 'login') {
		return (
			<section id="auth-section" className="entry-card auth-message">
				<h2>Discord Manager</h2>
				<p className="note">
					Discord
					サーバーの部員情報・学年ロール・入部申請を管理するページです。ログインすると、承認待ちの処理、部員情報の編集、年度の一括進級ができます。
				</p>
				<p className="note">サーバー管理または管理者権限を持つ人だけがログインできます。</p>
				<div className="auth-message-actions">
					<a className="button primary" href={`/auth/login?next=${encodeURIComponent(next)}`}>
						Discord でログイン
					</a>
					<Link className="button" to="/apply">
						入部フォームを開く
					</Link>
				</div>
			</section>
		);
	}

	const who = screen.name === '' ? '' : `${screen.name} でログインしていますが、`;
	const joinRequired = screen.kind === 'join-required';
	return (
		<section id="auth-section" className="entry-card auth-message">
			<h2>{joinRequired ? 'サーバーに参加していません' : '権限がありません'}</h2>
			<p className="note">
				{who}
				{joinRequired
					? 'MCC の Discord サーバーに参加していません。ダッシュボードはサーバーの管理者だけが使えます。'
					: 'このサーバーの管理権限がありません。ダッシュボードはサーバー管理または管理者権限を持つ人だけが使えます。'}
			</p>
			<p className="note">
				{joinRequired
					? '入部を希望する場合は、MCC の Discord サーバーに参加してから入部フォームを開いてください。フォームの「参加を確認する」から再確認できます。'
					: '入部申請や登録情報の更新は、管理権限がなくても入部フォームから行えます。'}
			</p>
			<div className="auth-message-actions">
				<Link className="button primary" to="/apply">
					入部フォームを開く
				</Link>
			</div>
		</section>
	);
}
