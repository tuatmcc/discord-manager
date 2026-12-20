import { Link } from '@tanstack/react-router';

export function NotFoundView() {
	return (
		<main>
			<section className="entry-card auth-message">
				<h2>ページが見つかりません</h2>
				<p className="note">このページは存在しません。</p>
				<div className="auth-message-actions">
					<Link className="button primary" to="/">
						ダッシュボードを開く
					</Link>
				</div>
			</section>
		</main>
	);
}
