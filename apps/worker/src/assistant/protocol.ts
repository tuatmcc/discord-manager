/** アシスタントの HTTP 面と dashboard が共有する型。Cloudflare の型を持ち込まない。 */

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
