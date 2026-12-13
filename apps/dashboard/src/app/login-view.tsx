import { logout } from './auth';
import type { LoginScreen } from './dashboard-screen';

export function LoginView({ screen }: { screen: LoginScreen }) {
	switch (screen.kind) {
		case 'join-required':
			return <JoinRequiredView name={screen.name} />;
		case 'no-permission':
			return <NoPermissionView name={screen.name} />;
	}
}

function JoinRequiredView({ name }: { name: string }) {
	const who = name === '' ? '' : `${name} でログインしていますが、`;
	return (
		<section id="auth-section" className="entry-card auth-message">
			<h2>サーバーに参加していません</h2>
			<p className="note">{who}MCC の Discord サーバーに参加していません。ダッシュボードはサーバーの管理者だけが使えます。</p>
			<p className="note">
				入部を希望する場合は、MCC の Discord
				サーバーに参加してから入部フォームを開いてください。フォームの「参加を確認する」から再確認できます。
			</p>
			<div className="auth-message-actions">
				<a className="button primary" href="/apply">
					入部フォームを開く
				</a>
				<button type="button" className="button" onClick={() => void logout()}>
					ログアウト
				</button>
			</div>
		</section>
	);
}

function NoPermissionView({ name }: { name: string }) {
	const who = name === '' ? '' : `${name} でログインしていますが、`;
	return (
		<section id="auth-section" className="entry-card auth-message">
			<h2>権限がありません</h2>
			<p className="note">{who}このサーバーの管理権限がありません。ダッシュボードはサーバー管理または管理者権限を持つ人だけが使えます。</p>
			<p className="note">入部申請や登録情報の更新は、管理権限がなくても入部フォームから行えます。</p>
			<div className="auth-message-actions">
				<a className="button primary" href="/apply">
					入部フォームを開く
				</a>
				<button type="button" className="button" onClick={() => void logout()}>
					ログアウト
				</button>
			</div>
		</section>
	);
}
