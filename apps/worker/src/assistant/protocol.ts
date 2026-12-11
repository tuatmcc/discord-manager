/** アシスタントの HTTP 面と dashboard が共有する型。Cloudflare の型を持ち込まない。 */

export const ASSISTANT_MAX_MESSAGE_LENGTH = 2000;
export const ASSISTANT_MAX_TURNS = 8;

export type AssistantActionRecord = {
	id: string;
	ok: boolean;
	pendingId: string | null;
};

export type AssistantReply = {
	reply: string;
	actions: AssistantActionRecord[];
};

export type AssistantAskResult = AssistantReply | { busy: true };

export type AskAssistant = (message: string) => Promise<AssistantAskResult>;

export function assistantActionStatus(action: Pick<AssistantActionRecord, 'ok' | 'pendingId'>): '承認待ち' | '成功' | '失敗' {
	if (action.pendingId !== null) return '承認待ち';
	return action.ok ? '成功' : '失敗';
}
