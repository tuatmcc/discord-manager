import { Popover } from '@base-ui/react/popover';
import { Link, useLocation } from '@tanstack/react-router';
import { logout } from './auth';

export function Header({ sessionName }: { sessionName: string | null }) {
	const { pathname } = useLocation();
	return (
		<header className="bar">
			<h1>
				<a href="/">discord-manager</a>
			</h1>
			<nav aria-label="ページ">
				<Link to="/" search={{ tab: 'overview' }} className={pathname === '/' ? 'is-active' : undefined}>
					ダッシュボード
				</Link>
				<Link to="/settings" className={pathname === '/settings' ? 'is-active' : undefined}>
					設定
				</Link>
			</nav>
			{sessionName !== null ? (
				<Popover.Root>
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
								{sessionName !== '' ? <div>{sessionName}</div> : null}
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
