# discord-manager

部員管理の Discord bot。Cloudflare Workers + Durable Objects で動かす。

設計と落とし穴は [docs/design.md](docs/design.md)。

## 構成

```
src/
├── index.ts                  # Worker entry（/discord/interactions, /health）
├── env.ts
├── actions/                  # 操作層（スラッシュコマンド・ボタン・将来の MCP/LLM ツールの共通実体）
│   ├── registry.ts           #   defineAction / getAction
│   ├── member.ts             #   member.whoami / member.list
│   └── index.ts              #   登録簿（ここに import を足す）
├── agent/                    # 台帳 Durable Object（1ギルド1インスタンス）
│   ├── guild-agent.ts        #   members / pending_actions / audit_log
│   ├── api.ts                #   操作層から見た呼び出し面
│   ├── schema.ts
│   └── client.ts
├── discord/                  # Discord まわり
│   ├── verify.ts             #   Ed25519 署名検証
│   ├── protocol.ts           #   interaction の型・flag・defer 応答
│   ├── components.ts         #   Components v2 ビルダー（40個/4000字/5ボタンの制約つき）
│   └── rest.ts               #   REST クライアント（429 対応）
├── interactions/
│   ├── resolve.ts            #   interaction → action id
│   ├── dispatch.ts           #   action 実行・承認フロー
│   └── handle.ts             #   署名検証 → defer → 編集
└── lib/
```

## セットアップ

```sh
direnv allow          # flake.nix の devShell（node 24 + pnpm）
pnpm install
cp .dev.vars.example .dev.vars   # DISCORD_PUBLIC_KEY / DISCORD_BOT_TOKEN を埋める
pnpm dev
```

`wrangler.jsonc` の `DISCORD_APPLICATION_ID` / `DISCORD_GUILD_ID` を書き換える。

### Discord 側

1. Developer Portal でアプリを作り、Public Key と Bot Token を `.dev.vars` に入れる
2. Interactions Endpoint URL に `https://<worker>/discord/interactions` を設定
3. スラッシュコマンドを登録する

```sh
DISCORD_APPLICATION_ID=... DISCORD_GUILD_ID=... DISCORD_BOT_TOKEN=... pnpm register:commands
```

コマンドの定義は [commands.json](commands.json)。action id はコマンド名 + サブコマンド名
（`/member whoami` → `member.whoami`）で対応する。

## スクリプト

| command                  | 内容           |
| ------------------------ | -------------- |
| `pnpm dev`               | ローカル起動   |
| `pnpm test`              | vitest         |
| `pnpm typecheck`         | tsc --noEmit   |
| `pnpm fmt` / `pnpm lint` | oxfmt / oxlint |
| `pnpm deploy`            | デプロイ       |

## 操作を足す

```ts
// src/actions/member.ts
export const memberRegister = defineAction({
	id: 'member.register',
	description: '部員を登録する',
	permission: 'admin',
	input: z.object({ user: z.string(), grade: z.coerce.number().int() }),
	async run(ctx, input) {
		const member = await ctx.ledger.upsertMember({ discordId: input.user, displayName: '...', grade: input.grade });
		return { kind: 'reply', components: [container([text(`登録した: ${member.discordId}`)])] };
	},
});
```

即時実行せず人間の承認を挟みたいときは `{ kind: 'pending', summary }` を返す。
台帳に申請が積まれ、承認/却下ボタンつきのメッセージが返る。

## まだ無いもの

- ロール操作（付与の直列キュー）と学年更新の定期実行
- 入部フォーム / モーダル
- dashboard（Discord OAuth）
- MCP サーバ（`createMcpHandler`）
- Pi + Workers AI による自然言語操作

順序は [docs/design.md](docs/design.md) の「次にやる」を参照。
