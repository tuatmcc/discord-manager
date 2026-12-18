export function NotFoundView() {
	return (
		<main>
			<section className="entry-card auth-message">
				<h2>ページが見つかりません</h2>
				<p className="note">このページは存在しません。</p>
				<div className="auth-message-actions">
					<a className="button primary" href="/">
						ダッシュボードを開く
					</a>
				</div>
			</section>
		</main>
	);
}
