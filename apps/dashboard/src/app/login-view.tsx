import { logout } from './auth';

export function LoginView({ signedIn, sessionName }: { signedIn: boolean; sessionName: string | null }) {
	if (signedIn) return <NoPermissionView sessionName={sessionName} />;

	return (
		<div className="landing">
			<section className="landing-intro">
				<h2>MCC 部員管理</h2>
				<p className="note">
					Discord
					サーバーの部員情報・学年ロール・入部申請を管理するページです。ログインすると、承認待ちの処理、部員情報の編集、年度の一括進級ができます。
				</p>
			</section>
			<div className="entry-grid">
				<section className="entry-card">
					<h3>管理者の方</h3>
					<p>サーバー管理または管理者権限を持つ人だけがログインできます。</p>
					<a className="button primary" href="/auth/login">
						Discord でログイン
					</a>
				</section>
				<section className="entry-card">
					<h3>入部・更新を申請する方</h3>
					<p>Discord と連携して、入部申請や登録情報の更新を送信できます。このダッシュボードへのログインは不要です。</p>
					<a className="button" href="/apply">
						入部フォームを開く
					</a>
				</section>
			</div>
		</div>
	);
}

function NoPermissionView({ sessionName }: { sessionName: string | null }) {
	const who = sessionName === null || sessionName === '' ? '' : `${sessionName} でログインしていますが、`;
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
