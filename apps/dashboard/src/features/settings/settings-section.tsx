import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { AssignableRole, GuildChannel, GuildSettings } from '../../api';
import { guildApi } from '../../api';
import { errorMessage, errorText, isAuthStatus, readBody } from '../../api/error';
import { channelsQuery, guildQueryKeys, rolesQuery, settingsQuery } from '../../api/queries';
import { useRequireLogin } from '../../app/auth';
import { useGuild } from '../../app/guild';
import { useNotice } from '../../app/notice';
import { DescriptionList } from '../../components/description-list';
import { gradeText } from '../../format';
import { gradeRoleOptions, gradeRoleRowGrades, gradeRoleStatus, roleLabel } from '../../grade-roles';
import { DataTable } from '../../ui/data-table';
import { Section } from '../../ui/section';

export function SettingsSection() {
	const { guildId } = useGuild();
	const settings = useQuery(settingsQuery(guildId)).data;
	const roles = useQuery(rolesQuery(guildId)).data;
	const channels = useQuery(channelsQuery(guildId)).data;

	return (
		<Section title="設定">
			<DescriptionList
				id="settings"
				rows={settings === undefined ? [] : [{ label: '年度開始月', value: `${settings.fiscalStartMonth}月` }]}
			/>
			<h3>承認依頼</h3>
			<p className="note">
				承認待ちの申請が作成されたとき、ここで選んだチャンネルに承認・却下ボタン付きのメッセージを送信します。入部申請だけでなく、一括進級や登録リセットの承認依頼も送信します。（未設定）の場合は送信しません。
			</p>
			{settings === undefined ? null : <ApprovalChannelTable settings={settings} channels={channels} />}
			<h3>学年とロールの対応</h3>
			<p className="note">
				登録情報の学年に応じて付与する Discord ロールです。候補はサーバーのロール一覧から @everyone
				と連携アプリのロールを除いたものです。bot
				のロールより下に置いてください。変更は「全員を再同期」を押したときから反映されます。同じロールは1つの学年にだけ割り当てられます。既存の重複は「重複」と表示されるので、片方を（未設定）にして保存してください。
			</p>
			{settings === undefined || roles === undefined ? null : <GradeRoleTable settings={settings} roles={roles} />}
		</Section>
	);
}

function ApprovalChannelTable({ settings, channels }: { settings: GuildSettings; channels: GuildChannel[] | undefined }) {
	const { guildId } = useGuild();
	const queryClient = useQueryClient();
	const { showNotice } = useNotice();
	const requireLogin = useRequireLogin();
	const saved = settings.approvalChannelId ?? '';
	const [draft, setDraft] = useState<string | null>(null);
	useEffect(() => setDraft(null), [saved]);
	const value = draft ?? saved;
	const options = channels ?? [];
	const savedChannel = options.find((channel) => channel.id === saved);
	const current = saved === '' ? '通知しない' : savedChannel ? `#${savedChannel.name}` : `不明なチャンネル（${saved}）`;

	const mutation = useMutation({
		mutationFn: async (channelId: string) => {
			const path = guildApi(guildId).settings['approval-channel'];
			const response = channelId === '' ? await path.$delete() : await path.$put({ json: { channelId } });
			if (isAuthStatus(response.status)) return requireLogin();
			const body = await readBody(response);
			if (!response.ok || body.settings === undefined) {
				setDraft(null);
				showNotice(errorMessage(body, '保存できませんでした', response.status), true);
				return;
			}
			setDraft(null);
			queryClient.setQueryData(guildQueryKeys.settings(guildId), body.settings as GuildSettings);
			await queryClient.invalidateQueries({ queryKey: guildQueryKeys.all(guildId) });
			const name = options.find((channel) => channel.id === channelId)?.name ?? channelId;
			showNotice(channelId === '' ? '承認依頼を送信しないようにしました。' : `承認依頼を #${name} に送信するようにしました。`);
		},
		onError: (error) => showNotice(errorText(error), true),
	});

	return (
		<DataTable
			rows={[{ value, current, options }]}
			rowKey={() => 'approval-channel'}
			columns={[
				{
					header: 'チャンネル',
					cell: (row) => (
						<select
							aria-label="承認待ちを送るチャンネル"
							value={row.value}
							disabled={mutation.isPending}
							onChange={(event) => setDraft(event.target.value)}
						>
							<option value="">（未設定）</option>
							{row.options.map((channel) => (
								<option key={channel.id} value={channel.id}>
									#{channel.name}
								</option>
							))}
							{saved !== '' && savedChannel === undefined ? <option value={saved}>不明なチャンネル（{saved}）</option> : null}
						</select>
					),
				},
				{ header: '現在', cell: (row) => row.current },
				{
					header: '操作',
					className: 'data-table-actions',
					cell: (row) => (
						<button type="button" disabled={mutation.isPending} onClick={() => mutation.mutate(row.value)}>
							保存
						</button>
					),
				},
			]}
		/>
	);
}

function GradeRoleTable({ settings, roles }: { settings: GuildSettings; roles: AssignableRole[] }) {
	const { guildId } = useGuild();
	const queryClient = useQueryClient();
	const { showNotice } = useNotice();
	const requireLogin = useRequireLogin();
	const [drafts, setDrafts] = useState<Record<number, string>>({});
	const clearDraft = (grade: number) =>
		setDrafts((current) => {
			const next = { ...current };
			delete next[grade];
			return next;
		});
	const savedRoleId = (grade: number) => settings.gradeRoleIds[grade] ?? '';

	const mutation = useMutation({
		mutationFn: async ({ grade, roleId }: { grade: number; roleId: string }) => {
			const path = guildApi(guildId).settings['grade-roles'][':grade'];
			const response =
				roleId === ''
					? await path.$delete({ param: { grade: String(grade) } })
					: await path.$put({ param: { grade: String(grade) }, json: { roleId } });
			if (isAuthStatus(response.status)) return requireLogin();
			const body = await readBody(response);
			if (!response.ok || body.settings === undefined) {
				clearDraft(grade);
				showNotice(errorMessage(body, '保存できませんでした', response.status), true);
				return;
			}
			clearDraft(grade);
			queryClient.setQueryData(guildQueryKeys.settings(guildId), body.settings as GuildSettings);
			await queryClient.invalidateQueries({ queryKey: guildQueryKeys.all(guildId) });
			showNotice(
				roleId === ''
					? `${gradeText(grade)}のロールの対応を削除しました。`
					: `${gradeText(grade)}に「${roleLabel(roles, roleId)}」を割り当てました。`,
			);
		},
		onError: (error) => showNotice(errorText(error), true),
	});

	return (
		<DataTable
			rows={gradeRoleRowGrades(settings.gradeRoleIds)}
			rowKey={(grade) => String(grade)}
			columns={[
				{ header: '学年', cell: (grade) => gradeText(grade) },
				{
					header: 'ロール',
					cell: (grade) => {
						const value = drafts[grade] ?? savedRoleId(grade);
						const options = gradeRoleOptions({ grade, currentRoleId: value, gradeRoleIds: settings.gradeRoleIds, roles });
						return (
							<select
								aria-label={`${gradeText(grade)}のロール`}
								value={value}
								disabled={mutation.isPending}
								onChange={(event) => setDrafts((current) => ({ ...current, [grade]: event.target.value }))}
							>
								{options.map((option) => (
									<option key={option.value} value={option.value}>
										{option.label}
									</option>
								))}
							</select>
						);
					},
				},
				{
					header: '現在',
					cell: (grade) => {
						const status = gradeRoleStatus({ grade, roleId: savedRoleId(grade), gradeRoleIds: settings.gradeRoleIds, roles });
						return <span className={status.duplicate ? 'error' : undefined}>{status.text}</span>;
					},
				},
				{
					header: '操作',
					className: 'data-table-actions',
					cell: (grade) => (
						<button
							type="button"
							disabled={mutation.isPending}
							onClick={() => mutation.mutate({ grade, roleId: drafts[grade] ?? savedRoleId(grade) })}
						>
							保存
						</button>
					),
				},
			]}
		/>
	);
}
