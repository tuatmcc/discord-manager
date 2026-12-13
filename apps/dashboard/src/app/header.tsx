import { Popover } from '@base-ui/react/popover';

export function Header({ sessionName }: { sessionName: string | null }) {
	return (
		<header className="bar">
			<h1>discord-manager</h1>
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

async function logout(): Promise<void> {
	await fetch('/auth/logout', { method: 'POST', credentials: 'include' });
	location.reload();
}
