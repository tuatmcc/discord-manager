import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { AssistantActionRecord } from '../../api';
import { guildApi } from '../../api';
import { errorMessage, errorText, isAuthStatus, readBody } from '../../api/error';
import { guildQueryKeys } from '../../api/queries';
import { useRequireLogin } from '../../app/auth';
import { useGuild } from '../../app/guild';
import { useNotice } from '../../app/notice';
import { EmptyRow } from '../../components/empty-row';

export function AssistantSection() {
	const { guildId } = useGuild();
	const queryClient = useQueryClient();
	const { showNotice } = useNotice();
	const requireLogin = useRequireLogin();
	const [message, setMessage] = useState('');
	const [reply, setReply] = useState<string | null>(null);
	const [actions, setActions] = useState<AssistantActionRecord[]>([]);

	const mutation = useMutation({
		mutationFn: async (text: string) => {
			const response = await guildApi(guildId).assistant.$post({ json: { message: text } });
			if (isAuthStatus(response.status)) return requireLogin();
			if (response.status === 409) {
				showNotice('前のリクエストを処理中です。完了してから送り直してください。', true);
				return;
			}
			const body = await readBody(response);
			if (!response.ok || typeof body.reply !== 'string' || !Array.isArray(body.actions)) {
				showNotice(errorMessage(body, '送信に失敗しました', response.status), true);
				return;
			}
			const nextActions = body.actions as AssistantActionRecord[];
			setReply(body.reply);
			setActions(nextActions);
			if (nextActions.length > 0) await queryClient.invalidateQueries({ queryKey: guildQueryKeys.all(guildId) });
		},
		onError: (error) => showNotice(errorText(error), true),
	});

	const send = () => {
		if (mutation.isPending) return;
		const text = message.trim();
		if (text === '') {
			showNotice('メッセージを入力してください。', true);
			return;
		}
		mutation.mutate(text);
	};

	return (
		<section>
			<h2>アシスタント</h2>
			<p className="note">
				自然言語で部員の照会や学年・年度の操作を行えます。実行できるのは管理者向けの操作のみです。1つのサーバーで同時に処理できるのは1リクエストだけです。
			</p>
			<textarea
				id="assistant-message"
				rows={3}
				maxLength={2000}
				placeholder="例: 学部3年の在籍者を一覧表示して"
				value={message}
				onChange={(event) => setMessage(event.target.value)}
			/>
			<div className="assistant-actions">
				<button id="assistant-send" type="button" className="primary" disabled={mutation.isPending} onClick={send}>
					送信
				</button>
			</div>
			<p id="assistant-reply" className="note" hidden={reply === null}>
				{reply}
			</p>
			<table id="assistant-actions">
				<thead>
					<tr>
						<th>操作</th>
						<th>結果</th>
						<th>承認待ち</th>
					</tr>
				</thead>
				<tbody>
					{actions.length === 0 ? (
						<EmptyRow colSpan={3}>実行した操作はありません。</EmptyRow>
					) : (
						actions.map((action) => (
							<tr key={action.id}>
								<td>{action.id}</td>
								<td>{assistantActionStatus(action)}</td>
								<td>{action.pendingId ?? '-'}</td>
							</tr>
						))
					)}
				</tbody>
			</table>
		</section>
	);
}

function assistantActionStatus(action: AssistantActionRecord): string {
	if (action.pendingId !== null) return '承認待ち';
	return action.ok ? '成功' : '失敗';
}
