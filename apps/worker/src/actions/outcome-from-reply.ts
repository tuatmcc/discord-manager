import { plainText } from '../discord/components';
import type { PendingAction } from '../domain/types';
import { errorOutcome, type ActionOutcome } from './outcome';
import type { Reply } from './types';

export function outcomeOf<T = unknown>(reply: Reply, pending: PendingAction | null = null): ActionOutcome<T> {
	if (reply.kind === 'modal') {
		return errorOutcome('モーダルは返せません。');
	}

	const message = plainText(reply.components);
	const data = (reply.data as T | undefined) ?? null;

	if (reply.kind === 'error') {
		return { status: 'error', code: reply.code, message, pendingId: pending?.id ?? null, data };
	}
	if (pending !== null) {
		return { status: 'pending', code: null, message, pendingId: pending.id, data };
	}
	return { status: 'done', code: null, message, pendingId: null, data };
}
