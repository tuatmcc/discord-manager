import { Section } from '../../ui/section';

export function OverviewSection() {
	const origin = window.location.origin;
	const mcpUrl = `${origin}/mcp`;
	const applyUrl = `${origin}/apply`;
	const mcpConfig = JSON.stringify(
		{
			mcpServers: {
				'discord-manager': {
					url: mcpUrl,
				},
			},
		},
		null,
		2,
	);

	return (
		<>
			<Section title="このアプリについて">
				<p className="note">
					discord-manager は、部員管理用の Discord bot と管理者向けダッシュボードです。入部申請と登録情報の更新は Web
					フォームから受け付け、管理者は承認・却下、部員の在籍状況と学年ロールの管理、年次更新をこのダッシュボードから行えます。
				</p>
				<p className="note">
					Discord のスラッシュコマンドからも登録内容や申請の確認・管理ができ、MCP からはダッシュボードと同じ操作を利用できます。
				</p>
			</Section>

			<Section title="MCP接続の案内">
				<p className="note">
					エンドポイントは <code>{mcpUrl}</code> です。接続には OAuth 認証が必要です。共有用トークンは発行されていません。
				</p>
				<ol className="overview-steps">
					<li>MCP クライアントの設定にこの URL を登録します。</li>
					<li>接続すると認証が求められるので、ブラウザで Discord にログインし、管理権限での接続に同意します。</li>
					<li>同意した管理権限者だけが、ダッシュボードと同じ操作を MCP 経由で使えます。</li>
				</ol>
				<p className="note">設定例（mcpServers 形式）</p>
				<pre className="overview-config">
					<code>{mcpConfig}</code>
				</pre>
			</Section>

			<Section title="入部・更新フォーム">
				<p className="note">
					フォームは <code>{applyUrl}</code>{' '}
					です。ログインした本人の状態によって、未登録なら入部申請、承認済みなら登録情報の更新申請に切り替わります。部員へ配る場合はこの URL
					をそのまま使えます。
				</p>
				<a className="button primary" href={applyUrl}>
					入部・更新フォームを開く
				</a>
			</Section>
		</>
	);
}
