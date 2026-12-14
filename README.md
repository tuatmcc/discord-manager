# discord-manager

部員管理用の Discord bot。Cloudflare Workers + Durable Objects で動かす。CLI は `wrangler` ではなく `cf` を使う。
1つの Discord サーバー専用で、`DISCORD_GUILD_ID` のサーバーだけを扱う。

## セットアップ

```sh
direnv allow
pnpm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars   # Public Key と Bot Token を設定する
pnpm dev                                                  # http://127.0.0.1:8787
```

`apps/worker/cloudflare.config.ts` の `DISCORD_APPLICATION_ID` と `DISCORD_GUILD_ID` を書き換える。

開発は `main` を trunk として直接 commit する。push の前に品質ゲートを通すため、nix を使わない環境では `git config core.hooksPath .githooks` を実行して pre-push hook を有効化する。

## Discord 側

1. Developer Portal でアプリを作成し、Public Key と Bot Token を用意する
2. Interactions Endpoint URL に `https://<worker>/discord/interactions` を設定する
3. スラッシュコマンドを登録する

```sh
DISCORD_APPLICATION_ID=... DISCORD_GUILD_ID=... DISCORD_BOT_TOKEN=... pnpm register:commands
```

## DB スキーマ

サーバーの登録情報は Durable Object の SQLite に保存し、スキーマは Drizzle で定義する。
`apps/worker/src/agent/schema.ts` を変えたらマイグレーションを生成し、`apps/worker/drizzle/` をコミットする。

```sh
pnpm --filter @discord-manager/worker db:generate
```

## 使い方

`/member apply` は入部申請の Web フォーム（`/apply`）の URL を返し、`/member whoami` は自分の登録内容を返す。
管理者は `/member list|pending|roles check|reset user` を使う。承認されると登録情報に反映される。
学年ロールの対応付けと一括進級はダッシュボードから行う。ダッシュボードの概要にある「年次更新」から一括進級を承認すると、対象者の学年を先に進め、対象者へ更新リンク付きの DM を送信する。承認待ちの通知は、ダッシュボードで指定したチャンネルにも承認ボタン付きで送信できる。

## 手元で interaction を試す

起動中の `cf dev` に署名付きの interaction を送り、偽の Discord API が受け取った返信を表示する。開発用 Durable Object の SQLite をそのまま使う。

```sh
# .dev.vars に DISCORD_API_BASE=http://127.0.0.1:8788 を足す（または cf dev -- --var DISCORD_API_BASE:http://127.0.0.1:8788）
pnpm --filter @discord-manager/worker simulate --url http://127.0.0.1:8787 member whoami --user 111111111111111111

# 管理者として /member list
pnpm --filter @discord-manager/worker simulate --url http://127.0.0.1:8787 \
  member list --admin --user 111111111111111111
```

初回は `apps/worker/.dev.keys.json` に開発用の鍵を作成する。表示された公開鍵を `.dev.vars` の `DISCORD_PUBLIC_KEY` に設定し、`cf dev` を起動し直す。

主な option は `--option key=value`（コマンドの引数）、`--component customId`、`--modal customId --value key=value`、`--ping`。
状態を seed した通し確認は `src/interactions/scenario.test.ts` を参考にする（実 Durable Object を使う）。

## デプロイ

main への push で GitHub Actions が自動デプロイする。リポジトリの secrets に `CLOUDFLARE_API_TOKEN`、variables に `CLOUDFLARE_ACCOUNT_ID` を登録しておく。

`cf auth login` 済みの環境でデプロイする場合は `pnpm run deploy` を実行する。事前に本番の secrets を登録する。

```sh
for name in DISCORD_PUBLIC_KEY DISCORD_BOT_TOKEN DISCORD_CLIENT_SECRET SESSION_SECRET DASHBOARD_TOKEN; do
  cf workers secrets update "$name" --worker discord-manager --type secret_text
done
```

`DISCORD_CLIENT_SECRET` は Developer Portal の OAuth2 から取得する。Redirects に
`https://<worker>/auth/callback` を登録する。スコープは `identify` だけを使い、
ログインした人が `DISCORD_GUILD_ID` のサーバーで管理権限を持つかは bot で確認する。
