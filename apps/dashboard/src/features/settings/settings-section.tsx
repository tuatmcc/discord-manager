import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { AssignableRole, GuildSettings } from '../../api';
import { guildApi } from '../../api';
import { errorMessage, errorText, isAuthStatus, readBody } from '../../api/error';
import { guildQueryKeys, rolesQuery, settingsQuery } from '../../api/queries';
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

	return (
		<section>
			<h2>設定</h2>
			<DescriptionList
				id="settings"
				rows={settings === undefined ? [] : [{ label: '年度開始月', value: `${settings.fiscalStartMonth}月` }]}
			/>
			<h3>学年とロールの対応</h3>
			<p className="note">
				登録情報の学年から付与する Discord ロール。候補はギルドのロール一覧から @everyone と連携アプリのロールを除いたもの。 bot
				のロールより下に置くこと。変更は「全員を再同期」を押したときから効く。同じロールは1つの学年にだけ割り当てられる。既存の重複は「重複」と出るので、片方を（未設定）にして保存してくれ。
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
				showNotice(errorMessage(body, '保存に失敗した', response.status), true);
				return;
			}
			setDraft(null);
			queryClient.setQueryData(guildQueryKeys.settings(guildId), body.settings as GuildSettings);
			await queryClient.invalidateQueries({ queryKey: guildQueryKeys.all(guildId) });
			showNotice(
				roleId === '' ? `${gradeText(grade)}のロール対応を消した。` : `${gradeText(grade)}に「${roleLabel(roles, roleId)}」を割り当てた。`,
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
