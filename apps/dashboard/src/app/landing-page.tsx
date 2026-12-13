import { useQuery } from '@tanstack/react-query';
import { authQuery } from '../api/queries';
import { logout } from './auth';
import { adminEntryOf } from './landing-entry';

export function LandingPage() {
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
				<AdminEntryCard />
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

function AdminEntryCard() {
	const auth = useQuery(authQuery);
	const entry = auth.isPending ? ({ kind: 'loading' } as const) : adminEntryOf(auth.data);

	return (
		<section className="entry-card">
			<h3>管理者の方</h3>
			{entry.kind === 'loading' ? (
				<p>ログイン状態を確認しています…</p>
			) : entry.kind === 'dashboard' ? (
				<>
					<p>{sessionPrefix(entry.name)}ダッシュボードで承認待ちの処理や部員情報の編集ができます。</p>
					<a className="button primary" href="/dashboard">
						ダッシュボードを開く
					</a>
				</>
			) : entry.kind === 'no-permission' ? (
				<>
					<p>{sessionPrefix(entry.name)}このサーバーの管理権限がありません。管理者アカウントでログインし直してください。</p>
					<button type="button" className="button" onClick={() => void logout()}>
						ログアウト
					</button>
				</>
			) : (
				<>
					<p>サーバー管理または管理者権限を持つ人だけがログインできます。</p>
					<a className="button primary" href="/auth/login?next=/dashboard">
						Discord でログイン
					</a>
				</>
			)}
		</section>
	);
}

function sessionPrefix(name: string): string {
	return name === '' ? '' : `${name} でログイン中です。`;
}
