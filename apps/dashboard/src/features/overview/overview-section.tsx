import { Link } from '@tanstack/react-router';
import { useSyncExternalStore, type ReactNode } from 'react';
import { Section } from '../../ui/section';

const features: { title: string; description: string; icon: ReactNode }[] = [
	{
		title: 'Discord アカウントと部員情報の紐付け',
		description: 'ログインした本人が Web フォームから入部申請や登録情報の更新を申請し、管理者が承認すると登録情報に反映されます。',
		icon: (
			<svg
				width="24"
				height="24"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
				aria-hidden="true"
			>
				<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
				<path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
			</svg>
		),
	},
	{
		title: '学年ロールの更新',
		description: '学年とロールの対応付けをもとに実際のロールとのずれを確認でき、年次更新では一括で進級とロール付け替えを行えます。',
		icon: (
			<svg
				width="24"
				height="24"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
				aria-hidden="true"
			>
				<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
				<path d="M21 3v5h-5" />
				<path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
				<path d="M8 16H3v5" />
			</svg>
		),
	},
	{
		title: 'AI エージェントからの操作',
		description:
			'MCP 経由で接続すると、権限の範囲内で部員一覧の確認やロール同期などの操作を、ダッシュボードやスラッシュコマンドと同じ手順で実行できます。',
		icon: (
			<svg
				width="24"
				height="24"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
				aria-hidden="true"
			>
				<path d="M12 8V4H8" />
				<rect x="4" y="8" width="16" height="12" rx="2" />
				<path d="M2 14h2" />
				<path d="M20 14h2" />
				<path d="M15 13v2" />
				<path d="M9 13v2" />
			</svg>
		),
	},
];

function subscribeOrigin(): () => void {
	return () => {};
}

function clientOrigin(): string {
	return window.location.origin;
}

function serverOrigin(): string {
	return '';
}

export function OverviewSection() {
	const origin = useSyncExternalStore(subscribeOrigin, clientOrigin, serverOrigin);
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
				<ul className="overview-features">
					{features.map((feature) => (
						<li key={feature.title} className="overview-feature">
							<span className="overview-feature-icon">{feature.icon}</span>
							<h3 className="overview-feature-title">{feature.title}</h3>
							<p>{feature.description}</p>
						</li>
					))}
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
				<Link className="button primary" to="/apply">
					入部・更新フォームを開く
				</Link>
			</Section>
		</>
	);
}
