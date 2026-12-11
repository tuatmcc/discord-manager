# discord-manager

部員管理の Discord bot。Cloudflare Workers + Durable Objects で動かす。CLI は `cf`。
設計判断と落とし穴は [docs/design.md](docs/design.md)。

## セットアップ

```sh
direnv allow          # flake.nix の devShell（node 24 + pnpm + gh）
pnpm install          # worker の postinstall で型（apps/worker/.cloudflare/types）も生成される
cp apps/worker/.dev.vars.example apps/worker/.dev.vars   # 鍵とトークンを埋める

pnpm dev              # dashboard をビルドしてから cf dev（http://127.0.0.1:8787）
                      # → 画面も /api も同じオリジン。dashboard は vite build --watch で再生成される

# HMR したいときは worker と dashboard を別々に動かす
pnpm dev:worker       # cf dev（http://127.0.0.1:8787）
pnpm dev:dashboard    # vite dev（http://127.0.0.1:5173）。/api は worker へプロキシ
```

`pnpm dev` では worker が dashboard を配るので同一オリジン。`dev:dashboard`（vite dev）だけを使うときは
proxy が `/api` を worker へ流す。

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

## CI / デプロイ

- `.github/workflows/ci.yml`: `actions.lock` の検証（`gh actions-lock --verify`）と format check / lint / typecheck / test / build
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

## コマンドと入部フロー

`/member apply|whoami` は本人が使え、`/member list|pending|roles check|reset user` は管理者のみ。
`/member apply` は入部申請の Web フォーム（`/apply`）の URL を返し、回答はブラウザで行う
（Discord OAuth で本人を特定し、ギルド参加者だけが送信できる）。送信は承認待ちに積まれ、
承認されると台帳に反映する。`/member reset user` で登録を消してやり直せる。
学年ロールの対応づけと全員の再同期、年度スナップショットと進級確認は dashboard から行う。

## API と dashboard

`/api` の型は `apps/worker/src/api/router.ts` が集約する。ルートを足すと dashboard 側の
型付きクライアント（`hc<ApiType>` など）が自動で追従する（`apps/dashboard/src/api.ts` が
`@worker/api/router` から型だけを import している）。入部フォームの `/api/apply` は
`apps/worker/src/api/apply.ts` にあり、router が型を再 export する。

`/api` の認証は Discord OAuth のセッション Cookie か、スクリプト用の `DASHBOARD_TOKEN` の
Bearer 一致。どちらも無ければ 401。ギルド向け API は、セッションなら管理権限を確認したギルドだけを
扱う。`/api/apply` だけは未ログインでも状態を返し、送信時にセッション・ギルド参加・CSRF を
自分で検証する。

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
