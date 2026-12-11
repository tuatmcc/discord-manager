import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { guildApi } from '../../api';
import { ApiError, errorMessage, errorText, isAuthError, isAuthStatus, readBody } from '../../api/error';
import { guildQueryKeys, memberDetailQuery } from '../../api/queries';
import { useRequireLogin } from '../../app/auth';
import { useGuild } from '../../app/guild';
import { useNotice } from '../../app/notice';
import { EmptyRow } from '../../components/empty-row';
import { formatJst, gradeText, profileLabel, statusText } from '../../format';
import { plainMessage } from '../../plain-message';
import { BASE_GRADE_CHOICES } from './grade-choices';

type DetailMutation = { kind: 'grade'; grade: number | null } | { kind: 'leave' } | { kind: 'sync' } | { kind: 'reset' };

function missingMemberMessage(body: Record<string, unknown>): string | null {
	return body.member === null && typeof body.message === 'string' ? body.message : null;
}

export function MemberDetailPanel({
	discordId,
	members,
	onClose,
}: {
	discordId: string;
	members: readonly { discordId: string; displayName: string }[];
	onClose: () => void;
}) {
	const { guildId } = useGuild();
	const queryClient = useQueryClient();
	const { showNotice } = useNotice();
	const requireLogin = useRequireLogin();
	const detailResult = useQuery(memberDetailQuery(guildId, discordId));
	const detail = detailResult.data;
	const detailError = detailResult.error;
	const [grade, setGrade] = useState('');
	const selectRef = useRef<HTMLSelectElement>(null);

	useEffect(() => {
		if (detail === undefined) return;
		if (selectRef.current === document.activeElement) return;
		setGrade(detail.member.grade === null ? '' : String(detail.member.grade));
	}, [detail]);

	useEffect(() => {
		if (detailError === null) return;
		if (isAuthError(detailError)) {
			requireLogin();
			return;
		}
		if (detailError instanceof ApiError && detailError.status === 404) {
			showNotice('部員が見つからなかった。');
			onClose();
		}
	}, [detailError, requireLogin, showNotice, onClose]);

	const memberName = members.find((member) => member.discordId === discordId)?.displayName ?? discordId;

	const mutation = useMutation({
		mutationFn: async (input: DetailMutation) => {
			const client = guildApi(guildId);
			if (input.kind === 'grade') {
				const response = await client.members[':discordId'].grade.$put({ param: { discordId }, json: { grade: input.grade } });
				if (isAuthStatus(response.status)) return requireLogin();
				const body = await readBody(response);
				if (!response.ok) {
					showNotice(errorMessage(body, '学年を保存できなかった', response.status), true);
					return;
				}
				showNotice(missingMemberMessage(body) ?? `${memberName} を ${gradeText(input.grade)} にした。`);
				await queryClient.invalidateQueries({ queryKey: guildQueryKeys.all(guildId) });
				return;
			}
			if (input.kind === 'leave') {
				const response = await client.members[':discordId'].leave.$post({ param: { discordId } });
				if (isAuthStatus(response.status)) return requireLogin();
				const body = await readBody(response);
				if (!response.ok) {
					showNotice(errorMessage(body, '退部にできなかった', response.status), true);
					return;
				}
				showNotice(missingMemberMessage(body) ?? `${memberName} を退部にした。`);
				await queryClient.invalidateQueries({ queryKey: guildQueryKeys.all(guildId) });
				return;
			}
			if (input.kind === 'sync') {
				const response = await client.members[':discordId']['sync-roles'].$post({ param: { discordId } });
				if (isAuthStatus(response.status)) return requireLogin();
				const body = await readBody(response);
				if (!response.ok) {
					showNotice(`同期を積めなかった（${response.status}）`, true);
					return;
				}
				const queued = typeof body.queued === 'number' ? body.queued : 0;
				showNotice(queued === 0 ? 'ロールの差分は無い。' : `${queued} 件のロール変更をキューに積んだ。`);
				await queryClient.invalidateQueries({ queryKey: guildQueryKeys.all(guildId) });
				return;
			}
			const response = await client.members[':discordId'].reset.$post({ param: { discordId } });
			if (isAuthStatus(response.status)) return requireLogin();
			const body = await readBody(response);
			if (!response.ok || typeof body.message !== 'string') {
				showNotice(errorMessage(body, 'リセットを申請できなかった', response.status), true);
				return;
			}
			showNotice(body.pendingId === null ? plainMessage(body.message, memberName) : '承認待ちに積んだ。承認待ちの欄で承認してくれ。');
			await queryClient.invalidateQueries({ queryKey: guildQueryKeys.all(guildId) });
		},
		onError: (error) => showNotice(errorText(error), true),
	});

	const busy = mutation.isPending;
	const leaveDisabled = busy || detail?.member.status === 'left';
	const errorTextValue =
		detailError === null || isAuthError(detailError) || (detailError instanceof ApiError && detailError.status === 404)
			? ''
			: detailError instanceof ApiError
				? `詳細を取れなかった（${detailError.status}）`
				: `詳細: ${errorText(detailError)}`;

	const leave = () => {
		if (!confirm(`${memberName} を退部にする。登録情報とロールに反映する。いいか？`)) return;
		mutation.mutate({ kind: 'leave' });
	};

	const reset = () => {
		if (
			!confirm(
				`${memberName} の登録リセットを申請する。承認すると登録情報・個人情報・年度履歴・承認待ち・進級確認の対象・未処理のロールジョブ・学年ロールが消える。取り返しがつかない。いいか？`,
			)
		)
			return;
		mutation.mutate({ kind: 'reset' });
	};

	return (
		<>
			<h2>部員詳細</h2>
			<p id="detail-error" className="note error" hidden={errorTextValue === ''}>
				{errorTextValue}
			</p>
			{detail === undefined ? null : (
				<>
					<dl id="detail-fields">
						<dt>表示名</dt>
						<dd>{detail.member.displayName}</dd>
						<dt>状態</dt>
						<dd>{statusText(detail.member.status)}</dd>
						<dt>承認</dt>
						<dd>{detail.member.approvedAt === null ? '-' : formatJst(detail.member.approvedAt)}</dd>
						<dt>参加</dt>
						<dd>{detail.member.joinedAt === null ? '-' : formatJst(detail.member.joinedAt)}</dd>
					</dl>
					<h3>学年</h3>
					<p className="note">変えると登録情報に反映し、学年ロールをキューに積む。ロールは下の「ロールを同期」でずれを直せる。</p>
					<div className="detail-actions">
						<select
							id="detail-grade"
							ref={selectRef}
							aria-label="学年"
							value={grade}
							disabled={busy}
							onChange={(event) => setGrade(event.target.value)}
						>
							{BASE_GRADE_CHOICES.map((choice) => (
								<option key={choice === null ? 'none' : choice} value={choice === null ? '' : String(choice)}>
									{gradeText(choice)}
								</option>
							))}
						</select>
						<button
							id="detail-save"
							type="button"
							disabled={busy}
							onClick={() => mutation.mutate({ kind: 'grade', grade: grade === '' ? null : Number(grade) })}
						>
							保存
						</button>
					</div>
					<div className="detail-actions">
						<button id="detail-sync" type="button" disabled={busy} onClick={() => mutation.mutate({ kind: 'sync' })}>
							ロールを同期
						</button>
						<button id="detail-leave" type="button" disabled={leaveDisabled} onClick={leave}>
							退部にする
						</button>
						<button id="detail-reset" type="button" disabled={busy} onClick={reset}>
							登録リセットを申請
						</button>
						<button id="detail-close" type="button" onClick={onClose}>
							閉じる
						</button>
					</div>
					<h3>個人情報</h3>
					<p className="note">個人情報はマスクした値だけを出す。生の値は API から返らない。</p>
					<dl id="detail-profile">
						{Object.entries(detail.profile).length === 0 ? (
							<>
								<dt>個人情報</dt>
								<dd>未登録</dd>
							</>
						) : (
							Object.entries(detail.profile).flatMap(([key, value]) => [
								<dt key={`${key}:label`}>{profileLabel(key)}</dt>,
								<dd key={`${key}:value`}>{value ?? '未入力'}</dd>,
							])
						)}
					</dl>
					<h3>年度履歴</h3>
					<table id="detail-history">
						<thead>
							<tr>
								<th>年度</th>
								<th>学年</th>
								<th>備考</th>
							</tr>
						</thead>
						<tbody>
							{detail.history.length === 0 ? (
								<EmptyRow colSpan={3}>年度の履歴はまだ無い。</EmptyRow>
							) : (
								detail.history.map((record) => (
									<tr key={`${record.fiscalYear}:${record.recordedAt}`}>
										<td>{String(record.fiscalYear)}</td>
										<td>{gradeText(record.grade)}</td>
										<td>{record.note ?? '-'}</td>
									</tr>
								))
							)}
						</tbody>
					</table>
				</>
			)}
		</>
	);
}
