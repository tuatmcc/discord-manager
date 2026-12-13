import type { ActionErrorCode } from './error';

/**
 * 呼び出し元へ返す実行結果。Discord の描画型を持たない。
 *
 * `Reply` は Discord に送るための表示で、この型は API・アシスタント・ツールが読む。
 * 表示用の文面は `outcome-from-reply.ts` で一度だけ作る。
 */
export type ActionOutcome<T = unknown> = {
	status: 'done' | 'pending' | 'error';
	code: ActionErrorCode | null;
	message: string;
	pendingId: string | null;
	data: T | null;
};

export function errorOutcome(message: string, code: ActionErrorCode | null = null): ActionOutcome<never> {
	return { status: 'error', code, message, pendingId: null, data: null };
}
