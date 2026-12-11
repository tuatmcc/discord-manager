import { createContext, useContext, type ReactNode } from 'react';

export const GUILD_STORAGE_KEY = 'dm_guild_id';

type GuildContextValue = {
	guildId: string;
};

const GuildContext = createContext<GuildContextValue | null>(null);

export function GuildProvider({ guildId, children }: { guildId: string; children: ReactNode }) {
	return <GuildContext.Provider value={{ guildId }}>{children}</GuildContext.Provider>;
}

export function useGuild(): GuildContextValue {
	const value = useContext(GuildContext);
	if (value === null) throw new Error('GuildProvider の外で useGuild を呼んだ');
	return value;
}
