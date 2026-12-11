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
│   ├── assistant/            #   自然言語操作（GuildAssistant DO + LLM ツール）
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
├── vite.config.ts            # dev:dashboard 用の /api プロキシ（通常は worker が配る）
└── src/
    ├── api.ts                # hc<ApiType>。worker の型を import している
    └── main.ts               # サマリ・部員一覧・部員詳細・承認待ち・ロール同期キュー・年度の表示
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

dashboard は worker と同じ origin の `/api` を叩く。開発中は `vite dev` の proxy が worker へ流す。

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
export const memberNote = defineAction({
	id: 'member.note',
	description: '部員のメモを更新する',
	permission: 'admin',
	input: z.object({ user: z.string(), note: z.string() }),
	async run(_ctx, input) {
		return { kind: 'reply', components: [container([text(`メモを更新した: ${input.user}`)])] };
	},
});
```

即時実行せず人間の承認を挟みたいときは `{ kind: 'pending', summary }` を返す。
台帳に申請が積まれ、承認/却下ボタンつきのメッセージが返る。

## CI / デプロイ

- `.github/workflows/ci.yml`: `actions.lock` の検証（`gh actions-lock --verify`）と fmt / lint / typecheck / test / build
- デプロイは CI では行わない。手元で `cf auth login` 済ませてから `pnpm deploy` を実行する
- 認証は `cf auth login` の OAuth セッションだけを使う。`CLOUDFLARE_API_TOKEN` などの API トークンは使わない（CI に Cloudflare の資格情報は置いていない）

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

- `members` — Discord に紐づく台帳（表示名・状態・学年）。個人情報は持たない
- `member_profile_fields` — 個人情報。`(discord_id, field_key, value)` の縦持ち
- `member_year_records` — 年度ごとのスナップショット（`year.snapshot` で記録）
- `promotion_campaigns` / `promotion_targets` — 4月の進級確認（対象者・DM 送信・回答）
- `guild_settings` — `fiscal.start_month` / `grade.role.<n>`

学年は台帳の `grade` が正（入学年度は持たない）。昇級は 4月に DM で本人に確認する。
詳細は [docs/design.md](docs/design.md) の「データモデル」。

コマンドは `/member apply|whoami|list|roles`（管理者のみ）。
学年ロールの対応づけ（登録・解除）と全員の再同期は dashboard から行う（結果を返さない設定・キュー操作はコマンドに置かない）。
年度のスナップショットと4月の進級確認は dashboard の「年度」から行う
（対象者と期限を見せて承認 → 承認後に DM を裏で送る。期限14日、未回答は据え置き）。
DM は来年度の学年を計算して提示し、合ってるか（違えば学年を選び直す）を聞く。
学部4は「合ってる / 学部4年のまま（留年）/ 卒業してOB・OG / 違う」、修士2は「修士2年のまま（留年）/ 卒業してOB・OG / 違う」。
退部は DM では聞かない（ギルド退出の同期に任せる）。
やり直し用に `/member reset user`（管理者のみ）があり、台帳・承認待ち・下書きを消して入部フローを再実行できる。
`/member apply` は入部申請の Web フォーム（`/apply`）の URL を返す。回答はブラウザで行い、
Discord OAuth（`identify` + `guilds`）で本人を特定する。ギルドに参加している人だけが送信でき、
未参加なら参加を促す。項目は 氏名・ふりがな・性別・学科・学年・学籍番号・大学メール・緊急連絡先・
保険加入・その他・同意。学年は 学部1〜4年 / 修士1〜2年 / OB・OG を選ばせ、数値で保存する
（1〜4=学部、5〜6=修士、10=OB・OG。博士後期課程は OB/OG に寄せる）。
表示名は Discord のアカウント（サーバーニックネーム優先）から取るので、フォームでは聞かない。
送信は `POST /api/apply`（CSRF トークン + Origin 検査）。二重送信と承認待ちの重複はサーバ側で 409 にする。
入部は `apply` → Web フォーム → 承認待ち → 承認の一本道。代理申請は廃止した（本人が OAuth で入る）。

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

`/api` の認証は Discord OAuth のセッション Cookie（管理者のみ）か、スクリプト用の
`DASHBOARD_TOKEN` の Bearer 一致。どちらも無ければ 401 を返す。

## アシスタント

dashboard の「アシスタント」から自然言語で部員・年度の操作ができる。worker の `GuildAssistant`
（`assistant:<guildId>:<actorId>`。台帳の `GuildAgent` とは別の DO）が Cloudflare Agents SDK の `PiHarness` +
Pi Durable で動き、モデルは Workers AI（`AI` binding、`ASSISTANT_MODEL` のモデル ID）を使う。
既定は `@cf/zai-org/glm-4.7-flash`。Free プランのアカウントは Free で使えるモデルを選ぶこと。

- `POST /api/g/:guildId/assistant` body `{ message: string }`（2000字まで）
  → `{ reply: string, actions: { id, ok, pendingId }[] }`。同じ actor の DO で実行中なら 409。
- ツールは操作層の registry から `llm: true` の action だけを生成する（`src/assistant/tools.ts`）。
  実行は dispatcher を通すので、権限・zod・承認フロー・監査はコマンドと同じ。
- actor は DO の名前（`assistant:<guildId>:<actorId>`）に含め、HTTP のセッション（または Bearer）から決める。
  監査ログの `actorId` もこの actor になる。実行は1ギルド・1 actor につき1つまで。
- 入り口は dashboard だけ（Discord からの自然言語操作はまだ無い）。

## まだ無いもの

- 入部申請の承認依頼チャンネルへの通知
- dashboard の学年ロール編集 UI、部員詳細、通知
- MCP サーバ（`createMcpHandler`）
- アシスタントのストリーミングと Discord からの入り口

順序は [docs/design.md](docs/design.md) の「次にやる」を参照。
