# discord-manager

部員管理の Discord bot。Cloudflare Workers + Durable Objects で動かす。CLI は `wrangler` ではなく `cf`。

## セットアップ

```sh
direnv allow
pnpm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars   # Public Key と Bot Token を埋める
pnpm dev                                                  # http://127.0.0.1:8787
```

`apps/worker/cloudflare.config.ts` の `DISCORD_APPLICATION_ID` と `DISCORD_GUILD_ID` を書き換える。

## Discord 側

1. Developer Portal でアプリを作り、Public Key と Bot Token を用意する
2. Interactions Endpoint URL に `https://<worker>/discord/interactions` を設定する
3. スラッシュコマンドを登録する

```sh
DISCORD_APPLICATION_ID=... DISCORD_GUILD_ID=... DISCORD_BOT_TOKEN=... pnpm register:commands
```

## 使い方

`/member apply` は入部申請の Web フォーム（`/apply`）を返し、`/member whoami` は自分の登録内容を返す。
管理者は `/member list|pending|roles check|reset user` を使う。承認されると登録情報に反映される。
学年ロールの対応づけと年度の操作は dashboard から行う。入部申請の承認依頼は dashboard で指定したチャンネルにも送れる。

## 手元で interaction を試す

Discord に繋がず、署名付きの interaction を本物のルートに通して返信内容を確認できる。

```sh
# 登録済みの自分として /member whoami
pnpm --filter @discord-manager/worker simulate member whoami \
  --user 111111111111111111 --name okazu --seed-user --grade 3

# 管理者として /member list
pnpm --filter @discord-manager/worker simulate member list \
  --admin --user 111111111111111111 \
  --member 111111111111111111,okazu,3,active

# ボタン（モーダルを返す action）
pnpm --filter @discord-manager/worker simulate --component act:promotion.correct:2026 --user 111111111111111111
```

モーダル送信は `--modal <customId> --value key=value` で送れる。承認待ちや進級確認の状態が必要なものは、`src/interactions/scenario.test.ts` の seed 例を参考にしてくれ。

主な option は `--option key=value`（コマンドの引数）、`--profile key=value`、`--member id,name,grade,status`、`--json`。
このモードは Node 上で動かすので、Durable Object の SQLite や alarm ではなく、action / dispatch / Discord REST との配線を見るためのもの。

起動中の `cf dev` を本物の HTTP 経由で叩きたいときは `--url` を使う。偽 Discord API が返信を表示する。

```sh
# .dev.vars に DISCORD_API_BASE=http://127.0.0.1:8788 を足す（または cf dev -- --var DISCORD_API_BASE:http://127.0.0.1:8788）
pnpm --filter @discord-manager/worker simulate --url http://127.0.0.1:8787 member whoami --user 111111111111111111
```

初回は `apps/worker/.dev.keys.json` に開発用の鍵を作る。表示された公開鍵を `.dev.vars` の `DISCORD_PUBLIC_KEY` に入れて `cf dev` を起動し直す。
`--url` モードは開発用 Durable Object のデータを使うので、`--member` / `--seed-user` では seed しない。

## デプロイ

main への push で GitHub Actions が自動デプロイする。リポジトリの secrets に `CLOUDFLARE_API_TOKEN`、variables に `CLOUDFLARE_ACCOUNT_ID` を登録しておく。

`cf auth login` 済みの手元でデプロイする場合は `pnpm run deploy` を実行する。事前に本番の secrets を登録する。

```sh
for name in DISCORD_PUBLIC_KEY DISCORD_BOT_TOKEN DISCORD_CLIENT_SECRET SESSION_SECRET DASHBOARD_TOKEN; do
  cf workers secrets update "$name" --worker discord-manager --type secret_text
done
```

`DISCORD_CLIENT_SECRET` は Developer Portal の OAuth2 から取る。Redirects に
`https://<worker>/auth/callback` を登録する。
