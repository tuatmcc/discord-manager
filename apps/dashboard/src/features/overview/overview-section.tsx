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
					Discord Manager は、Discord 運用に特化した部員管理用の Discord bot と管理者向けダッシュボードです。汎用の名簿管理ではなく、Discord
					上の申請・承認とロール運用まで含めた部員管理に特化している点が特徴です。
				</p>
				<ul className="overview-steps">
					<li>
						Discord アカウントと部員情報を紐付けます。ログインした本人が Web
						フォームから入部申請や登録情報の更新を申請し、管理者が承認すると登録情報に反映されます。
					</li>
					<li>
						学年ロールを更新します。学年とロールの対応付けをもとに実際のロールとのずれを確認でき、年次更新では一括で進級とロール付け替えを行えます。
					</li>
					<li>
						各自の AI エージェントからも操作できます。MCP
						経由で接続すると、権限の範囲内で部員一覧の確認やロール同期などの操作を、ダッシュボードやスラッシュコマンドと同じ手順で実行できます。
					</li>
				</ul>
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
