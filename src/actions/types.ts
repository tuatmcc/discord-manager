import type { z } from 'zod';
import type { GuildAgentApi } from '../agent/api';
import type { APIMessageTopLevelComponent } from 'discord-api-types/v10';
import type { DiscordRest } from '../discord/rest';

export type Actor = {
	id: string;
	name: string;
	/** Discord の管理者権限、または設定した管理者ロールを持つか。 */
	isAdmin: boolean;
};

export type ActionContext = {
	env: Env;
	guildId: string;
	actor: Actor;
	/** 台帳（Durable Object）。決定論的な読み書きはここを通す。 */
	ledger: GuildAgentApi;
	rest: DiscordRest;
	/** 承認フローを経て再実行されたときだけ入る。 */
	approval: { approvedBy: string } | null;
};

/** 操作の結果。描画は dispatcher が行う。 */
export type Reply = { kind: 'reply'; components: APIMessageTopLevelComponent[] };

/** 即時実行せず、人間の承認を挟みたいとき。 */
export type PendingRequest = { kind: 'pending'; summary: string };

export type ActionResult = Reply | PendingRequest;

export type ActionDefinition<S extends z.ZodTypeAny> = {
	/** `member.whoami` のように名前空間つきで一意にする。スラッシュコマンド名と対応させる。 */
	id: string;
	description: string;
	permission: 'member' | 'admin';
	input: S;
	run(ctx: ActionContext, input: z.output<S>): Promise<ActionResult>;
};
