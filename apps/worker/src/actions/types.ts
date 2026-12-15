import type { z } from 'zod';
import type { StoreApi } from '../store/contract';
import type { PendingField } from '../domain/types';
import type { APIMessageTopLevelComponent, APIModalInteractionResponseCallbackData } from 'discord-api-types/v10';
import type { DiscordRest } from '../discord/rest';
import type { ActionErrorCode } from './error';

export type { ActionErrorCode } from './error';

export type Actor = {
	id: string;
	name: string;
	isAdmin: boolean;
};

export type ActionContext = {
	origin?: string;
	actor: Actor;
	store: StoreApi;
	rest: DiscordRest;
	/** 承認フローを経て再実行されたときだけ入る。 */
	approval: { approvedBy: string } | null;
};

/**
 * `modal` は「最初の応答としてモーダルを返す」ことを意味する。defer してからでは
 * モーダルを開けないので、dispatcher ではなく interaction ハンドラが直接応答する。
 */
export type Reply =
	| { kind: 'reply'; components: APIMessageTopLevelComponent[]; data?: unknown }
	| { kind: 'error'; code: ActionErrorCode; components: APIMessageTopLevelComponent[]; data?: unknown }
	| { kind: 'modal'; modal: APIModalInteractionResponseCallbackData };

/**
 * `actionId` / `input` を指定すると、承認時に「別の action」をその入力で実行する。
 */
export type PendingRequest = {
	kind: 'pending';
	summary: string;
	fields?: PendingField[];
	actionId?: string;
	input?: Record<string, unknown>;
};

export type ActionResult = Reply | PendingRequest;

/** どの入口に公開するか。未指定の入口には出さない（最小公開）。 */
export type ActionSurfaces = {
	discord?: boolean;
	mcp?: boolean;
};

export type ActionDefinition<S extends z.ZodTypeAny> = {
	id: string;
	/** 短い1行説明。Discord コマンド説明（100字制限）と MCP の要約に流用する。 */
	description: string;
	/** 長い説明。前提・副作用・非同期性・注意点を書き、MCP ツール説明とカタログ API の正とする。 */
	guidance?: string;
	permission: 'member' | 'admin';
	surfaces?: ActionSurfaces;
	/** 承認フロー経由でのみ実行できる（`*.execute` 等）。汎用実行（approval なし）では拒否する。 */
	internal?: boolean;
	/** 副作用が無い読み取り専用か。MCP の readOnlyHint に使う。 */
	readOnly?: boolean;
	/** 元に戻せない・広範囲に影響する操作か。MCP の destructiveHint に使う。 */
	destructive?: boolean;
	/** 同じ入力での再実行が状態を変えないか（同期キュー投入など）。MCP の idempotentHint に使う。 */
	idempotent?: boolean;
	response?: 'defer' | 'modal';
	input: S;
	/** 承認時に時間のかかる外部 I/O をする action。API からの承認では裏で実行する。 */
	background?: boolean;
	run(ctx: ActionContext, input: z.output<S>): Promise<ActionResult>;
};
