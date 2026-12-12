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

export function SettingsSection() {
	const { guildId } = useGuild();
	const settings = useQuery(settingsQuery(guildId)).data;
	const roles = useQuery(rolesQuery(guildId)).data;
	const channels = useQuery(channelsQuery(guildId)).data;

	return (
		<section>
			<h2>設定</h2>
			<DescriptionList
				id="settings"
				rows={settings === undefined ? [] : [{ label: '年度開始月', value: `${settings.fiscalStartMonth}月` }]}
			/>
			<h3>承認依頼</h3>
			<p className="note">
				承認待ちの申請が作成されたとき、ここで選んだチャンネルに承認・却下ボタン付きのメッセージを送信します。入部申請だけでなく、一括進級や登録リセットの承認依頼も送信します。（未設定）の場合は送信しません。
			</p>
			{settings === undefined ? null : <ApprovalChannelRow settings={settings} channels={channels} />}
			<h3>学年とロールの対応</h3>
			<p className="note">
				登録情報の学年に応じて付与する Discord ロールです。候補はサーバーのロール一覧から @everyone
				と連携アプリのロールを除いたものです。bot
				のロールより下に置いてください。変更は「全員を再同期」を押したときから反映されます。同じロールは1つの学年にだけ割り当てられます。既存の重複は「重複」と表示されるので、片方を（未設定）にして保存してください。
			</p>
			<table id="grade-roles">
				<thead>
					<tr>
						<th>学年</th>
						<th>ロール</th>
						<th>現在</th>
						<th>操作</th>
					</tr>
				</thead>
				<tbody>
					{settings === undefined || roles === undefined
						? null
						: gradeRoleRowGrades(settings.gradeRoleIds).map((grade) => (
								<GradeRoleRow key={grade} grade={grade} settings={settings} roles={roles} />
							))}
				</tbody>
			</table>
		</section>
	);
}

function ApprovalChannelRow({ settings, channels }: { settings: GuildSettings; channels: GuildChannel[] | undefined }) {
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
		<table id="approval-channel">
			<thead>
				<tr>
					<th>チャンネル</th>
					<th>現在</th>
					<th>操作</th>
				</tr>
			</thead>
			<tbody>
				<tr>
					<td>
						<select
							aria-label="承認待ちを送るチャンネル"
							value={value}
							disabled={mutation.isPending}
							onChange={(event) => setDraft(event.target.value)}
						>
							<option value="">（未設定）</option>
							{options.map((channel) => (
								<option key={channel.id} value={channel.id}>
									#{channel.name}
								</option>
							))}
							{saved !== '' && savedChannel === undefined ? <option value={saved}>不明なチャンネル（{saved}）</option> : null}
						</select>
					</td>
					<td>{current}</td>
					<td className="actions">
						<button type="button" disabled={mutation.isPending} onClick={() => mutation.mutate(value)}>
							保存
						</button>
					</td>
				</tr>
			</tbody>
		</table>
	);
}

function GradeRoleRow({ grade, settings, roles }: { grade: number; settings: GuildSettings; roles: AssignableRole[] }) {
	const { guildId } = useGuild();
	const queryClient = useQueryClient();
	const { showNotice } = useNotice();
	const requireLogin = useRequireLogin();
	const savedRoleId = settings.gradeRoleIds[grade] ?? '';
	const [draft, setDraft] = useState<string | null>(null);
	useEffect(() => setDraft(null), [savedRoleId]);
	const value = draft ?? savedRoleId;
	const status = gradeRoleStatus({ grade, roleId: savedRoleId, gradeRoleIds: settings.gradeRoleIds, roles });
	const options = gradeRoleOptions({ grade, currentRoleId: value, gradeRoleIds: settings.gradeRoleIds, roles });

	const mutation = useMutation({
		mutationFn: async (roleId: string) => {
			const path = guildApi(guildId).settings['grade-roles'][':grade'];
			const response =
				roleId === ''
					? await path.$delete({ param: { grade: String(grade) } })
					: await path.$put({ param: { grade: String(grade) }, json: { roleId } });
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
			showNotice(
				roleId === ''
					? `${gradeText(grade)}のロールの対応を削除しました。`
					: `${gradeText(grade)}に「${roleLabel(roles, roleId)}」を割り当てました。`,
			);
		},
		onError: (error) => showNotice(errorText(error), true),
	});

	return (
		<tr>
			<td>{gradeText(grade)}</td>
			<td>
				<select
					aria-label={`${gradeText(grade)}のロール`}
					value={value}
					disabled={mutation.isPending}
					onChange={(event) => setDraft(event.target.value)}
				>
					{options.map((option) => (
						<option key={option.value} value={option.value}>
							{option.label}
						</option>
					))}
				</select>
			</td>
			<td className={status.duplicate ? 'error' : undefined}>{status.text}</td>
			<td className="actions">
				<button type="button" disabled={mutation.isPending} onClick={() => mutation.mutate(value)}>
					保存
				</button>
			</td>
		</tr>
	);
}
