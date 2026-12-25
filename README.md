# discord-manager

部員管理用の Discord bot。Cloudflare Workers + Durable Objects で動き、`DISCORD_GUILD_ID` のサーバーだけを扱う。CLI は `cf` を使う。

## セットアップ

```sh
direnv allow
pnpm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars
pnpm dev
```

`.dev.vars` に Application ID・Guild ID・Public Key・Bot Token を設定する。Developer Portal の Interactions Endpoint URL は `https://<worker>/discord/interactions` にし、スラッシュコマンドは登録する:

```sh
DISCORD_APPLICATION_ID=... DISCORD_GUILD_ID=... DISCORD_BOT_TOKEN=... pnpm register:commands
```

## 使い方

部員は `/member apply`（入部申請フォーム `/apply` の URL）と `/member whoami`、管理者は `/member reset user` を使う。学年ロール・一括進級・承認待ち通知はダッシュボードで設定する。

## 開発

スキーマは `apps/worker/src/agent/schema.ts` の Drizzle 定義を正とし、変更したら `pnpm --filter @discord-manager/worker db:generate` で `apps/worker/drizzle/` を生成する。

`simulate` は署名付き interaction を `cf dev` に送り、偽の Discord API の返信を表示する。`.dev.vars` に `DISCORD_API_BASE=http://127.0.0.1:8788` を設定し、初回に作られる `.dev.keys.json` の公開鍵を `DISCORD_PUBLIC_KEY` にする。

```sh
pnpm --filter @discord-manager/worker simulate --url http://127.0.0.1:8787 member whoami --user 111111111111111111
```

オプションは `--option key=value`、`--component customId`、`--modal customId --value key=value`、`--ping`。シナリオテストは `src/interactions/scenario.test.ts` を参照する。

## デプロイ

`main` はステージング環境で、`main` への push で GitHub Actions から `staging` environment へ自動デプロイする。本番環境はまだない。

GitHub の `staging` environment は `main` ブランチからのデプロイだけを許可し、`CLOUDFLARE_API_TOKEN` secret と `CLOUDFLARE_ACCOUNT_ID` variable を environment に登録する。手元では `cf auth login` 後に `pnpm run deploy` を使う。

```sh
for name in DISCORD_APPLICATION_ID DISCORD_GUILD_ID DISCORD_PUBLIC_KEY DISCORD_BOT_TOKEN DISCORD_CLIENT_SECRET SESSION_SECRET DASHBOARD_TOKEN; do
  cf workers secrets update "$name" --worker discord-manager --type secret_text
done
```

`DISCORD_CLIENT_SECRET` は OAuth2 の `identify` スコープで取得し、Redirects に `https://<worker>/auth/callback` を登録する。管理権限は bot が `DISCORD_GUILD_ID` のサーバーで確認する。
