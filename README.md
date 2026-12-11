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
