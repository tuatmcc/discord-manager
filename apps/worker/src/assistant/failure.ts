import { truncate } from '../discord/components';

const MAX_PROVIDER_ERROR_LENGTH = 500;

export type AssistantFailure = {
	readonly text: string;
	readonly errorMessage: string | undefined;
};

export function unansweredReply(reason: string, messages: unknown): AssistantFailure {
	return failureReply(reason, providerErrorMessage(messages));
}

export function failureReply(reason: string, errorMessage: string | undefined): AssistantFailure {
	const text = `応答を生成できませんでした（${reason}）。`;
	return { text: errorMessage === undefined ? text : `${text}\n${errorMessage}`, errorMessage };
}

export function failureText(error: unknown): string | undefined {
	if (!(error instanceof Error) && typeof error !== 'string') return undefined;
	const message = (error instanceof Error ? error.message : error).trim();
	return message.length > 0 ? truncate(message, MAX_PROVIDER_ERROR_LENGTH) : undefined;
}

function providerErrorMessage(messages: unknown): string | undefined {
	if (!Array.isArray(messages)) return undefined;
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const entry: unknown = messages[index];
		if (!isRecord(entry) || entry.kind !== 'pi.assistant') continue;
		const message = errorMessageOf(entry);
		if (message !== undefined) return message;
	}
	return undefined;
}

function errorMessageOf(entry: Record<string, unknown>): string | undefined {
	const models = Array.isArray(entry.model) ? entry.model.map((model) => (isRecord(model) ? model.errorMessage : undefined)) : [];
	for (const candidate of [entry.errorMessage, ...models]) {
		if (typeof candidate !== 'string') continue;
		const message = candidate.trim();
		if (message.length > 0) return truncate(message, MAX_PROVIDER_ERROR_LENGTH);
	}
	return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
