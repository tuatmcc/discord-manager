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
	return (
		<header className="bar">
			<h1>discord-manager</h1>
			<div className="bar-actions">
				{guilds !== null && guildId !== null ? (
					<label className="guild">
						サーバー
						<select id="guild" value={guildId} onChange={(event) => selectGuild(event.target.value)}>
							{guilds.map((guild) => (
								<option key={guild.id} value={guild.id}>
									{guild.name}
								</option>
							))}
						</select>
					</label>
				) : null}
				<button id="refresh" type="button" disabled={refreshing} onClick={onRefresh}>
					更新
				</button>
				<div id="session" className="session">
					{sessionName ? (
						<>
							<span>{sessionName}</span>
							<button type="button" onClick={() => void logout()}>
								ログアウト
							</button>
						</>
					) : null}
				</div>
			</div>
		</header>
	);
}

async function logout(): Promise<void> {
	await fetch('/auth/logout', { method: 'POST', credentials: 'include' });
	location.reload();
}
