# 設計メモ

部員管理 Discord bot の構成。Cloudflare 上で動かす前提で、2026-12 時点の各製品仕様を確認した上での結論。

## 全体

**操作層（action layer）が中心**。`member.whoami` のような型付き関数を1回書き、
スラッシュコマンド / Components v2 のボタン / MCP ツール / dashboard API / LLM のツールは
全部その薄いアダプタにする。ここを分けないとロジックが5箇所に生える。

dashboard は Pages を使わず、worker の静的アセット（`apps/dashboard/dist`）として配る。
dev も本番も worker の1オリジンに揃える。

## データモデル

台帳は Durable Object の SQLite に持つ。マイグレーションは `schema_meta` のバージョンで管理する。

| テーブル                        | 役割                                                                                |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| `members`                       | Discord に紐づく台帳。表示名・状態・学年だけ。**個人情報は持たない**                |
| `member_profile_fields`         | 個人情報。`(discord_id, field_key, value)` の縦持ちで、項目追加にスキーマ変更が不要 |
| `member_year_records`           | 年度ごとのスナップショット（`(discord_id, fiscal_year)` が主キー）                  |
| `guild_settings`                | ギルド設定（`fiscal.start_month`, `grade.role.<n>`）                                |
| `pending_actions` / `audit_log` | 承認待ちと監査ログ                                                                  |

学年は `members.grade` が正で、入学年度は持たない。値は 1〜4=学部、5〜6=修士、10=OB・OG
（博士後期は OB/OG に寄せる）。進級確認は dashboard から始め、対象者に DM で回答を求める
（既定の年度始まりは4月）。

### 個人情報の扱い

- 台帳（`members`）と個人情報（`member_profile_fields`）を分けるので、一覧系のクエリが PII を触らない
- `/api` は既定でマスク（`岡***`）。値を出す導線は Discord OAuth のセッションと管理者判定を入れてから
- `member.whoami` は本人にだけ返す（ephemeral）ので、ここでは本人の値をそのまま出す

## 確認した仕様（要点）

### Cloudflare Agents SDK

- 実体は Durable Object + `Lifecycle` + capabilities（`State` / `Scheduler` / `WebSockets` / `MCPClientManager`）。
  `Agent` クラスはそのプリセット。
- Pi は harness。`PiHarness` が transcript / inbox を DO の SQLite（`pi_*`）に置き、eviction 後も alarm で再開する。
  `agents/models/pi-ai` 経由で Workers AI / AI Gateway をそのまま使える。
  **Pi Durable は experimental**（`agents` 0.34+ で Pi 1.6 系、minor 跨ぎの rollback 不可）。
- `Scheduler`（`agents/schedules`）: `set(when, callbackName, payload, { retry, idempotent })`。
  `number`=遅延 / `Date`=日時 / `string`=cron。**cron は UTC・分精度**。JST 4/1 00:00 は `"0 15 31 3 *"`。
- Scheduler の callback は「オブジェクト上の他の全ジョブと同時に1本ずつ」。大量処理は job queue の
  `rescheduleAt` / `"yield"` で分割する。
- `State` は 1 DO に1つの JSON 値専用。表形式のデータは `ctx.storage.sql` で自前テーブル。

### MCP

- サーバは `createMcpHandler`（`agents/mcp/server`＋`@modelcontextprotocol/server` v2）でステートレスに出す。
  `McpAgent` は deprecated。DO は不要で、Worker の `/mcp` から台帳へ RPC すればいい。
- 認証は `@cloudflare/workers-oauth-provider` v1 系。`OAuthAuthorizationServer`（`OAUTH_KV` 必須）と
  `OAuthResourceServer`（service binding で `validateToken`）に分かれ、`/authorize` だけ自前で書いて
  Discord OAuth を上流にする。

### Discord

- interaction は **3秒以内に初回応答**、token は **15分**。LLM も DO も待たずに `DEFERRED_*` で ACK してから edit する。
- Components v2 は `1 << 15`。**content / embeds は無効**、Text Display のみ。
  **1メッセージ最大40コンポーネント**、Text Display 4000字、Action Row のボタンは5個まで。
  一度付けたフラグは外せない。
- コンポーネント type: Action Row 1 / Button 2 / Section 9 / Text Display 10 / Separator 14 / Container 17 /
  Label 18 / File Upload 19 / Radio Group 21 / Checkbox Group 22 / Checkbox 23。
- レート制限は数値が非公開。「ハードコードするな、ヘッダ（`X-RateLimit-*`）を読め」が公式見解。
  ロール付与はギルド単位で直列化する。
- OAuth2 の scope は `identify` / `guilds` / `guilds.members.read`。token endpoint は form-encoded のみ（JSON 不可）。
  S256 PKCE 可。`guilds` の応答にロールは無いので、管理者判定は bot token で member を引く。

### 台帳の置き場所

- DO SQLite: 1オブジェクト 10GB、1行 8MB、100カラム、CPU 30秒（最大5分）。DO ごとに独立なので横断クエリは fan-out。
- D1: 1DB 10GB、クエリ30秒、1 invocation 1000クエリ。
- 台帳の主は DO。dashboard の重い検索が要るなら D1 は読み取り専用ミラーにする（二重管理は必ずズレる）。
- Workflows: ステップ既定10,000、step 結果 1MiB、インスタンス状態 1GB、同時実行 50,000。
  一括ロール更新・帳票生成はここ（step ごとのリトライ、`step.sleep`、承認待ちが使える）。

## 落とし穴

1. **Workers で gateway は持てない。** 常時接続前提の discord.js ゲートウェイは不可 → `guildMemberAdd` が取れない。
   回避: 入部はフォーム/承認フロー経由にする、`GET /guilds/{id}/members?after=` をポーリングする、
   ゲートウェイだけ別ホストに置く。**設計の前提にしないと後で詰む。**
2. **3秒 vs LLM。** 先に ACK、後で edit。長い処理は 15分 token を超えるので、超過分は通常メッセージにする。
3. **DO の直列性。** 台帳 DO に Pi を同居させると、長いターンが他の interaction を待たせる。LLM 側は別 DO に割る。
4. **Scheduler は1本ずつ。** 一括処理は Workflow に逃がす。年次処理は dry-run → 差分提示 → 承認 → 適用の4段。
5. **ロール階層。** bot のロールが学年ロールより下だと 403。
6. **`GUILD_MEMBERS` は privileged intent。** REST のメンバー取得にも要る。
7. **個人情報。** 本名は同意取得・監査ログ・既定マスク。MCP のスコープを read/write で分け、write は承認必須。
8. **Generative UI は信用しない。** モデルには components 全体ではなく slot（文言・選択肢）だけ埋めさせる。
   `custom_id` は action への参照だけにして、パラメータは台帳側に保存する。
9. **`IS_COMPONENTS_V2` は後から外せない。** 既存メッセージを編集して v2 化すると content が消える。
10. **Pi のバージョン固定。** deploy 後にロールバックすると会話が壊れる（roll forward のみ）。
