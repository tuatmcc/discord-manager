import type { z } from 'zod';
import type { GuildAgentApi } from '../agent/api';
import type { PendingField } from '../domain/types';
import type { APIMessageTopLevelComponent, APIModalInteractionResponseCallbackData } from 'discord-api-types/v10';
import type { DiscordRest } from '../discord/rest';
import type { ActionErrorCode } from './error';

export type { ActionErrorCode } from './error';

export type Actor = {
	id: string;
	name: string;
	/** Discord の管理者権限、または設定した管理者ロールを持つか。 */
	isAdmin: boolean;
};

export type ActionContext = {
	env: Env;
	guildId: string;
	/** リクエストの origin（Web フォームの URL を組み立てる）。 */
	origin?: string;
	actor: Actor;
	/** 台帳（Durable Object）。決定論的な読み書きはここを通す。 */
	ledger: GuildAgentApi;
	rest: DiscordRest;
	/** 承認フローを経て再実行されたときだけ入る。 */
	approval: { approvedBy: string } | null;
};

/**
 * 操作の結果。描画は dispatcher が行う。
 *
 * `modal` は「最初の応答としてモーダルを返す」ことを意味する。defer してからでは
 * モーダルを開けないので、dispatcher ではなく interaction ハンドラが直接応答する。
 */
export type Reply =
	| { kind: 'reply'; components: APIMessageTopLevelComponent[] }
	| { kind: 'error'; code: ActionErrorCode; components: APIMessageTopLevelComponent[] }
	| { kind: 'modal'; modal: APIModalInteractionResponseCallbackData };

/**
 * 即時実行せず、人間の承認を挟みたいとき。
 *
 * `actionId` / `input` を指定すると、承認時に「別の action」をその入力で実行する。
 * 例: 入部モーダルの送信（member.submit）を、承認後に member.register.execute として実行する。
 */
export type PendingRequest = {
	kind: 'pending';
	summary: string;
	/** 承認待ちの表示に使う項目。値に個人情報を入れない。 */
	fields?: PendingField[];
	actionId?: string;
	input?: Record<string, unknown>;
};

export type ActionResult = Reply | PendingRequest;

export type ActionDefinition<S extends z.ZodTypeAny> = {
	/** `member.whoami` のように名前空間つきで一意にする。スラッシュコマンド名と対応させる。 */
	id: string;
	description: string;
	permission: 'member' | 'admin';
	/** LLM のツールとして公開するか。既定では公開しない。 */
	llm?: true;
	/**
	 * `modal` のときは defer せず、最初の応答としてモーダルを返す。
	 * この action は I/O を持たない（3秒以内に応答する必要がある）。
	 */
	response?: 'defer' | 'modal';
	input: S;
	/** 承認時に時間のかかる外部 I/O をする action。API からの承認では裏で実行する。 */
	background?: boolean;
	run(ctx: ActionContext, input: z.output<S>): Promise<ActionResult>;
};
