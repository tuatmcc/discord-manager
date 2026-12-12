import { Popover } from '@base-ui/react/popover';
import type { GuildSummary } from '../api';

export function Header({
	guilds,
	guildId,
	selectGuild,
	refreshing,
	onRefresh,
	sessionName,
}: {
	guilds: GuildSummary[] | null;
	guildId: string | null;
	selectGuild: (guildId: string) => void;
	refreshing: boolean;
	onRefresh: () => void;
	sessionName: string | null;
}) {
	const current = guilds?.find((guild) => guild.id === guildId);
	return (
		<header className="bar">
			{current && guilds ? (
				<label className="guild-switcher" title={current.name}>
					<span className="guild-icon" aria-hidden="true">
						{Array.from(current.name)[0]}
						{current.icon ? (
							<img
								key={current.icon}
								src={`https://cdn.discordapp.com/icons/${current.id}/${current.icon}.webp?size=96`}
								alt=""
								onError={(event) => {
									event.currentTarget.hidden = true;
								}}
							/>
						) : null}
					</span>
					<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
						<path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
					</svg>
					<select id="guild" aria-label="サーバーを選択" value={current.id} onChange={(event) => selectGuild(event.target.value)}>
						{guilds.map((guild) => (
							<option key={guild.id} value={guild.id}>
								{guild.name}
							</option>
						))}
					</select>
				</label>
			) : null}
			<h1>discord-manager</h1>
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
							{sessionName ? <div>{sessionName}</div> : null}
							<button type="button" disabled={refreshing} onClick={onRefresh}>
								{refreshing ? '更新中…' : '全体を更新'}
							</button>
							{sessionName !== null ? (
								<button type="button" onClick={() => void logout()}>
									ログアウト
								</button>
							) : null}
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
		</header>
	);
}

async function logout(): Promise<void> {
	await fetch('/auth/logout', { method: 'POST', credentials: 'include' });
	location.reload();
}
