# 現状（2026-12-09 未明時点）

オーナーが寝ている間に進めた分のまとめ。

## できていること

- 台帳（Durable Object / SQLite）: 部員・個人情報の分離、学年の導出、年度履歴、監査ログ
- スラッシュコマンド: `/member apply|whoami|list|register|pending|roles|sync_roles|grade_role`, `/year snapshot|rollover`
- 入部フロー: `/member apply` のモーダル → 承認待ち → `/member pending` の承認ボタン → `member.register` 実行 → 学年ロールをキューに積む
- ロール付与: `role_jobs` キュー + DO alarm。1ティック1件・1.2秒間隔で直列に送る（429 は `DiscordRet` が retry_after を待つ）
- 学年更新: `/year rollover` で試算 → 承認 → 適用（年度レコード・卒業処理・ロール付け替え）
- 学年ロール設定: `/member grade_role show|set|clear`
- dashboard: Discord OAuth（identify + ギルド管理者判定）、セッション Cookie、`/api` はセッション or 共有トークン
- 学年不明・マッピング未設定を「ずれは無い」と言い切らない `/member roles`

## 未設定・オーナーの作業が要るもの

1. `DISCORD_CLIENT_SECRET`（Discord Developer Portal → OAuth2 → Client Secret）
   - 未設定の間は `/auth/login` が 503 を返す（プレースホルダ `not-configured` が入っている）
   - 設定: `cf workers secrets update DISCORD_CLIENT_SECRET --worker discord-manager --type secret_text`
2. Discord Developer Portal の OAuth2 → Redirects に
   `https://discord-manager.tuatmcc-com.workers.dev/auth/callback` を登録
3. `SESSION_SECRET` は生成済みで登録済み（30日ほどで替える前提の運用にするとよい）
4. ギルドへの通知（承認依頼のチャンネル投稿）は意図的に未実装。実装する場合は
   `member.submit` から承認メッセージを投稿し、`pending.approve` のボタンをそこに置く

## 落とし穴メモ

- action の入力は Discord のオプション名に合わせて snake_case（Discord は小文字のみ許可）
- サブコマンドの値は `data.options[0].options`、グループはさらに1段深い
- モーダルは defer 後に返せないので `response: 'modal'` の action だけ ACK 前に実行する
- `deriveGrade` は maxGrade で頭打ちになるので、卒業判定は上限なしで計算する
