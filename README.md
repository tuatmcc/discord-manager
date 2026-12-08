# discord-manager

部員管理の Discord bot。Cloudflare Workers + Durable Objects で動かす。
CLI は `cf`（Cloudflare CLI）。プロジェクト設定は `apps/worker/cloudflare.config.ts`。

pnpm workspace で2つに分かれている。

- `apps/worker` — Discord bot 本体（Hono + Durable Objects）。`/api` もここが出す
- `apps/dashboard` — 管理画面（Vite + TS）。worker の API 型を `hono/client` で共有する

dashboard は Pages ではなく **worker の静的アセットとして同梱**する。`apps/dashboard/dist` を
`apps/worker/wrangler.config.ts` の `assetsDirectory` で指し、`cloudflare.config.ts` の
`worker.assets`（`runWorkerFirst: true` / `notFoundHandling: 'single-page-application'`）で
配る。dev も本番も worker の1オリジンだけ（`http://127.0.0.1:8787`）で済む。

設計と落とし穴は [docs/design.md](docs/design.md)。

## 構成

```
apps/worker/
├── cloudflare.config.ts      # Worker / bindings / exports（Env 型はここから推論される）
├── wrangler.config.ts        # バンドラ設定（dashboard の dist を assetsDirectory で指す）
├── commands.json             # スラッシュコマンド定義（action id と対応）
├── src/
│   ├── index.ts              # entry（Hono app + GuildAgent の export）
│   ├── app.ts                # ルーティングと /api の認証
│   ├── api/router.ts         #   dashboard 向け JSON API（ApiType の定義元）
│   ├── routes/interactions.ts#   署名検証 → defer → 編集
│   ├── actions/              #   操作層（スラッシュコマンド・ボタン・将来の MCP/LLM ツールの共通実体）
│   ├── agent/                #   台帳 Durable Object（1ギルド1インスタンス）
│   │   ├── schema.ts         #     バージョン付きマイグレーション
│   │   ├── ledger.ts         #     台帳・個人情報・設定・年度履歴のクエリ
│   │   ├── grade.ts          #     学年の導出（JST 4月始まり）と上書き
│   │   └── role-sync.ts      #     ロールと台帳のずれ検出
│   ├── discord/              #   署名検証・Components v2・REST（型は discord-api-types）
│   └── interactions/         #   interaction → action id、action 実行・承認フロー
└── scripts/register-commands.ts

apps/dashboard/
├── index.html
├── vite.config.ts            # dev:standalone 用の /api プロキシ（通常は worker が配る）
└── src/
    ├── api.ts                # hc<ApiType>。worker の型を import している
    └── main.ts               # 雛形の一覧表示
```

## セットアップ

```sh
direnv allow          # flake.nix の devShell（node 24 + pnpm + gh）
pnpm install          # worker の postinstall で型（apps/worker/.cloudflare/types）も生成される
cp apps/worker/.dev.vars.example apps/worker/.dev.vars   # 鍵とトークンを埋める

pnpm dev              # dashboard をビルドしてから cf dev（http://127.0.0.1:8787）
                      # → 画面も /api も同じオリジン。dashboard は vite build --watch で再生成される
pnpm dev:dashboard    # HMR したいとき（vite dev, :5173。/api は worker へプロキシ）
```

dashboard から API を叩くには `apps/dashboard/.env` に `VITE_API_TOKEN`（worker の
`DASHBOARD_TOKEN` と同じ値）を入れる。**これは開発用の仮認証**で、ビルドに埋め込まれるので本番では使わない。

`apps/worker/cloudflare.config.ts` の `DISCORD_APPLICATION_ID` / `DISCORD_GUILD_ID` を書き換える。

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

### アセットの配り方

- `runWorkerFirst: true` なので全リクエストが Hono に届く。`/health`, `/discord/*`, `/api/*` を
  ルーティングしたあと、最後の `app.get('*')` が `env.ASSETS.fetch(request)` に流す
- `notFoundHandling: 'single-page-application'` なので、ファイルが無いパスは `index.html` が返る
- `pnpm build` / `pnpm deploy` は dashboard を先にビルドする（`dist` が無いと assets が空になる）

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

## データモデル

- `members` — Discord に紐づく台帳（表示名・状態・入学年度・学年の上書き）。個人情報は持たない
- `member_profile_fields` — 個人情報。`(discord_id, field_key, value)` の縦持ち
- `member_year_records` — 年度ごとのスナップショット（`year.snapshot` で記録）
- `guild_settings` — `fiscal.start_month` / `grade.max` / `grade.role.<n>`

学年は「JST 4月始まりの年度 − 入学年度 + 1」で導出し、`grade_override` があれば優先する。
詳細は [docs/design.md](docs/design.md) の「データモデル」。

コマンドは `/member whoami|list|register|roles` と `/year snapshot`（管理者のみ）。

## API と dashboard

`/api` は worker の `apps/worker/src/api/router.ts` が唯一の定義元。ルートを足すと
dashboard 側の `hc<ApiType>` が自動で追従する（`apps/dashboard/src/api.ts` が
`@worker/api/router` から型だけを import している）。

```ts
// apps/worker/src/api/router.ts
.get('/pending', async (c) => c.json({ pending: await c.get('ledger').listPending('open') }))
```

```ts
// apps/dashboard/src/main.ts
const res = await api.pending.$get(); // パスもレスポンスも型が付く
```

`/api` の認証は `DASHBOARD_TOKEN`（secret）の Bearer 一致だけの仮置き。未設定なら 503 を返す。
Discord OAuth のセッションに置き換える前提。

## まだ無いもの

- ロール操作（付与の直列キュー）と学年更新の定期実行
- 入部フォーム / モーダル
- dashboard の本格実装（Discord OAuth のセッション、書き込み系の操作）
- MCP サーバ（`createMcpHandler`）
- Pi + Workers AI による自然言語操作

順序は [docs/design.md](docs/design.md) の「次にやる」を参照。
