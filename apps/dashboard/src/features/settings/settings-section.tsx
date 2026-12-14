import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { AssignableRole, Channel, Settings, MissingGradeRole } from '../../api';
import { api } from '../../api';
import { errorMessage, errorText, isAuthStatus, readBody } from '../../api/error';
import { channelsQuery, queryKeys, rolesQuery, rolesQueryKey, settingsQuery } from '../../api/queries';
import { useRequireLogin } from '../../app/auth';
import { useNotice } from '../../app/notice';
import { DescriptionList } from '../../components/description-list';
import { gradeText } from '../../format';
import { gradeRoleChangeConflict, gradeRoleOptions, gradeRoleRowGrades, roleLabel } from '../../grade-roles';
import { DataTable } from '../../ui/data-table';
import { Section } from '../../ui/section';
import { Select } from '../../ui/select';
import { UnsavedChangesBar } from '../../ui/unsaved-changes-bar';
import { RolloverDetailDialog } from './rollover-detail-dialog';

type SettingsChanges = {
	approvalChannelId: string | null;
	gradeRoles: { grade: number; roleId: string }[];
	autoRollover: boolean | null;
};

export function SettingsSection({
	onPendingCreated,
	onOpenMember,
}: {
	onPendingCreated: () => void;
	onOpenMember: (discordId: string) => void;
}) {
	const settings = useQuery(settingsQuery).data;
	const rolesData = useQuery(rolesQuery).data;
	const roles = rolesData?.roles;
	const missingGradeRoles = rolesData?.missingGradeRoles ?? [];
	const channels = useQuery(channelsQuery).data;
	const queryClient = useQueryClient();
	const { showNotice } = useNotice();
	const requireLogin = useRequireLogin();
	const [approvalDraft, setApprovalDraft] = useState<string | null>(null);
	const [gradeDrafts, setGradeDrafts] = useState<Record<number, string>>({});
	const [autoRolloverDraft, setAutoRolloverDraft] = useState<boolean | null>(null);
	const [rolloverDetailOpen, setRolloverDetailOpen] = useState(false);
	const savedApprovalChannelId = settings?.approvalChannelId ?? '';
	const savedAutoRollover = settings?.autoRollover ?? false;

	const changeGradeRole = (grade: number, roleId: string) => {
		setGradeDrafts((current) => {
			const next = { ...current };
			if (roleId === (settings?.gradeRoleIds[grade] ?? '')) delete next[grade];
			else next[grade] = roleId;
			return next;
		});
	};

	const discardDrafts = () => {
		setApprovalDraft(null);
		setGradeDrafts({});
		setAutoRolloverDraft(null);
	};

	const pendingCount = (approvalDraft === null ? 0 : 1) + Object.keys(gradeDrafts).length + (autoRolloverDraft === null ? 0 : 1);

	const save = useMutation({
		mutationFn: async (changes: SettingsChanges) => {
			const conflict = gradeRoleChangeConflict(settings?.gradeRoleIds ?? {}, changes.gradeRoles);
			if (conflict !== null) {
				showNotice(
					`${gradeText(conflict.grade)}と${gradeText(conflict.otherGrade)}の両方に「${roleLabel(roles ?? null, conflict.roleId)}」が選ばれています。1つのロールは1つの学年にだけ割り当てられます。`,
					true,
				);
				return;
			}

			const client = api;
			const path = client.settings['grade-roles'][':grade'];
			const applySettings = (next: unknown) => queryClient.setQueryData(queryKeys.settings(), next as Settings);
			if (changes.autoRollover !== null) {
				const response = await client.settings['auto-rollover'].$put({ json: { autoRollover: changes.autoRollover } });
				if (isAuthStatus(response.status)) return requireLogin();
				const body = await readBody(response);
				if (!response.ok || body.settings === undefined) {
					showNotice(errorMessage(body, '保存できませんでした', response.status), true);
					return;
				}
				applySettings(body.settings);
			}
			if (changes.approvalChannelId !== null) {
				const approvalPath = client.settings['approval-channel'];
				const response =
					changes.approvalChannelId === ''
						? await approvalPath.$delete()
						: await approvalPath.$put({ json: { channelId: changes.approvalChannelId } });
				if (isAuthStatus(response.status)) return requireLogin();
				const body = await readBody(response);
				if (!response.ok || body.settings === undefined) {
					showNotice(errorMessage(body, '保存できませんでした', response.status), true);
					return;
				}
				applySettings(body.settings);
			}
			for (const { grade } of changes.gradeRoles) {
				const response = await path.$delete({ param: { grade: String(grade) } });
				if (isAuthStatus(response.status)) return requireLogin();
				const body = await readBody(response);
				if (!response.ok || body.settings === undefined) {
					showNotice(errorMessage(body, '保存できませんでした', response.status), true);
					return;
				}
				applySettings(body.settings);
			}
			for (const { grade, roleId } of changes.gradeRoles) {
				if (roleId === '') continue;
				const response = await path.$put({ param: { grade: String(grade) }, json: { roleId } });
				if (isAuthStatus(response.status)) return requireLogin();
				const body = await readBody(response);
				if (!response.ok || body.settings === undefined) {
					showNotice(errorMessage(body, '保存できませんでした', response.status), true);
					return;
				}
				applySettings(body.settings);
			}
			discardDrafts();
			await queryClient.invalidateQueries({ queryKey: queryKeys.all() });
			await queryClient.invalidateQueries({ queryKey: rolesQueryKey });
			showNotice(savedNotice(changes, roles ?? null, channels ?? []));
		},
		onError: (error) => showNotice(errorText(error), true),
	});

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
			{settings === undefined ? null : (
				<ApprovalChannelTable
					channelId={approvalDraft ?? savedApprovalChannelId}
					channels={channels}
					disabled={save.isPending}
					onChange={(channelId) => setApprovalDraft(channelId === savedApprovalChannelId ? null : channelId)}
				/>
			)}
			<h3>学年とロールの対応</h3>
			<p className="note">
				登録情報の学年に応じて付与する Discord ロールです。候補はサーバーのロール一覧から @everyone と連携アプリのロール、bot
				の持つ最高位のロール以上を除いたものです。保存すると、その学年の部員のロールをその場で再同期キューに積みます。同じロールは1つの学年にだけ割り当てられ、重複したまま保存しようとするとエラーになります。
			</p>
			{missingGradeRoles.length > 0 ? <MissingGradeRolesNotice missing={missingGradeRoles} /> : null}
			{settings === undefined || roles === undefined ? null : (
				<GradeRoleTable settings={settings} roles={roles} drafts={gradeDrafts} disabled={save.isPending} onChange={changeGradeRole} />
			)}
			<h3>年次更新</h3>
			<p className="note">
				オンにすると、年度開始月の1日に一括進級の承認待ちを自動で追加します。実際の進級は管理者が承認したときだけ行います。年度の途中でオンにしても、その場では追加されず、次に年度開始月の1日になったときにだけ追加します。今すぐ始めたい場合や対象を確認したい場合は、「詳細を見る」から流れの確認と手動での開始ができます。
			</p>
			{settings === undefined ? null : (
				<label className="check">
					<input
						type="checkbox"
						checked={autoRolloverDraft ?? savedAutoRollover}
						disabled={save.isPending}
						onChange={(event) => setAutoRolloverDraft(event.target.checked === savedAutoRollover ? null : event.target.checked)}
					/>
					自動で始める（年度開始月に承認待ちを自動作成）
				</label>
			)}
			<p>
				<button type="button" onClick={() => setRolloverDetailOpen(true)}>
					詳細を見る
				</button>
			</p>
			{rolloverDetailOpen ? (
				<RolloverDetailDialog
					open={rolloverDetailOpen}
					onOpenChange={setRolloverDetailOpen}
					onPendingCreated={onPendingCreated}
					onOpenMember={onOpenMember}
				/>
			) : null}
			<UnsavedChangesBar
				count={pendingCount}
				saving={save.isPending}
				onSave={() =>
					save.mutate({
						approvalChannelId: approvalDraft,
						gradeRoles: Object.entries(gradeDrafts).map(([grade, roleId]) => ({ grade: Number(grade), roleId })),
						autoRollover: autoRolloverDraft,
					})
				}
				onCancel={discardDrafts}
			/>
		</Section>
	);
}

function savedNotice(changes: SettingsChanges, roles: readonly AssignableRole[] | null, channels: readonly Channel[]): string {
	const resynced = changes.gradeRoles.length > 0 ? '対象の部員はロール同期キューで反映されます。' : '';
	if (changes.approvalChannelId === null && changes.gradeRoles.length === 0 && changes.autoRollover !== null) {
		return changes.autoRollover
			? '年度開始月の1日に一括進級の承認待ちを自動で追加するようにしました。実際の進級は承認したときだけ行います。'
			: '年度開始月の1日に一括進級の承認待ちを自動で追加しないようにしました。';
	}
	if (changes.approvalChannelId !== null && changes.gradeRoles.length === 0) {
		if (changes.approvalChannelId === '') return '承認依頼を送信しないようにしました。';
		const name = channels.find((channel) => channel.id === changes.approvalChannelId)?.name ?? changes.approvalChannelId;
		return `承認依頼を #${name} に送信するようにしました。`;
	}
	if (changes.approvalChannelId === null && changes.gradeRoles.length === 1) {
		const change = changes.gradeRoles[0];
		if (change !== undefined) {
			return [
				change.roleId === ''
					? `${gradeText(change.grade)}のロールの対応を削除しました。`
					: `${gradeText(change.grade)}に「${roleLabel(roles, change.roleId)}」を割り当てました。`,
				resynced,
			]
				.filter(Boolean)
				.join('');
		}
	}
	return ['設定を保存しました。', resynced].filter(Boolean).join('');
}

function MissingGradeRolesNotice({ missing }: { missing: readonly MissingGradeRole[] }) {
	const list = missing.map(({ grade, roleId }) => `${gradeText(grade)}（ロール ${roleId}）`).join('、');
	return (
		<p className="note error">
			Discord に存在しないロールが対応に残っています: {list}
			。別のロールに割り当て直すか、対応を削除してください。
		</p>
	);
}

function ApprovalChannelTable({
	channelId,
	channels,
	disabled,
	onChange,
}: {
	channelId: string;
	channels: Channel[] | undefined;
	disabled: boolean;
	onChange: (channelId: string) => void;
}) {
	const options = channels ?? [];
	const known = options.some((channel) => channel.id === channelId);
	return (
		<DataTable
			rows={[channelId]}
			rowKey={() => 'approval-channel'}
			columns={[
				{
					header: 'チャンネル',
					cell: (value) => (
						<Select
							ariaLabel="承認待ちを送るチャンネル"
							value={value}
							disabled={disabled}
							onValueChange={onChange}
							options={[
								{ value: '', label: '（未設定）' },
								...options.map((channel) => ({ value: channel.id, label: `#${channel.name}` })),
								...(value !== '' && !known ? [{ value, label: `不明なチャンネル（${value}）` }] : []),
							]}
						/>
					),
				},
			]}
		/>
	);
}

function GradeRoleTable({
	settings,
	roles,
	drafts,
	disabled,
	onChange,
}: {
	settings: Settings;
	roles: AssignableRole[];
	drafts: Record<number, string>;
	disabled: boolean;
	onChange: (grade: number, roleId: string) => void;
}) {
	return (
		<DataTable
			rows={gradeRoleRowGrades(settings.gradeRoleIds)}
			rowKey={(grade) => String(grade)}
			columns={[
				{ header: '学年', cell: (grade) => gradeText(grade) },
				{
					header: 'ロール',
					cell: (grade) => {
						const value = drafts[grade] ?? settings.gradeRoleIds[grade] ?? '';
						return (
							<Select
								ariaLabel={`${gradeText(grade)}のロール`}
								value={value}
								disabled={disabled}
								onValueChange={(roleId) => onChange(grade, roleId)}
								options={gradeRoleOptions({ grade, currentRoleId: value, roles })}
							/>
						);
					},
				},
			]}
		/>
	);
}
