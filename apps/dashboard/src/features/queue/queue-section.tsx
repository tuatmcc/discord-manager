import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { guildApi } from '../../api';
import { errorText, isAuthStatus, readBody } from '../../api/error';
import { guildQueryKeys, roleQueueQuery, rolesQuery, rolesQueryKey } from '../../api/queries';
import { useRequireLogin } from '../../app/auth';
import { useGuild } from '../../app/guild';
import { useNotice } from '../../app/notice';
import { DescriptionList, type DescriptionRow } from '../../components/description-list';
import { EmptyRow } from '../../components/empty-row';
import { compactTime, formatJst } from '../../format';
import { roleLabelWithAvailability } from '../../grade-roles';
import { useNow } from '../../use-now';

const QUEUE_STATE_LABELS: Record<string, string> = { queued: '待ち', done: '完了', failed: '失敗' };
const ROLE_OP_LABELS: Record<string, string> = { add: '付与', remove: '解除' };

export function QueueSection() {
	const { guildId } = useGuild();
	const queryClient = useQueryClient();
	const { showNotice } = useNotice();
	const requireLogin = useRequireLogin();
	const roleQueue = useQuery(roleQueueQuery(guildId)).data;
	const roles = useQuery(rolesQuery(guildId)).data?.roles;

	const resync = useMutation({
		mutationFn: async () => {
			const response = await guildApi(guildId)['sync-roles'].$post();
			if (isAuthStatus(response.status)) return requireLogin();
			const body = await readBody(response);
			if (!response.ok || typeof body.enqueued !== 'number') {
				showNotice(`再同期をキューに追加できませんでした（${response.status}）`, true);
				return;
			}
			const cleared = typeof body.clearedRoles === 'number' ? body.clearedRoles : 0;
			showNotice(
				[
					cleared > 0 ? `削除済みロールの対応を ${cleared} 件解除しました。` : '',
					body.enqueued === 0
						? '全員がすでに再同期待ちです。順に処理します。'
						: `${body.enqueued} 人を再同期キューに追加しました。順に処理します。`,
				].join(''),
			);
			await queryClient.invalidateQueries({ queryKey: guildQueryKeys.all(guildId) });
			// 削除済みロールの対応が解除されたかもしれないので、設定とロール一覧を取り直す。
			await queryClient.invalidateQueries({ queryKey: rolesQueryKey(guildId) });
		},
		onError: (error) => showNotice(errorText(error), true),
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
				Discord 側でロールが外れたときの一括修復と、削除済みロールの対応の解除に使います。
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
								<td>{`${formatJst(job.updatedAt)}（${compactTime(job.updatedAt - now)}）`}</td>
							</tr>
						))
					)}
				</tbody>
			</table>
		</section>
	);
}
