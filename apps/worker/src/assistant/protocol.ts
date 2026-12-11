/** アシスタントの API で使う型と制限。 */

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
