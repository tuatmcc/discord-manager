import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment } from 'react';
import type { PendingAction } from '../../api';
import { api } from '../../api';
import { errorText, isAuthStatus, readBody } from '../../api/error';
import { queryKeys, pendingQuery } from '../../api/queries';
import { useNotice } from '../../app/notice';
import { useRequireLogin } from '../../app/auth';
import { formatJst } from '../../format';
import { useNow } from '../../use-now';
import { expiryText, expiryTone, pendingDisplay } from './pending-display';

type PendingVerb = 'approve' | 'deny' | 'notify';

export function PendingSection() {
	const queryClient = useQueryClient();
	const { showNotice } = useNotice();
	const requireLogin = useRequireLogin();
	const pending = useQuery(pendingQuery).data;

	const mutation = useMutation({
		mutationFn: async ({ id, verb }: { id: string; verb: PendingVerb }) => {
			const response = await api.pending[':id'][verb].$post({ param: { id } });
			if (isAuthStatus(response.status)) {
				requireLogin();
				return;
			}
			const body = await readBody(response);
			await queryClient.invalidateQueries({ queryKey: queryKeys.all() });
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
			<h2>
				承認待ち
				{pending !== undefined && pending.length > 0 ? <span className="pending-count">{pending.length}件</span> : null}
			</h2>
			<p className="note">
				承認すると内容を実行し、却下すると取り消します。通知先のチャンネルに届いていないときは「通知を再送」で送り直せます。
			</p>
			{pending === undefined ? null : pending.length === 0 ? (
				<p className="pending-empty">承認待ちはありません。</p>
			) : (
				<ul className="pending-list">
					{pending.map((item) => (
						<PendingCard
							key={item.id}
							item={item}
							now={now}
							busy={busyId === item.id}
							onDecide={(verb) => mutation.mutate({ id: item.id, verb })}
						/>
					))}
				</ul>
			)}
		</section>
	);
}

function PendingCard({
	item,
	now,
	busy,
	onDecide,
}: {
	item: PendingAction;
	now: number;
	busy: boolean;
	onDecide: (verb: PendingVerb) => void;
}) {
	const display = pendingDisplay(item);

	return (
		<li className="pending-card">
			<div className="pending-header">
				{display.kind === null ? null : <span className="pending-kind">{display.kind}</span>}
				<h3 className="pending-title">{display.title}</h3>
				<span className="pending-expiry" data-tone={expiryTone(item.expiresAt, now)}>
					<span>{expiryText(item.expiresAt, now)}</span>
					<time className="pending-expiry-at" dateTime={new Date(item.expiresAt).toISOString()}>
						{formatJst(item.expiresAt)}
					</time>
				</span>
			</div>
			{display.fields.length === 0 ? null : (
				<dl className="pending-fields">
					{display.fields.map((field, index) => (
						<Fragment key={`${field.label}:${index}`}>
							<dt>{field.label}</dt>
							<dd data-emphasis={field.emphasis ? '' : undefined}>{field.value}</dd>
						</Fragment>
					))}
				</dl>
			)}
			{display.profile.length === 0 ? null : (
				<>
					<h4 className="pending-profile-title">個人情報</h4>
					<dl className="pending-fields">
						{display.profile.map((field) => (
							<Fragment key={field.label}>
								<dt>{field.label}</dt>
								<dd>{field.value}</dd>
							</Fragment>
						))}
					</dl>
				</>
			)}
			{display.notes.map((note, index) => (
				<p key={index} className="pending-summary-note">
					{note}
				</p>
			))}
			<div className="pending-footer">
				<span className="pending-meta">
					申請 {formatJst(item.requestedAt)}
					{display.requester === null ? null : (
						<>
							{' ・ 申請者 '}
							<code>{display.requester}</code>
						</>
					)}
				</span>
				<div className="pending-actions">
					<button
						type="button"
						className="notify"
						disabled={busy}
						aria-label={`${display.title} の承認依頼を再送`}
						onClick={() => onDecide('notify')}
					>
						通知を再送
					</button>
					<button type="button" className="deny" disabled={busy} aria-label={`${display.title} を却下`} onClick={() => onDecide('deny')}>
						却下
					</button>
					<button
						type="button"
						className="approve"
						disabled={busy}
						aria-label={`${display.title} を承認`}
						onClick={() => onDecide('approve')}
					>
						承認
					</button>
				</div>
			</div>
		</li>
	);
}
