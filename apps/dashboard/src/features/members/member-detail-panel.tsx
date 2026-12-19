import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { ApiError, errorMessage, errorText, isAuthError, isAuthStatus, readBody } from '../../api/error';
import { queryKeys, memberDetailQuery } from '../../api/queries';
import { useRequireLogin } from '../../app/auth';
import { useToast } from '../../app/toast';
import { EmptyRow } from '../../components/empty-row';
import { departmentCode, formatJst, gradeText, profileLabel, statusText } from '../../format';
import { plainMessage } from '../../plain-message';
import { Dialog } from '../../ui/dialog';
import { Select } from '../../ui/select';
import { BASE_GRADE_CHOICES } from './grade-choices';

type DetailMutation = { kind: 'grade'; grade: number | null } | { kind: 'sync' } | { kind: 'reset' };

function missingMemberMessage(body: Record<string, unknown>): string | null {
	return body.member === null && typeof body.message === 'string' ? body.message : null;
}

export function MemberDetailPanel({
	discordId,
	open: targetOpen,
	members,
	onClose,
	onPendingCreated,
}: {
	discordId: string;
	open: boolean;
	members: readonly { discordId: string; displayName: string }[];
	onClose: () => void;
	onPendingCreated: () => void;
}) {
	const queryClient = useQueryClient();
	const { showToast } = useToast();
	const requireLogin = useRequireLogin();
	const detailResult = useQuery(memberDetailQuery(discordId));
	const detail = detailResult.data;
	const detailError = detailResult.error;
	const [grade, setGrade] = useState('');
	const [open, setOpen] = useState(false);
	const openedRef = useRef(false);
	const selectRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		if (targetOpen) {
			openedRef.current = true;
			setOpen(true);
			return;
		}
		if (!openedRef.current) {
			onClose();
			return;
		}
		setOpen(false);
	}, [targetOpen, onClose]);

	useEffect(() => {
		if (detail === undefined) return;
		if (selectRef.current === document.activeElement) return;
		if (selectRef.current?.getAttribute('aria-expanded') === 'true') return;
		setGrade(detail.member.grade === null ? '' : String(detail.member.grade));
	}, [detail]);

	useEffect(() => {
		if (detailError === null) return;
		if (isAuthError(detailError)) {
			requireLogin();
			return;
		}
		if (detailError instanceof ApiError && detailError.status === 404) {
			showToast('部員が見つかりませんでした。');
			setOpen(false);
		}
	}, [detailError, requireLogin, showToast]);

	const memberName = members.find((member) => member.discordId === discordId)?.displayName ?? discordId;

	const mutation = useMutation({
		mutationFn: async (input: DetailMutation) => {
			const client = api;
			if (input.kind === 'grade') {
				const response = await client.members[':discordId'].grade.$put({ param: { discordId }, json: { grade: input.grade } });
				if (isAuthStatus(response.status)) return requireLogin();
				const body = await readBody(response);
				if (!response.ok) {
					showToast(errorMessage(body, '学年を保存できませんでした', response.status), true);
					return;
				}
				showToast(missingMemberMessage(body) ?? `${memberName} を ${gradeText(input.grade)} にしました。`);
				await queryClient.invalidateQueries({ queryKey: queryKeys.all() });
				return;
			}
			if (input.kind === 'sync') {
				const response = await client.members[':discordId'].sync.$post({ param: { discordId } });
				if (isAuthStatus(response.status)) return requireLogin();
				const body = await readBody(response);
				if (!response.ok) {
					showToast(`Discord と同期できませんでした（${response.status}）`, true);
					return;
				}
				const left = typeof body.left === 'number' ? body.left : 0;
				const reactivated = typeof body.reactivated === 'number' ? body.reactivated : 0;
				const enqueued = typeof body.enqueued === 'number' ? body.enqueued : 0;
				const parts = [
					left > 0 ? '脱退に遷移しました' : null,
					reactivated > 0 ? '在籍に戻しました' : null,
					enqueued > 0 ? '学年ロールの再同期を開始しました（順番に反映されます）' : null,
				].filter((part): part is string => part !== null);
				showToast(parts.length === 0 ? '変更はありませんでした。' : `同期しました（${parts.join('、')}）。`);
				await queryClient.invalidateQueries({ queryKey: queryKeys.all() });
				return;
			}
			const response = await client.members[':discordId'].reset.$post({ param: { discordId } });
			if (isAuthStatus(response.status)) return requireLogin();
			const body = await readBody(response);
			if (!response.ok || typeof body.message !== 'string') {
				showToast(errorMessage(body, '登録の削除を申請できませんでした', response.status), true);
				return;
			}
			showToast(
				body.pendingId === null
					? plainMessage(body.message, memberName)
					: '承認待ちに追加しました。右上のメニューから「承認待ち」を開いて承認してください。',
			);
			if (typeof body.pendingId === 'string') onPendingCreated();
			await queryClient.invalidateQueries({ queryKey: queryKeys.all() });
		},
		onError: (error) => showToast(errorText(error), true),
	});

	const busy = mutation.isPending;
	const errorTextValue =
		detailError === null || isAuthError(detailError) || (detailError instanceof ApiError && detailError.status === 404)
			? ''
			: detailError instanceof ApiError
				? `詳細を取得できませんでした（${detailError.status}）`
				: `詳細: ${errorText(detailError)}`;

	const reset = () => {
		if (
			!confirm(
				`${memberName} の登録を削除する申請をします。承認すると登録情報・個人情報・年度履歴・承認待ち・一括進級の対象・未処理のロール同期・学年ロールが削除されます。元に戻せません。よろしいですか？`,
			)
		)
			return;
		mutation.mutate({ kind: 'reset' });
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen) setOpen(false);
			}}
			onOpenChangeComplete={(nextOpen) => {
				if (!nextOpen) onClose();
			}}
			title="部員詳細"
		>
			<div id="member-detail">
				<p id="detail-error" className="note error" hidden={errorTextValue === ''}>
					{errorTextValue}
				</p>
				{detail === undefined ? null : (
					<>
						<header className="member-detail-header">
							<img className="member-detail-avatar" src={detail.avatarUrl} alt="" width={64} height={64} referrerPolicy="no-referrer" />
							<div className="member-detail-identity">
								<h3 className="member-detail-name">{detail.member.displayName}</h3>
								<p className="member-detail-username">{detail.member.username ? `@${detail.member.username}` : 'ユーザー名未取得'}</p>
								<div className="member-detail-badges">
									<span className="member-status-badge" data-status={detail.member.status}>
										{statusText(detail.member.status)}
									</span>
									<span className="member-grade" data-unknown={detail.member.grade === null || undefined}>
										{gradeText(detail.member.grade)}
									</span>
									{typeof detail.profile.department === 'string' && detail.profile.department !== '' ? (
										<span className="department" title={detail.profile.department}>
											{departmentCode(detail.profile.department)}
										</span>
									) : (
										<span className="member-detail-missing">学科未登録</span>
									)}
								</div>
							</div>
						</header>
						<dl id="detail-fields" className="member-detail-fields">
							<dt>承認</dt>
							<dd>{detail.member.approvedAt === null ? '-' : formatJst(detail.member.approvedAt)}</dd>
							<dt>参加</dt>
							<dd>{detail.member.joinedAt === null ? '-' : formatJst(detail.member.joinedAt)}</dd>
							{detail.member.status === 'left' ? (
								<>
									<dt>脱退</dt>
									<dd>{detail.member.leftAt === null ? '-' : formatJst(detail.member.leftAt)}</dd>
								</>
							) : null}
						</dl>
						<h3 className="member-detail-section-title">学年</h3>
						<p className="note">
							変更すると登録情報に反映され、学年ロールも順番に反映されます。在籍やロールのずれは下の「Discord と同期」で修正できます。
						</p>
						<div className="detail-actions">
							<Select
								id="detail-grade"
								ariaLabel="学年"
								triggerRef={selectRef}
								value={grade}
								disabled={busy}
								onValueChange={setGrade}
								options={BASE_GRADE_CHOICES.map((choice) => ({
									value: choice === null ? '' : String(choice),
									label: gradeText(choice),
								}))}
							/>
							<button
								id="detail-save"
								type="button"
								className="button primary"
								disabled={busy}
								onClick={() => mutation.mutate({ kind: 'grade', grade: grade === '' ? null : Number(grade) })}
							>
								保存
							</button>
						</div>
						<div className="detail-actions">
							<button id="detail-sync" type="button" className="button" disabled={busy} onClick={() => mutation.mutate({ kind: 'sync' })}>
								Discord と同期
							</button>
							<button id="detail-reset" type="button" className="button danger" disabled={busy} onClick={reset}>
								登録の削除を申請
							</button>
						</div>
						<h3 className="member-detail-section-title">個人情報</h3>
						<dl id="detail-profile" className="member-detail-profile">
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
						<h3 className="member-detail-section-title">一括進級の履歴</h3>
						<p className="note">一括進級で記録されます。手動の学年変更では記録されません。</p>
						<div className="member-detail-history">
							<table id="detail-history">
								<thead>
									<tr>
										<th>年度</th>
										<th>学年</th>
										<th>備考</th>
										<th>記録</th>
									</tr>
								</thead>
								<tbody>
									{detail.history.length === 0 ? (
										<EmptyRow colSpan={4} className="data-table-empty">
											一括進級の履歴はまだありません。
										</EmptyRow>
									) : (
										detail.history.map((record) => (
											<tr key={`${record.fiscalYear}:${record.recordedAt}`}>
												<td>{String(record.fiscalYear)}</td>
												<td>{gradeText(record.grade)}</td>
												<td>{record.note ?? '-'}</td>
												<td>{formatJst(record.recordedAt)}</td>
											</tr>
										))
									)}
								</tbody>
							</table>
						</div>
					</>
				)}
			</div>
		</Dialog>
	);
}
