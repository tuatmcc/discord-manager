import { Popover } from '@base-ui/react/popover';
import { useQuery } from '@tanstack/react-query';
import { Link, useMatchRoute } from '@tanstack/react-router';
import { useState } from 'react';
import serverIcon from '../../../../assets/server-icon.svg';
import { pendingQuery } from '../api/queries';
import { logout } from './auth';

export function Header({
	sessionName,
	avatarUrl,
	canManage,
}: {
	sessionName: string | null;
	avatarUrl: string | null;
	canManage: boolean;
}) {
	const [menuOpen, setMenuOpen] = useState(false);
	const feedbackUrl = import.meta.env.VITE_FEEDBACK_URL?.trim();
	const matchRoute = useMatchRoute();
	const onOverview = matchRoute({ to: '/overview' }) !== false;
	const showMenu = sessionName !== null && !onOverview;
	const pending = useQuery({ ...pendingQuery, enabled: canManage && showMenu });
	const pendingCount = pending.data?.length ?? 0;
	return (
		<header className="bar">
			<div className="brand">
				<h1>
					<Link to="/">
						<img className="brand-icon" src={serverIcon} alt="" width={28} height={28} />
						Discord Manager
					</Link>
				</h1>
				{onOverview ? null : (
					<Link to="/overview" className="brand-help" aria-label="概要" title="概要">
						<svg
							width="20"
							height="20"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							strokeLinecap="round"
							strokeLinejoin="round"
							aria-hidden="true"
						>
							<circle cx="12" cy="12" r="10" />
							<path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
							<path d="M12 17h.01" />
						</svg>
					</Link>
				)}
			</div>
			{onOverview ? (
				<Link to="/" className="button primary">
					ダッシュボードを開く
				</Link>
			) : showMenu ? (
				<Popover.Root open={menuOpen} onOpenChange={setMenuOpen}>
					<Popover.Trigger
						className="menu-trigger"
						aria-label={pendingCount > 0 ? `その他の操作（承認待ち ${pendingCount} 件）` : 'その他の操作'}
					>
						<svg width="24" height="24" fill="currentColor" aria-hidden="true">
							<circle cx="5" cy="12" r="2" />
							<circle cx="12" cy="12" r="2" />
							<circle cx="19" cy="12" r="2" />
						</svg>
						{pendingCount > 0 ? (
							<span className="menu-trigger-badge" aria-hidden="true">
								{pendingCount}
							</span>
						) : null}
					</Popover.Trigger>
					<Popover.Portal>
						<Popover.Positioner align="end" sideOffset={6} className="menu-positioner">
							<Popover.Popup className="session-menu" aria-label="その他の操作">
								{sessionName !== '' ? (
									<div className="session-account">
										{avatarUrl !== null ? (
											<img className="session-avatar" src={avatarUrl} alt="" width={24} height={24} referrerPolicy="no-referrer" />
										) : (
											<svg
												width="16"
												height="16"
												viewBox="0 0 24 24"
												fill="none"
												stroke="currentColor"
												strokeWidth="2"
												strokeLinecap="round"
												strokeLinejoin="round"
												aria-hidden="true"
											>
												<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
												<circle cx="12" cy="7" r="4" />
											</svg>
										)}
										<span>{sessionName}</span>
									</div>
								) : null}
								<Link to="/pending" onClick={() => setMenuOpen(false)}>
									<span>承認待ち</span>
									<span className="menu-badge" data-empty={pendingCount === 0 ? '' : undefined}>
										{pendingCount}
									</span>
								</Link>
								<Link to="/apply" onClick={() => setMenuOpen(false)}>
									入部・更新フォーム
								</Link>
								<Link to="/settings" onClick={() => setMenuOpen(false)}>
									設定
								</Link>
								{feedbackUrl ? (
									<a href={feedbackUrl} target="_blank" rel="noopener noreferrer" onClick={() => setMenuOpen(false)}>
										フィードバック
									</a>
								) : null}
								<button type="button" onClick={() => void logout()}>
									ログアウト
								</button>
							</Popover.Popup>
						</Popover.Positioner>
					</Popover.Portal>
				</Popover.Root>
			) : null}
		</header>
	);
}
