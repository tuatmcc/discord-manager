export function LoginView() {
	return (
		<section id="auth-section">
			<h2>ログイン</h2>
			<p className="note">このダッシュボードは、サーバー管理または管理者権限を持つ人だけが使用できます。Discord でログインしてください。</p>
			<p className="note">
				入部申請は <a href="/apply">入部フォーム</a> から行えます（Discord にログインせずに入力できます）。
			</p>
			<a className="button" href="/auth/login">
				Discord でログイン
			</a>
		</section>
	);
}
