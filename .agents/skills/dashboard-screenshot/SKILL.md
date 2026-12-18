---
name: dashboard-screenshot
description: ログインなしでダッシュボードのスクリーンショットを撮る手順。画面（UI）を変更したときの見た目確認やスクショ添付が必要なときに使う。
---

# ダッシュボードのスクリーンショット

## 目的と前提

このスキルはアプリケーション本体を変更せず、スキル配下のスクリプトだけでログイン回避とシード投入と撮影を行う。
秘密情報はダミー値だけでよく、実 Discord には接続しない。

前提として `apps/worker/.dev.vars` にダミー値を用意する。
`DISCORD_PUBLIC_KEY` は64桁の0にし、`DISCORD_BOT_TOKEN` はダミー文字列にし、`SESSION_SECRET` は任意のダミー文字列にする。
`DISCORD_API_BASE` は `http://127.0.0.1:8788` にする。

```dotenv
DISCORD_APPLICATION_ID=dev-dummy-app-id
DISCORD_GUILD_ID=900000000000000001
DISCORD_PUBLIC_KEY=0000000000000000000000000000000000000000000000000000000000000000
DISCORD_BOT_TOKEN=dev-dummy-token
SESSION_SECRET=dev-only-session-secret
DASHBOARD_TOKEN=dev-dashboard-token
DISCORD_API_BASE=http://127.0.0.1:8788
```

スキル依存は初回だけ入れる。
次のコマンドで Playwright をインストールする。

```bash
npm --prefix .agents/skills/dashboard-screenshot/scripts install
npx --prefix .agents/skills/dashboard-screenshot/scripts playwright install chromium
```

Playwright のブラウザを入れない場合は、代わりに `CHROME_BIN` にシステムの Chrome のパスを指定する。

## 工程1 偽Discord APIを起動する

別ターミナルで常駐の偽 Discord API を起動する。

```bash
node .agents/skills/dashboard-screenshot/scripts/fake-discord.mjs
```

## 工程2 開発サーバーを起動する

ルートで開発サーバーを起動する。
初回はこの工程を一度起動して Durable Object のデータベースを作ってから停止し、工程3のシードを実行する必要がある。

```bash
pnpm dev
```

起動できたら `curl http://127.0.0.1:8787/health` で応答を確認する。
続けてトークン付きで部員一覧を叩き、Durable Object を初期化してマイグレーションを完了させる。
マイグレーションは Durable Object が初めて使われたときに適用されるため、この一手がないとシードが列不足で失敗する場合がある。

```bash
curl -H "Authorization: Bearer dev-dashboard-token" http://127.0.0.1:8787/api/members
```

## 工程3 シードを投入する

開発サーバーを停止してからシードを実行し、終わったら開発サーバーを再起動する。
シードはローカルの開発用 SQLite データベースに架空の部員、入部申請、学年変更申請、設定、ロールキューを冪等に投入する。

```bash
node .agents/skills/dashboard-screenshot/scripts/seed.mjs
```

DB を明示したいときは `--db` に SQLite ファイルのパスを指定する。

## 工程4 撮影する

開発サーバーが起動した状態で撮影スクリプトを実行する。
撮影スクリプトは `.dev.vars` の `SESSION_SECRET` からセッション Cookie を自前発行して注入するので、Discord ログイン画面を経ずにダッシュボードを開ける。
`--session-secret` を渡すと `.dev.vars` の代わりにその値を直接使える。

```bash
node .agents/skills/dashboard-screenshot/scripts/screenshot.mjs --url http://127.0.0.1:8787/settings --out /tmp/opencode/settings.png
```

トップページは `--url http://127.0.0.1:8787/` で撮影する。
ページ全体を撮りたいときは `--full-page` を付け、入部フォームなどログイン不要なページは `--no-login` を付ける。
画面サイズは `--width` と `--height` で変えられる。
スマホの画面で確認したいときは `--mobile` を付ける。
`--mobile` を付けると iPhone 相当の390x844ビューポート、タッチ操作、モバイルのユーザーエージェントで撮影する。
`--width` と `--height` を同時に指定したときはそちらが優先されるため、タブレット等の別サイズもこの組み合わせで撮れる。

```bash
node .agents/skills/dashboard-screenshot/scripts/screenshot.mjs --mobile --url http://127.0.0.1:8787/ --out /tmp/opencode/home-mobile.png
```

要素が表示されてから撮りたいときは `--selector` に CSS セレクタを指定し、待ち時間を延ばしたいときは `--delay` を増やす。

撮ったら画像を read ツールで実際に見て、部員一覧と承認待ちと設定の内容が映っているか確認する。
UI を変更したときは報告にスクリーンショットを添付する。

## トラブルシューティング

ログイン画面のまま戻される場合は、`.dev.vars` の `SESSION_SECRET` と起動中の `cf dev` の秘密情報が食い違っていないか確認する。
`.dev.vars` を編集した後は `cf dev` を再起動する。

シードで DB が見つからない場合は、工程2を一度起動して Durable Object を作ったか確認する。
シードで `auto_rollover` 列がないと出る場合は、工程2でトークン付きの部員一覧を叩いて Durable Object を初期化していないためである。
その場合は開発サーバーを起動して初期化してから停止し、シードを再実行する。

シードで locked エラーが出る場合は、`cf dev` が停止しているか確認する。
起動したまま SQLite を触ると競合する。

ロールとチャンネルが 502 になる場合は、偽 Discord API が起動しているか確認する。
`DISCORD_API_BASE` が `http://127.0.0.1:8788` を向いているかも確認する。

撮影結果が真っ白になる場合は、`--selector` で待つ要素を指定し、`--delay` を増やす。

## 安全上の注意

`.dev.vars` と `node_modules` をコミットしない。
シードの個人情報は全て架空のダミーであり、実在する部員の情報を入れない。
スクリプトはローカルの開発用データベースと `.dev.vars` しか触らない。
