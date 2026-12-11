export function LoginView() {
	return (
		<section id="auth-section">
			<h2>ログイン</h2>
			<p className="note">
				このダッシュボードはギルドの管理権限（サーバー管理または管理者）を持つ人だけが使える。Discord でログインしてくれ。
			</p>
			<p className="note">
				入部申請は <a href="/apply">入部フォーム</a> から。
			</p>
			<a className="button" href="/auth/login">
				Discord でログイン
			</a>
		</section>
	);
}
