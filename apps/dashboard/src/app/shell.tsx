import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { authQuery, guildsQuery } from '../api/queries';
import { errorText, isAuthError } from '../api/error';
import { RequireLoginProvider } from './auth';
import { GUILD_STORAGE_KEY, GuildProvider } from './guild';
import { Header } from './header';
import { loginNotice } from './login-notice';
import { LoginView } from './login-view';
import { NoticeText, useNotice } from './notice';

export function AppShell({ children }: { children: ReactNode }) {
	const queryClient = useQueryClient();
	const { notice, showNotice } = useNotice();
	const noticeRef = useRef(notice);
	const lastAuthFailure = useRef<string | null>(null);
	const lastGuildsFailure = useRef<string | null>(null);
	const auth = useQuery(authQuery);
	const [revoked, setRevoked] = useState(false);
	const [revokedAt, setRevokedAt] = useState<number | null>(null);
	const requireLogin = useCallback(() => {
		setRevoked(true);
		setRevokedAt(Date.now());
	}, []);

	useEffect(() => {
		noticeRef.current = notice;
	}, [notice]);

	useEffect(() => {
		const noticeNode = loginNotice();
		if (noticeNode !== null) showNotice(noticeNode);
	}, [showNotice]);

	const authError = auth.error;
	useEffect(() => {
		if (authError !== null) {
			const text = errorText(authError);
			if (lastAuthFailure.current === text) return;
			lastAuthFailure.current = text;
			showNotice(text, true);
			return;
		}
		const previous = lastAuthFailure.current;
		lastAuthFailure.current = null;
		if (previous !== null && noticeRef.current.isError && noticeRef.current.content === previous) showNotice('');
	}, [authError, showNotice]);

	useEffect(() => {
		if (!revoked || revokedAt === null || auth.isFetching) return;
		if (auth.data?.authenticated === true && auth.dataUpdatedAt > revokedAt) setRevoked(false);
	}, [revoked, revokedAt, auth.data, auth.dataUpdatedAt, auth.isFetching]);

	const hasSession = !revoked && auth.data?.authenticated === true;
	const managedGuildIds = auth.data?.user?.managedGuildIds ?? [];
	const canUseDashboard = hasSession && managedGuildIds.length > 0;
	const guildsResult = useQuery({ ...guildsQuery, enabled: canUseDashboard });

	const [guildId, setGuildId] = useState<string | null>(null);
	const guilds = guildsResult.data ?? null;

	useEffect(() => {
		if (guilds === null) return;
		if (guilds.length === 0) {
			setGuildId(null);
			return;
		}
		if (guildId !== null && guilds.some((guild) => guild.id === guildId)) return;
		const stored = localStorage.getItem(GUILD_STORAGE_KEY);
		const next = guilds.find((guild) => guild.id === stored) ?? guilds[0];
		if (next === undefined) return;
		setGuildId(next.id);
		localStorage.setItem(GUILD_STORAGE_KEY, next.id);
	}, [guilds, guildId]);

	const guildsError = guildsResult.error;
	useEffect(() => {
		if (isAuthError(guildsError)) requireLogin();
	}, [guildsError, requireLogin]);

	useEffect(() => {
		if (guildsError !== null && !isAuthError(guildsError)) {
			const text = errorText(guildsError);
			if (lastGuildsFailure.current === text) return;
			lastGuildsFailure.current = text;
			showNotice(text, true);
			return;
		}
		if (guilds !== null && guilds.length === 0) {
			showNotice('管理できるサーバーが見つかりません。bot が参加しているか確認してください。');
			return;
		}
		const previous = lastGuildsFailure.current;
		lastGuildsFailure.current = null;
		if (previous !== null && noticeRef.current.isError && noticeRef.current.content === previous) showNotice('');
	}, [guildsError, guilds, showNotice]);

	const selectGuild = useCallback(
		(nextGuildId: string) => {
			localStorage.setItem(GUILD_STORAGE_KEY, nextGuildId);
			showNotice('');
			setGuildId(nextGuildId);
		},
		[showNotice],
	);

	const [manualRefreshing, setManualRefreshing] = useState(false);
	const refresh = useCallback(() => {
		setManualRefreshing(true);
		void Promise.all([
			queryClient.invalidateQueries({ queryKey: authQuery.queryKey }),
			queryClient.invalidateQueries({ queryKey: guildsQuery.queryKey }),
			queryClient.invalidateQueries({ queryKey: ['guild'] }),
		]).finally(() => setManualRefreshing(false));
	}, [queryClient]);

	const showLogin =
		auth.data !== undefined &&
		(!hasSession || (hasSession && managedGuildIds.length === 0) || isAuthError(guildsError) || (guilds !== null && guilds.length === 0));
	const appReady = canUseDashboard && guilds !== null && guilds.length > 0 && guildId !== null && !isAuthError(guildsError);
	const sessionName = auth.data?.authenticated === true ? (auth.data.user?.name ?? '') : null;

	const guildValue = useMemo(() => (appReady && guildId !== null ? { guildId } : null), [appReady, guildId]);

	return (
		<RequireLoginProvider requireLogin={requireLogin}>
			<main>
				<Header
					guilds={appReady ? guilds : null}
					guildId={guildValue?.guildId ?? null}
					selectGuild={selectGuild}
					refreshing={manualRefreshing}
					onRefresh={refresh}
					sessionName={sessionName}
				/>
				<NoticeText notice={notice} />
				{showLogin ? <LoginView /> : null}
				{guildValue !== null ? (
					<GuildProvider guildId={guildValue.guildId}>
						<Fragment key={guildValue.guildId}>{children}</Fragment>
					</GuildProvider>
				) : null}
			</main>
		</RequireLoginProvider>
	);
}
