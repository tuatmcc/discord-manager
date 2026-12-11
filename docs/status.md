# 現状（2026-12-10 時点）

夜間に進めた分のまとめ。Discord への通知は一切送っていない（意図的に未実装）。

## コマンド

`/member`

- `apply` … 入部申請の Web フォーム（`/apply`）の URL を ephemeral で返す。
  回答はブラウザで行う（Discord OAuth で本人を特定）。項目は Google フォーム（2025年度 MCC入部フォーム）と同じ。
  表示名はフォームで聞かず、Discord のアカウント（サーバーニックネーム優先）から取る。
- `whoami` … 自分の登録内容（ephemeral）
- `list [grade] [status]` … 部員一覧
- `reset user` … 登録を消して入部フローをやり直す（管理者のみ・承認を挟む）。
  台帳・個人情報・年度履歴・承認待ち・進級確認の対象・未処理のロールジョブを消し、学年ロールも外す。
  監査ログは残す
- `pending` … 承認待ち一覧（承認ボタンつき）
- `roles check [user]` … 台帳の学年とロールのずれ（判定不能なら理由を出す）

学年の変更・退部・学年ロールの対応づけ（登録・解除）・全員の再同期は dashboard から行う。
コマンドには置かない（設定やキューを変えるだけで結果を返さない操作は dashboard に寄せる）。
書き込みは dashboard の API も操作層（actions）を通して実行する。
対応を変えたあと「全員を再同期」を押すと、`role_resync_jobs` に積まれた順に alarm が1人ずつ
突き合わせ、差分だけ `role_jobs` に流れる。
同じロールを複数の学年には割り当てられない（保存は 409）。既存の重複は自動で直さないので、
画面で重複を確認して片方を外す。
保存時に存在しない（削除済み）ロール・@everyone・連携アプリの managed ロールは 400 で弾く。
監査ログの `detail` は成功が `ok:true`、拒否が `ok:false` と `code`（conflict / forbidden / invalid / unavailable）。
拒否の HTTP ステータスは conflict 409 / forbidden 403 / invalid 400 / unavailable 502。
例外（500）は実行が始まらないので監査行が残らない。承認で実行した action も同じ形で残る。

年度のスナップショット記録と4月の進級確認（DM）も dashboard の「年度」から行う
（`POST /api/g/:guildId/years/:fiscalYear/snapshot|rollover`）。
登録のリセットは `/member reset` に加えて
dashboard の部員詳細からも申請できる（`POST /api/g/:guildId/members/:discordId/reset`）。

## 仕組み

- 入部フロー: `/member apply` が Web フォームの URL を返す → ブラウザで回答 → 承認待ち →
  承認時に `member.register.execute` が登録してロールキューに積む。
  - フォーム（dashboard の `/apply`）: Discord OAuth（`identify` + `guilds`）で本人を特定し、
    ギルドに参加している人だけが送信できる（未参加なら参加を促す）。
    項目は 氏名・ふりがな・性別・学科・学年・学籍番号・大学メール・緊急連絡先・保険加入・その他（任意）・同意。
    学年は 学部1〜4年 / 修士1〜2年 / OB・OG の7件（値は 1〜6, 10。博士後期は OB/OG に寄せる）。
    個人情報は `member_profile_fields` に項目名で入れる（full_name / furigana / gender / department /
    student_id / email / emergency_phone / insurance / note）。表示名は Discord から引く。
  - 送信は `POST /api/apply`。CSRF はセッションに紐づくトークン（`x-csrf-token`）と Origin の一致で防ぐ。
    二重送信は「開いている承認待ちがあるか」「すでに部員か」を DO の同じターンで見て 409 にする。
    期限は承認待ちの TTL（7日）で、切れたものは `expired` として画面に出す。
    `/member reset` で承認待ちごと消えるので、やり直しはそのまま再送できる。
  - OAuth は `state` と `nonce` を Cookie に置いて1回だけ受け付ける（callback で Cookie を消す）。
    戻り先（`next`）は同一オリジンのパスだけ許可する。
- 入部フォームのセッションはギルド参加者にも発行するので、dashboard の `/api` は `isAdmin` を要求する
  （`/api/apply` だけは参加者なら誰でも使える）。共有トークン（Bearer）は管理者として扱う。
- 承認は Discord（`/member pending`）と dashboard の両方から。dashboard の
  `POST /api/g/:guildId/pending/:id/approve|deny` はセッションの管理者として dispatch を通す
- 承認待ちは `pending_actions.fields_json` の項目（Container + Section + Separator）で表示する。
  action の内部名は出さない。管理者でない人には承認・却下ボタンを出さない。
  却下結果も同じレイアウトで項目を出す
- ロール付与は `role_jobs` キュー + DO alarm（1ティック1件・1.2秒間隔、404 は即失敗、他はバックオフ再試行）
- 全員の再同期は `role_resync_jobs` に積む（1ティック1人・1.2秒間隔で突き合わせ、失敗はバックオフして4回で failed）。
  dashboard の「全員を再同期」が `POST /api/g/:guildId/sync-roles` を叩く。1リクエストで人数分の Discord API は叩かない
- 4月の進級確認: dashboard の「年度」から開始し、対象者（学部1〜修士2の在籍者）と期限を見せて承認 → `year.rollover.start` が DM を送る。
  対象年度は進級後の学年が属する年度（4月前なら翌年度）。open な進級確認は同時に1つだけで、別年度のものが実行中なら新しく始めない。
  期限は申請時に決まり、承認時の再計算はしない。
  承認 API では `waitUntil` に回して裏で DM を送り、1リクエストで人数分の Discord API を待たない。
  DM は来年度の学年をこちらで計算して提示し、合っているかだけを聞く（「来年度は 学部3年 になる。合ってるか？」＋期限）。
  - 学部1〜3・修士1: 合ってる / 違う
  - 学部4: 合ってる（修士1＝大学院に進学）/ 学部4年のまま（留年）/ 卒業してOB・OG / 違う
  - 修士2: 修士2年のまま（留年）/ 卒業してOB・OG / 違う
    退部の選択肢は出さない（抜けた人はギルド退出の同期で台帳が left になり、DM も届かなくなる）。
    「違う」はモーダルで学年（学部1〜4・修士1〜2・OB・OG）と理由（任意）を受ける。
    OB/OG は卒業扱い。留年・計算どおりの進級・OB/OG はその場で反映し、飛び級・戻りや自由記述付きは
    管理者の承認待ち（`member.promotion.apply`）に積む（承認で反映、却下は据え置き）。
    回答で学年・年度レコード・ロール同期をその場で反映する。卒業は OB/OG（grade 10）として台帳に残し、
    理由を年度レコードの note に書く。
    期限は14日。7日前と2日前に未回答へリマインド（2回まで）。期限後の未回答は据え置きで閉じる。
    回答は1回だけ。期限後・回答済みの押下は理由を返して何もしない。
    DM を送れない人（DM を閉じている等）は `member.promotion.unreachable` の承認待ちに積む。
    手動の一括昇級（旧 `/year rollover` の適用）は廃止し、個別の修正は dashboard の部員詳細で学年を直す
- dashboard 認証は Discord OAuth（identify + ギルド管理者判定）＋ HMAC 署名セッション Cookie
- `/` は Discord OAuth（管理者のみ）でログインし、サマリ（在籍・承認待ち（申請）・退部・在籍者の学年別内訳）、
  部員一覧（状態/学年で絞り込み）、部員詳細（学年変更・退部・個別のロール同期・登録のリセット）、承認待ち（期限つきで承認/却下）、
  ロール同期キューの件数と直近20件（失敗を先頭）、
  「全員を再同期」ボタン（`POST /api/g/:guildId/sync-roles` で `role_resync_jobs` に積む）、
  年度（スナップショットの記録・4月の進級確認の起動）を出す。
  30秒ごとに自動更新する
- `/api/role-queue` は `{ queue, jobs }` を返す（`queue.resyncing` は再同期待ちの人数、`jobs` は `listRoleJobs` で `role_jobs` と `members` の LEFT JOIN）
- 旧 dashboard は `hc<ApiType>('')` で API を `/api` 抜きで叩いていたため、SPA フォールバックの HTML を
  JSON として読んで例外になり、一度もデータを出せていなかった。基点を `/api` に直し、JSON でない応答はエラーにした
- 個人情報（本名・学籍番号など）はマスクした値だけを dashboard の部員詳細に返す（生の値は API から返さない）。
  `GET /api/summary` は消費者が消えたので削除した

## アシスタント（dashboard）

dashboard の「アシスタント」から自然言語で部員・年度の操作ができる。worker の `GuildAssistant`
（`assistant:<guildId>:<actorId>`、台帳の `GuildAgent` とは別の DO）が Agents SDK の `PiHarness` + Pi Durable で動き、
モデルは Workers AI（`AI` binding、`ASSISTANT_MODEL` のモデル ID）を使う。既定は `@cf/zai-org/glm-4.7-flash`。
Free プランのアカウントは Free で使えるモデルを選ぶこと（Paid 専用のモデルは 403 で失敗する）。入り口は dashboard だけ。

- `POST /api/g/:guildId/assistant` body `{ message }`（2000字まで）→ `{ reply, actions }`。
  同じ actor の DO で実行中なら 409。actor は DO の名前から決まり、監査の `actorId` になる。
- ツールは `llm: true` の action だけ。公開は member.list/grade/leave/roles.check/roles.set/roles.clear/pending/reset
  と year.snapshot/rollover。member.apply・member.whoami・promotion._・member.promotion._・`*.execute`・`*.start` は出さない。
- 実行は dispatcher を通すので、管理者権限・zod・承認待ち・監査行はコマンドと同じ。ツールの結果は
  Discord と同じマスク済みのテキストだけ。承認待ちの操作は成功ではなく「まだ実行していない」と返す。

## オーナーの作業が要るもの

1. `DISCORD_CLIENT_SECRET`（Developer Portal → OAuth2）。未設定の間 `/auth/login` は 503
   `cf workers secrets update DISCORD_CLIENT_SECRET --worker discord-manager --type secret_text`
   （デプロイを通すためプレースホルダ `not-configured` が入っている）
2. OAuth2 の Redirects に `https://discord-manager.tuatmcc-com.workers.dev/auth/callback`
3. 実 Discord でのロール付与はまだ1件も流していない（dashboard のロール同期キューで確認できる）
4. 通知（承認依頼のチャンネル投稿）は未実装。実装するなら `member.submit` から承認ボタン付きで投稿する
5. コマンドから `grade` / `leave` / `roles show` / `year` を外したので、deploy 後に `pnpm register:commands` で再登録する
   （再登録するまで Discord 側に古いコマンドが残る。実行すると dashboard を使うよう案内が返る）

## 落とし穴メモ

- オプション名は Discord の制約で snake_case（小文字のみ）
- サブコマンドの値は `data.options[0].options`、グループはさらに1段深い
- モーダルは defer 後は返せないので `response: 'modal'` の action だけ ACK 前に実行する（I/O 禁止）
- モーダル送信の応答でもう1枚のモーダルは開けない。次のモーダルはボタン（MessageComponent）から開く
  （`peekModalAction` はコマンドとボタンの両方を見る）
- DM ではギルドの台帳もロールも扱えないので、interaction に `guild_id` が無ければモーダルを開く前に断る
  （進級確認 `promotion.*` だけは DM で答えるので例外。DM では ephemeral を付けない）
- モーダルの custom_id は `act:<actionId>:<payload>`。actionId より後ろのコロンはまとめて arg として渡る
- `deriveGrade` は maxGrade で頭打ち。卒業判定は上限なしで計算する
- `ApiType` に Cloudflare の `Env` を持ち込むと dashboard の typecheck が壊れるので、書き込み系 API は `app.ts` 側に置く
