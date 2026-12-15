import { useQuery } from '@tanstack/react-query';
import { roleQueueQuery, rolesQuery } from '../../api/queries';
import { DescriptionList, type DescriptionRow } from '../../components/description-list';
import { EmptyRow } from '../../components/empty-row';
import { compactTimeAgo, formatJst } from '../../format';
import { roleLabelWithAvailability } from '../../grade-roles';
import { useNow } from '../../use-now';

const QUEUE_STATE_LABELS: Record<string, string> = { queued: '待ち', done: '完了', failed: '失敗' };
const ROLE_OP_LABELS: Record<string, string> = { add: '付与', remove: '解除' };

export function QueueSection() {
	const roleQueue = useQuery(roleQueueQuery).data;
	const roles = useQuery(rolesQuery).data?.roles;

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
				「Discord と同期」で積まれた学年ロールの再同期とロール付与・解除を1人ずつ順に処理し、下の一覧に表示します。同期は部員一覧の「Discord
				と同期」から実行します。学年不明・対応なし・対応先削除済みの人は判定できないため自動では同期しません（既存の学年ロールを自動で外すこともありません）。対応先のロールが削除済みでも、対応は変更しません。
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
