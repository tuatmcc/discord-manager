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

開発環境の注意点は [docs/dev-environment.md](docs/dev-environment.md) にある。

### Discord 側

1. Developer Portal でアプリを作り、Public Key と Bot Token を用意する
2. Interactions Endpoint URL に `https://<worker>/discord/interactions` を設定
3. スラッシュコマンドを登録する

```sh
DISCORD_APPLICATION_ID=... DISCORD_GUILD_ID=... DISCORD_BOT_TOKEN=... pnpm register:commands
```

コマンドの定義は [apps/worker/commands.json](apps/worker/commands.json)。action id はコマンド名 + サブコマンド名
（`/member whoami` → `member.whoami`）で対応する。この対応は `src/commands.test.ts` が検証する。

### secrets

ローカルは `.dev.vars`（`cf dev` が読む）。本番は `cf` で登録する。

```sh
cf workers secrets update DISCORD_PUBLIC_KEY --worker discord-manager --type secret_text
cf workers secrets update DISCORD_BOT_TOKEN --worker discord-manager --type secret_text
cf workers secrets update DISCORD_CLIENT_SECRET --worker discord-manager --type secret_text
cf workers secrets update SESSION_SECRET --worker discord-manager --type secret_text
cf workers secrets update DASHBOARD_TOKEN --worker discord-manager --type secret_text
```

`DISCORD_CLIENT_SECRET` は Developer Portal の OAuth2 から取る。OAuth2 の Redirects に
`https://<worker>/auth/callback` を登録する。`SESSION_SECRET` はセッション Cookie の HMAC 鍵、
`DASHBOARD_TOKEN` はスクリプト用の共有トークン。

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

## CI / デプロイ

- `.github/workflows/ci.yml`: `actions.lock` の検証（`gh actions-lock --verify`）と fmt / lint / typecheck / test / build
- デプロイは CI では行わない。手元で `cf auth login` 済ませてから `pnpm deploy` を実行する
- 認証は `cf auth login` の OAuth セッションだけを使う。`CLOUDFLARE_API_TOKEN` などの API トークンは使わない（CI に Cloudflare の資格情報は置いていない）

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

台帳は Durable Object の SQLite にある。`members`（表示名・状態・学年）と個人情報（`member_profile_fields`、縦持ち）を分け、
年次スナップショットを `member_year_records`、承認待ちと監査ログを `pending_actions` / `audit_log` に持つ。
定義は `apps/worker/src/agent/schema.ts`。

学年は台帳の `grade` が正で、入学年度は持たない。値は 1〜4=学部、5〜6=修士、10=OB・OG
（博士後期は OB/OG に寄せる）。昇級は4月に DM で本人に確認する。詳細は [docs/design.md](docs/design.md)。

## コマンドと入部フロー

`/member apply|whoami|list|roles`（`roles` は管理者のみ）。`/member apply` は入部申請の Web フォーム
（`/apply`）の URL を返し、回答はブラウザで行う（Discord OAuth で本人を特定し、ギルド参加者だけが送信できる）。
送信は承認待ちに積まれ、承認されると台帳に反映する。`/member reset user`（管理者のみ）で登録を消してやり直せる。
学年ロールの対応づけと全員の再同期、年度スナップショットと4月の進級確認は dashboard から行う。

## API と dashboard

`/api` は worker の `apps/worker/src/api/router.ts` が唯一の定義元。ルートを足すと
dashboard 側の `hc<ApiType>` が自動で追従する（`apps/dashboard/src/api.ts` が
`@worker/api/router` から型だけを import している）。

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
