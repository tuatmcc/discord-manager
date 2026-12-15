import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { errorText, isAuthStatus, readBody } from '../../api/error';
import { queryKeys, roleQueueQuery, rolesQuery, rolesQueryKey } from '../../api/queries';
import { useRequireLogin } from '../../app/auth';
import { useToast } from '../../app/toast';
import { DescriptionList, type DescriptionRow } from '../../components/description-list';
import { EmptyRow } from '../../components/empty-row';
import { compactTimeAgo, formatJst } from '../../format';
import { roleLabelWithAvailability } from '../../grade-roles';
import { useNow } from '../../use-now';

const QUEUE_STATE_LABELS: Record<string, string> = { queued: '待ち', done: '完了', failed: '失敗' };
const ROLE_OP_LABELS: Record<string, string> = { add: '付与', remove: '解除' };

export function QueueSection() {
	const queryClient = useQueryClient();
	const { showToast } = useToast();
	const requireLogin = useRequireLogin();
	const roleQueue = useQuery(roleQueueQuery).data;
	const roles = useQuery(rolesQuery).data?.roles;

	const resync = useMutation({
		mutationFn: async () => {
			const response = await api['sync-roles'].$post();
			if (isAuthStatus(response.status)) return requireLogin();
			const body = await readBody(response);
			if (!response.ok || typeof body.enqueued !== 'number') {
				showToast(`再同期をキューに追加できませんでした（${response.status}）`, true);
				return;
			}
			showToast(
				body.enqueued === 0
					? '全員がすでに再同期待ちです。順に処理します。'
					: `${body.enqueued} 人を再同期キューに追加しました。順に処理します。`,
			);
			await queryClient.invalidateQueries({ queryKey: queryKeys.all() });
			await queryClient.invalidateQueries({ queryKey: rolesQueryKey });
		},
		onError: (error) => showToast(errorText(error), true),
	});

	const rows: DescriptionRow[] =
		roleQueue === undefined
			? []
			: [
					{ label: '待ち', value: String(roleQueue.queue.queued) },
					{ label: '完了', value: String(roleQueue.queue.done) },
					{ label: '失敗', value: String(roleQueue.queue.failed), className: roleQueue.queue.failed > 0 ? 'error' : undefined },
					{ label: '再同期待ち', value: String(roleQueue.queue.resyncing) },
					{
						label: '再同期の失敗',
						value: String(roleQueue.queue.resyncFailed),
						className: roleQueue.queue.resyncFailed > 0 ? 'error' : undefined,
					},
				];

	const jobs = roleQueue?.jobs;
	const now = useNow();

	return (
		<section>
			<h2>ロール同期キュー</h2>
			<p className="note">
				全員分の登録情報の学年と Discord
				のロールを突き合わせ直します。1人ずつ順に処理し、差分は下の一覧に表示されます。学年とロールの対応を保存したときはその学年だけ自動で積まれるので、このボタンは
				Discord
				側でロールが外れたときの一括修復に使います。学年不明・対応なし・対応先削除済みの人は判定できないため自動では同期しません（既存の学年ロールを自動で外すこともありません）。対応先のロールが削除済みでも、対応は変更しません。
				<button id="resync" type="button" className="primary" disabled={resync.isPending} onClick={() => resync.mutate()}>
					全員を再同期
				</button>
			</p>
			<DescriptionList id="queue" rows={rows} />
			<table id="jobs">
				<thead>
					<tr>
						<th>部員</th>
						<th>操作</th>
						<th>ロール</th>
						<th>状態</th>
						<th>試行</th>
						<th>最後のエラー</th>
						<th>更新</th>
					</tr>
				</thead>
				<tbody>
					{jobs === undefined ? null : jobs.length === 0 ? (
						<EmptyRow colSpan={7}>キューは空です。</EmptyRow>
					) : (
						jobs.map((job) => (
							<tr key={job.id}>
								<td>{job.displayName ?? job.discordId}</td>
								<td>{ROLE_OP_LABELS[job.op] ?? job.op}</td>
								<td>{roleLabelWithAvailability(roles ?? null, job.roleId)}</td>
								<td className={job.state === 'failed' ? 'error' : undefined}>{QUEUE_STATE_LABELS[job.state] ?? job.state}</td>
								<td>{String(job.attempts)}</td>
								<td>{job.lastError ?? '-'}</td>
								<td>{`${formatJst(job.updatedAt)}（${compactTimeAgo(now - job.updatedAt)}）`}</td>
							</tr>
						))
					)}
				</tbody>
			</table>
		</section>
	);
}
