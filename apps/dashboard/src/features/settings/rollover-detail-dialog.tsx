import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { errorMessage, errorText, isAuthStatus, readBody } from '../../api/error';
import { queryKeys, membersQuery, rolloverStatusQuery, settingsQuery } from '../../api/queries';
import { useAuthGuard, useRequireLogin } from '../../app/auth';
import { useToast } from '../../app/toast';
import { EmptyRow } from '../../components/empty-row';
import { formatJst, gradeText, promotionFiscalYearOf } from '../../format';
import { plainMessage } from '../../plain-message';
import { Dialog } from '../../ui/dialog';
import { useNow } from '../../use-now';

const DM_STATE_TEXT: Record<string, string> = {
	pending: '送信待ち',
	sent: '送信済み',
	failed: '送信失敗',
};

const CHOICE_TEXT: Record<string, string> = {
	auto: '一括進級で反映',
	confirm: '確認済み',
	stay: '留年',
	graduate: '卒業',
	correct: '修正済み',
	other: 'その他',
	unanswered: '未回答',
};

export function RolloverDetailDialog({
	open,
	onOpenChange,
	onPendingCreated,
	onOpenMember,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onPendingCreated: () => void;
	onOpenMember: (discordId: string) => void;
}) {
	const queryClient = useQueryClient();
	const { showToast } = useToast();
	const requireLogin = useRequireLogin();
	const settings = useQuery({ ...settingsQuery, enabled: open }).data;
	const members = useQuery({ ...membersQuery, enabled: open }).data ?? [];
	const now = useNow();
	const startMonth = settings?.fiscalStartMonth ?? 4;
	const rolloverFiscalYear = promotionFiscalYearOf(now, startMonth);
	const rolloverStatusResult = useQuery({ ...rolloverStatusQuery(rolloverFiscalYear), enabled: open });
	const rolloverStatus = rolloverStatusResult.data;
	useAuthGuard(rolloverStatusResult.error);

	const mutation = useMutation({
		mutationFn: async (fiscalYear: number) => {
			const response = await api.years[':fiscalYear'].rollover.$post({ param: { fiscalYear: String(fiscalYear) } });
			if (isAuthStatus(response.status)) return requireLogin();
			const body = await readBody(response);
			if (!response.ok || typeof body.message !== 'string') {
				showToast(errorMessage(body, '一括進級を開始できませんでした', response.status), true);
				return;
			}
			if (body.pendingId === null) {
				showToast(plainMessage(body.message));
			} else {
				const channelConfigured = typeof settings?.approvalChannelId === 'string';
				showToast(
					channelConfigured
						? '承認待ちに追加しました。承認すると、学年を進めて DM を送信します。'
						: '承認待ちに追加しました。承認すると、学年を進めて DM を送信します。Discord のチャンネルにも通知するには、設定で承認待ちの通知先を選んでください。',
				);
				onPendingCreated();
			}
			await queryClient.invalidateQueries({ queryKey: queryKeys.all() });
		},
		onError: (error) => showToast(errorText(error), true),
	});

	const rollover = () => {
		if (
			!confirm(
				`${rolloverFiscalYear}年度の一括進級を承認待ちに追加します。承認すると対象者の学年を1つ進め、対象者全員に DM で通知します。留年・院進・転科・退学などの場合は、DM のリンクからそれぞれ更新してください。人数分の時間がかかります。よろしいですか？`,
			)
		)
			return;
		mutation.mutate(rolloverFiscalYear);
	};

	const openCampaign = rolloverStatus?.open ?? null;
	const yearCampaign = rolloverStatus?.campaign ?? null;
	const openExpired = openCampaign !== null && openCampaign.deadlineAt <= now;
	const rolloverBlocked =
		yearCampaign !== null || (openCampaign !== null && !openExpired && openCampaign.fiscalYear !== rolloverFiscalYear);

	let rolloverStatusText: string | null = null;
	if (yearCampaign !== null) {
		rolloverStatusText =
			yearCampaign.closedAt === null
				? `${yearCampaign.fiscalYear}年度の一括進級は実行中です（更新期限 ${formatJst(yearCampaign.deadlineAt)}）。承認済みで、対象者の学年は反映済みです。新しい承認依頼は送信されません。`
				: `${yearCampaign.fiscalYear}年度の一括進級は実行済みです（終了 ${formatJst(yearCampaign.closedAt)}）。やり直す場合は、部員詳細で学年を直してください。`;
	} else if (openCampaign !== null) {
		rolloverStatusText = openExpired
			? `${openCampaign.fiscalYear}年度の一括進級は更新期限（${formatJst(openCampaign.deadlineAt)}）を過ぎています。始め直すと締め切ってから新しく始めます。`
			: `${openCampaign.fiscalYear}年度の一括進級が実行中です（更新期限 ${formatJst(openCampaign.deadlineAt)}）。終わるまで新しく始められません。`;
	}

	const rolloverLabel =
		yearCampaign === null
			? `${rolloverFiscalYear}年度の一括進級を始める`
			: yearCampaign.closedAt === null
				? `${yearCampaign.fiscalYear}年度の一括進級は実行中です`
				: `${yearCampaign.fiscalYear}年度の一括進級は実行済みです`;

	const previewTargets = rolloverStatus?.previewTargets ?? [];
	const targets = rolloverStatus?.targets ?? [];
	const memberName = (discordId: string) => members.find((member) => member.discordId === discordId)?.displayName ?? discordId;

	return (
		<Dialog
			open={open}
			onOpenChange={onOpenChange}
			title="年次更新"
			description="一括進級の流れの確認と、対象・進み具合の確認、手動での開始ができます。"
		>
			<ol className="rollover-flow">
				<li>承認待ちを作成します。自動で始める場合（設定でオン）は年度開始月の1日に自動で、下のボタンからは今すぐ手動で作成できます。</li>
				<li>管理者が承認待ちを承認します。</li>
				<li>承認すると、対象者の学年を1つ進め、更新リンク付きの DM を全員に送信します。</li>
				<li>本人は DM のリンクから回答します。留年・院進・転科・退学などの場合も、そこから更新します。</li>
				<li>履歴は部員詳細の「一括進級の履歴」で確認できます。</li>
			</ol>
			<p className="note">
				一括進級は、進級後の学年が属する年度（4月前なら翌年度）で行います。対象は在籍していて学年が学部1年〜修士2年の人で、下に対象者と内訳を表示します。
			</p>
			{yearCampaign === null && rolloverStatus !== undefined ? (
				<p className="note">
					{previewTargets.length === 0
						? '一括進級の対象者はいません（在籍していて学年が学部1年〜修士2年の人が対象です）。'
						: `対象 ${previewTargets.length} 名: ${rolloverStatus.transitions
								.map((transition) => `${gradeText(transition.from)} → ${gradeText(transition.to)} ${transition.count} 名`)
								.join('、')}`}
					{rolloverStatus.excludedCount > 0
						? ` 対象外 ${rolloverStatus.excludedCount} 名（学年不明・OB・OG など対象外の在籍者）。必要なら部員詳細で学年を直してください。`
						: ''}
				</p>
			) : null}
			<div className="filters">
				<button
					id="promotion-rollover"
					type="button"
					className="primary"
					disabled={
						mutation.isPending || rolloverBlocked || (yearCampaign === null && rolloverStatus !== undefined && previewTargets.length === 0)
					}
					onClick={rollover}
				>
					{rolloverLabel}
				</button>
			</div>
			{rolloverStatusText === null ? null : (
				<p id="promotion-rollover-status" className="note">
					{rolloverStatusText}
				</p>
			)}
			{yearCampaign !== null ? (
				<table id="promotion-targets">
					<thead>
						<tr>
							<th>部員</th>
							<th>学年</th>
							<th>DM</th>
							<th>回答</th>
							<th>操作</th>
						</tr>
					</thead>
					<tbody>
						{targets.length === 0 ? (
							<EmptyRow colSpan={5}>対象者はいません。</EmptyRow>
						) : (
							targets.map((target) => (
								<tr key={target.discordId}>
									<td>
										{memberName(target.discordId)}
										{target.note !== null ? <small className="note"> {target.note}</small> : null}
									</td>
									<td>
										{gradeText(target.gradeFrom)} → {gradeText(target.gradeTo)}
									</td>
									<td>
										{DM_STATE_TEXT[target.dmState] ?? target.dmState}
										{target.dmError !== null ? <small className="note"> {target.dmError}</small> : null}
									</td>
									<td>
										{target.answeredAt === null || target.choice === 'unanswered'
											? '未回答'
											: `${target.choice !== null ? (CHOICE_TEXT[target.choice] ?? target.choice) : '回答済み'} ${formatJst(target.answeredAt)}`}
									</td>
									<td>
										<button
											type="button"
											aria-label={`${memberName(target.discordId)} の詳細を開く`}
											onClick={() => onOpenMember(target.discordId)}
										>
											詳細
										</button>
									</td>
								</tr>
							))
						)}
					</tbody>
				</table>
			) : null}
		</Dialog>
	);
}
