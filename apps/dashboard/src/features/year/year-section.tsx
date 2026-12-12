import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { guildApi } from '../../api';
import { ApiError, errorMessage, errorText, isAuthStatus, readBody } from '../../api/error';
import { guildQueryKeys, membersQuery, settingsQuery, yearQuery } from '../../api/queries';
import { useAuthGuard, useRequireLogin } from '../../app/auth';
import { useGuild } from '../../app/guild';
import { useNotice } from '../../app/notice';
import { EmptyRow } from '../../components/empty-row';
import { fiscalYearOf, formatJst, gradeText, promotionFiscalYearOf, statusText } from '../../format';
import { plainMessage } from '../../plain-message';

type YearMutation = { kind: 'snapshot'; fiscalYear: number } | { kind: 'rollover'; fiscalYear: number };

export function YearSection() {
	const { guildId } = useGuild();
	const queryClient = useQueryClient();
	const { showNotice } = useNotice();
	const requireLogin = useRequireLogin();
	const settings = useQuery(settingsQuery(guildId)).data;
	const members = useQuery(membersQuery(guildId)).data ?? [];
	const startMonth = settings?.fiscalStartMonth ?? 4;
	const [fiscalYear, setFiscalYear] = useState<number | null>(null);
	const currentFiscalYear = fiscalYearOf(Date.now(), startMonth);
	const selectedFiscalYear = fiscalYear ?? currentFiscalYear;
	const rolloverFiscalYear = promotionFiscalYearOf(Date.now(), startMonth);
	const yearResult = useQuery(yearQuery(guildId, selectedFiscalYear));
	useAuthGuard(yearResult.error);

	const yearOptions = [currentFiscalYear - 1, currentFiscalYear, currentFiscalYear + 1];
	if (!yearOptions.includes(selectedFiscalYear)) {
		yearOptions.push(selectedFiscalYear);
		yearOptions.sort((a, b) => a - b);
	}

	const mutation = useMutation({
		mutationFn: async (input: YearMutation) => {
			const client = guildApi(guildId);
			if (input.kind === 'snapshot') {
				const response = await client.years[':fiscalYear'].snapshot.$post({ param: { fiscalYear: String(input.fiscalYear) } });
				if (isAuthStatus(response.status)) return requireLogin();
				const body = await readBody(response);
				if (!response.ok || typeof body.message !== 'string') {
					showNotice(errorMessage(body, '記録できなかった', response.status), true);
					return;
				}
				showNotice(`${input.fiscalYear}年度の履歴に記録した。`);
				await queryClient.invalidateQueries({ queryKey: guildQueryKeys.all(guildId) });
				return;
			}
			const response = await client.years[':fiscalYear'].rollover.$post({ param: { fiscalYear: String(input.fiscalYear) } });
			if (isAuthStatus(response.status)) return requireLogin();
			const body = await readBody(response);
			if (!response.ok || typeof body.message !== 'string') {
				showNotice(errorMessage(body, '一括進級を始められなかった', response.status), true);
				return;
			}
			showNotice(
				body.pendingId === null ? plainMessage(body.message) : '承認待ちに積んだ。承認待ちの欄で承認すると学年を進めて DM を送る。',
			);
			await queryClient.invalidateQueries({ queryKey: guildQueryKeys.all(guildId) });
		},
		onError: (error) => showNotice(errorText(error), true),
	});

	const snapshot = () => {
		if (!confirm(`${selectedFiscalYear}年度の履歴に今の登録情報を書く。既存の記録は上書きされ、備考は残る。いいか？`)) return;
		mutation.mutate({ kind: 'snapshot', fiscalYear: selectedFiscalYear });
	};

	const rollover = () => {
		if (
			!confirm(
				`${rolloverFiscalYear}年度の一括進級を承認待ちに積む。承認すると対象者の学年を1つ進め、変更者全員に DM で報告する。留年・院進・転科・退学などは、DM のリンクからそれぞれ更新する。人数分の時間がかかる。いいか？`,
			)
		)
			return;
		mutation.mutate({ kind: 'rollover', fiscalYear: rolloverFiscalYear });
	};

	const yearError = yearResult.error;
	const yearErrorText =
		yearError === null
			? null
			: yearError instanceof ApiError
				? `年度を取れなかった（${yearError.status}）`
				: `年度: ${errorText(yearError)}`;

	return (
		<section>
			<h2>年度</h2>
			<p className="note">
				スナップショットは、今の登録情報を選んだ「履歴の年度」に書く（既存の記録は上書き、備考は残る）。一括進級は履歴の年度とは別に、進級後の学年が属する年度（4月前なら翌年度）で行う。承認すると対象者の学年を先に進め、変更者へ更新リンク付きの
				DM を送る。留年・院進・転科・退学などは、本人がリンクから更新する。
			</p>
			<div className="filters">
				<label>
					履歴の年度
					<select id="fiscal-year" value={String(selectedFiscalYear)} onChange={(event) => setFiscalYear(Number(event.target.value))}>
						{yearOptions.map((year) => (
							<option key={year} value={String(year)}>
								{year}年度
							</option>
						))}
					</select>
				</label>
				<button id="year-snapshot" type="button" disabled={mutation.isPending} onClick={snapshot}>
					スナップショットを記録
				</button>
				<button id="year-rollover" type="button" className="primary" disabled={mutation.isPending} onClick={rollover}>
					{rolloverFiscalYear}年度の進級確認を始める
				</button>
			</div>
			<table id="year-records">
				<thead>
					<tr>
						<th>部員</th>
						<th>学年</th>
						<th>状態</th>
						<th>備考</th>
						<th>記録</th>
					</tr>
				</thead>
				<tbody>
					{yearErrorText !== null ? (
						<EmptyRow colSpan={5} className="error">
							{yearErrorText}
						</EmptyRow>
					) : yearResult.data === undefined ? null : yearResult.data.length === 0 ? (
						<EmptyRow colSpan={5}>この年度の記録はまだ無い。</EmptyRow>
					) : (
						yearResult.data.map((record) => (
							<tr key={`${record.discordId}:${record.recordedAt}`}>
								<td>{members.find((member) => member.discordId === record.discordId)?.displayName ?? record.discordId}</td>
								<td>{gradeText(record.grade)}</td>
								<td>{statusText(record.status)}</td>
								<td>{record.note ?? '-'}</td>
								<td>{formatJst(record.recordedAt)}</td>
							</tr>
						))
					)}
				</tbody>
			</table>
		</section>
	);
}
