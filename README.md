# discord-manager

部員管理の Discord bot。Cloudflare Workers + Durable Objects で動かす。
CLI は `cf`（Cloudflare CLI）。プロジェクト設定は `cloudflare.config.ts`。

設計と落とし穴は [docs/design.md](docs/design.md)。

## 構成

```
cloudflare.config.ts          # Worker / bindings / exports（Env 型はここから推論される）
commands.json                 # スラッシュコマンド定義（action id と対応）
src/
├── index.ts                  # Worker entry（/discord/interactions, /health）
├── actions/                  # 操作層（スラッシュコマンド・ボタン・将来の MCP/LLM ツールの共通実体）
│   ├── registry.ts           #   defineAction / getAction
│   ├── member.ts             #   member.whoami / member.list
│   └── index.ts              #   登録簿（ここに import を足す）
├── agent/                    # 台帳 Durable Object（1ギルド1インスタンス）
│   ├── guild-agent.ts        #   members / pending_actions / audit_log
│   ├── api.ts                #   操作層から見た呼び出し面
│   ├── schema.ts
│   └── client.ts
├── discord/                  # Discord まわり（型は discord-api-types）
│   ├── verify.ts             #   Ed25519 署名検証
│   ├── protocol.ts           #   interaction の読み取り・defer 応答
│   ├── components.ts         #   Components v2 ビルダー（40個/4000字/5ボタンの制約つき）
│   └── rest.ts               #   REST クライアント（Routes で URL を組み立てる）
├── interactions/
│   ├── resolve.ts            #   interaction → action id
│   ├── dispatch.ts           #   action 実行・承認フロー
│   └── handle.ts             #   署名検証 → defer → 編集
└── lib/
```

## セットアップ

```sh
direnv allow          # flake.nix の devShell（node 24 + pnpm）
pnpm install          # postinstall で型（.cloudflare/types）も生成される
cp .dev.vars.example .dev.vars   # DISCORD_PUBLIC_KEY / DISCORD_BOT_TOKEN を埋める
pnpm dev              # cf dev
```

`cloudflare.config.ts` の `DISCORD_APPLICATION_ID` / `DISCORD_GUILD_ID` を書き換える。

devShell の中で fmt / lint / typecheck / test / build / `cf dev` まで通した記録は
[docs/dev-environment.md](docs/dev-environment.md) にある。

### Discord 側

1. Developer Portal でアプリを作り、Public Key と Bot Token を用意する
2. Interactions Endpoint URL に `https://<worker>/discord/interactions` を設定
3. スラッシュコマンドを登録する

```sh
DISCORD_APPLICATION_ID=... DISCORD_GUILD_ID=... DISCORD_BOT_TOKEN=... pnpm register:commands
```

コマンドの定義は [commands.json](commands.json)。action id はコマンド名 + サブコマンド名
（`/member whoami` → `member.whoami`）で対応する。この対応は `src/commands.test.ts` が検証する。

### secrets

ローカルは `.dev.vars`（`cf dev` が読む）。本番は `cf` で登録する。

```sh
cf workers secrets update DISCORD_PUBLIC_KEY --worker discord-manager --type secret_text
cf workers secrets update DISCORD_BOT_TOKEN --worker discord-manager --type secret_text
```

## スクリプト

| command                  | 内容                                                          |
| ------------------------ | ------------------------------------------------------------- |
| `pnpm dev`               | `cf dev`（ローカル起動。`.dev.vars` を読む）                  |
| `pnpm build`             | `cf build`（Build Output を `.cloudflare/output/v1/` に書く） |
| `pnpm deploy`            | `cf deploy`                                                   |
| `pnpm deploy:dry-run`    | ビルドと検証だけしてアップロードしない                        |
| `pnpm types`             | `cf workers types`（`Env` と runtime 型を生成）               |
| `pnpm test`              | vitest                                                        |
| `pnpm typecheck`         | `tsc`（src と cloudflare.config.ts / scripts を別設定で）     |
| `pnpm fmt` / `pnpm lint` | oxfmt / oxlint                                                |
| `pnpm register:commands` | スラッシュコマンド登録                                        |

補足:

- lint / fmt は npm の devDependency で固定している（`.oxlintrc.json` / `.oxfmtrc.json`）。
  devShell にも nixpkgs の `oxlint` / `oxfmt` を入れてあるが、`pnpm install` 済みなら
  `node_modules/.bin` 側が優先される（バージョン差で整形結果が変わらないように）。
- `wrangler` は **cf のビルド（バンドラ）としてだけ** devDependency に残している。CLI としては使わない。
- `Env` 型は `cloudflare.config.ts` の `env` から推論される（`cf workers types`）。手書きの型定義は無い。
  そのため `pnpm typecheck` の前に型生成が要る（`postinstall` で自動、CI も install 直後に生成される）。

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

## CI / デプロイ

- `.github/workflows/ci.yml`: `actions.lock` の検証（`gh actions-lock --verify`）と fmt / lint / typecheck / test / build
- `.github/workflows/deploy.yml`: PR では build と `cf deploy --prebuilt --dry-run`、main への push で `cf deploy --prebuilt`
- リポジトリ secrets に `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を登録する

### Actions の固定

`uses:` はタグで書き、解決結果（commit SHA とリポジトリ ID）は
[`.github/workflows/actions.lock`](.github/workflows/actions.lock) に持つ。手で SHA を書かない。

```sh
gh extension install github/gh-actions-lock
gh actions-lock            # 追加・変更した uses: を解決して workflow と lock を更新
gh actions-lock --verify   # commit 前の確認（CI と同じ）
```

`uses:` を足したり消したり依存を上げたりしたら `gh actions-lock` を実行して、workflow と
`actions.lock` を一緒にコミットする。CI の `lockfile` ジョブが `--verify` で
「lock と workflow のズレ」と「upstream でタグが動いていないか」を確認する。

## まだ無いもの

- ロール操作（付与の直列キュー）と学年更新の定期実行
- 入部フォーム / モーダル
- dashboard（Discord OAuth）
- MCP サーバ（`createMcpHandler`）
- Pi + Workers AI による自然言語操作

順序は [docs/design.md](docs/design.md) の「次にやる」を参照。
