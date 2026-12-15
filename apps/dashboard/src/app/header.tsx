import { Popover } from '@base-ui/react/popover';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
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
	const pending = useQuery({ ...pendingQuery, enabled: canManage && sessionName !== null });
	const pendingCount = pending.data?.length ?? 0;
	return (
		<header className="bar">
			<h1>
				<a href="/">Discord Manager</a>
			</h1>
			{sessionName !== null ? (
				<Popover.Root open={menuOpen} onOpenChange={setMenuOpen}>
					<Popover.Trigger className="menu-trigger" aria-label="その他の操作">
						<svg width="24" height="24" fill="currentColor" aria-hidden="true">
							<circle cx="5" cy="12" r="2" />
							<circle cx="12" cy="12" r="2" />
							<circle cx="19" cy="12" r="2" />
						</svg>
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
								<Link to="/settings" onClick={() => setMenuOpen(false)}>
									設定
								</Link>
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
