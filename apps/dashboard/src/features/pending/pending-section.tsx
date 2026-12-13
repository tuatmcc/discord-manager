import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { guildApi } from '../../api';
import { errorText, isAuthStatus, readBody } from '../../api/error';
import { guildQueryKeys, pendingQuery } from '../../api/queries';
import { useGuild } from '../../app/guild';
import { useNotice } from '../../app/notice';
import { useRequireLogin } from '../../app/auth';
import { EmptyRow } from '../../components/empty-row';
import { compactTime, formatJst } from '../../format';
import { useNow } from '../../use-now';

type PendingVerb = 'approve' | 'deny' | 'notify';

export function PendingSection() {
	const { guildId } = useGuild();
	const queryClient = useQueryClient();
	const { showNotice } = useNotice();
	const requireLogin = useRequireLogin();
	const pending = useQuery(pendingQuery(guildId)).data;

	const mutation = useMutation({
		mutationFn: async ({ id, verb }: { id: string; verb: PendingVerb }) => {
			const response = await guildApi(guildId).pending[':id'][verb].$post({ param: { id } });
			if (isAuthStatus(response.status)) {
				requireLogin();
				return;
			}
			const body = await readBody(response);
			await queryClient.invalidateQueries({ queryKey: guildQueryKeys.all(guildId) });
			if (typeof body.error === 'string') showNotice(body.error, true);
			else if (typeof body.message === 'string' && body.message !== '') showNotice(body.message, !response.ok);
			else if (!response.ok) showNotice(`失敗しました（${response.status}）`, true);
			else showNotice('処理しました。');
		},
		onError: (error) => showNotice(errorText(error), true),
	});

	const busyId = mutation.isPending ? (mutation.variables?.id ?? null) : null;
	const now = useNow();

	return (
		<section id="pending-section">
			<h2>承認待ち</h2>
			<p className="note">
				承認すると実行します。通知先を設定している場合、Discord
				の指定チャンネルにも承認依頼を送信しています。届かなかったときは「通知を再送」で送り直せます。却下すると申請を取り消せます。
			</p>
			<table id="pending">
				<thead>
					<tr>
						<th>申請</th>
						<th>期限</th>
						<th>操作</th>
					</tr>
				</thead>
				<tbody>
					{pending === undefined ? null : pending.length === 0 ? (
						<EmptyRow colSpan={3}>承認待ちはありません。</EmptyRow>
					) : (
						pending.map((item) => (
							<tr key={item.id}>
								<td className="summary-text">{item.summary}</td>
								<td>{`${formatJst(item.expiresAt)}（${compactTime(item.expiresAt - now)}）`}</td>
								<td className="actions">
									<button
										type="button"
										className="approve"
										disabled={busyId === item.id}
										onClick={() => mutation.mutate({ id: item.id, verb: 'approve' })}
									>
										承認
									</button>
									<button
										type="button"
										className="deny"
										disabled={busyId === item.id}
										onClick={() => mutation.mutate({ id: item.id, verb: 'deny' })}
									>
										却下
									</button>
									<button type="button" disabled={busyId === item.id} onClick={() => mutation.mutate({ id: item.id, verb: 'notify' })}>
										通知を再送
									</button>
								</td>
							</tr>
						))
					)}
				</tbody>
			</table>
		</section>
	);
}
