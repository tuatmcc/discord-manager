# discord-manager

部員管理用の Discord bot。Cloudflare Workers + Durable Objects で動かす。CLI は `wrangler` ではなく `cf` を使う。

## セットアップ

```sh
direnv allow
pnpm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars   # Public Key と Bot Token を設定する
pnpm dev                                                  # http://127.0.0.1:8787
```

`apps/worker/cloudflare.config.ts` の `DISCORD_APPLICATION_ID` と `DISCORD_GUILD_ID` を書き換える。

## Discord 側

1. Developer Portal でアプリを作成し、Public Key と Bot Token を用意する
2. Interactions Endpoint URL に `https://<worker>/discord/interactions` を設定する
3. スラッシュコマンドを登録する

```sh
DISCORD_APPLICATION_ID=... DISCORD_GUILD_ID=... DISCORD_BOT_TOKEN=... pnpm register:commands
```

## 使い方

`/member apply` は入部申請の Web フォーム（`/apply`）の URL を返し、`/member whoami` は自分の登録内容を返す。
管理者は `/member list|pending|roles check|reset user` を使う。承認されると登録情報に反映される。
学年ロールの対応付けと年度の操作はダッシュボードから行う。ダッシュボードの「年度」から一括進級を承認すると、対象者の学年を先に進め、対象者へ更新リンク付きの DM を送信する。承認待ちの通知は、ダッシュボードで指定したチャンネルにも承認ボタン付きで送信できる。

## 手元で interaction を試す

Discord に接続せず、署名付きの interaction を実際のルートに通して、返信内容を確認できる。

```sh
# 登録済みの自分として /member whoami
pnpm --filter @discord-manager/worker simulate member whoami \
  --user 111111111111111111 --name okazu --seed-user --grade 3

# 管理者として /member list
pnpm --filter @discord-manager/worker simulate member list \
  --admin --user 111111111111111111 \
  --member 111111111111111111,okazu,3,active

```

承認待ちなど状態が必要なものは、`src/interactions/scenario.test.ts` の seed 例を参考にする。

主な option は `--option key=value`（コマンドの引数）、`--profile key=value`、`--member id,name,grade,status`、`--json`。
このモードは Node 上で動作するため、Durable Object の SQLite や alarm は使わず、action / dispatch / Discord REST との配線を確認するためのもの。

起動中の `cf dev` を実際の HTTP 経由で呼びたいときは `--url` を使う。偽の Discord API が返信を表示する。

```sh
# .dev.vars に DISCORD_API_BASE=http://127.0.0.1:8788 を足す（または cf dev -- --var DISCORD_API_BASE:http://127.0.0.1:8788）
pnpm --filter @discord-manager/worker simulate --url http://127.0.0.1:8787 member whoami --user 111111111111111111
```

初回は `apps/worker/.dev.keys.json` に開発用の鍵を作成する。表示された公開鍵を `.dev.vars` の `DISCORD_PUBLIC_KEY` に設定し、`cf dev` を起動し直す。
`--url` モードは開発用 Durable Object のデータを使うため、`--member` / `--seed-user` では seed しない。

## デプロイ

main への push で GitHub Actions が自動デプロイする。リポジトリの secrets に `CLOUDFLARE_API_TOKEN`、variables に `CLOUDFLARE_ACCOUNT_ID` を登録しておく。

`cf auth login` 済みの環境でデプロイする場合は `pnpm run deploy` を実行する。事前に本番の secrets を登録する。

```sh
for name in DISCORD_PUBLIC_KEY DISCORD_BOT_TOKEN DISCORD_CLIENT_SECRET SESSION_SECRET DASHBOARD_TOKEN; do
  cf workers secrets update "$name" --worker discord-manager --type secret_text
done
```

`DISCORD_CLIENT_SECRET` は Developer Portal の OAuth2 から取得する。Redirects に
`https://<worker>/auth/callback` を登録する。
