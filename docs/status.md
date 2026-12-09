# 現状（2026-12-09 未明時点）

夜間に進めた分のまとめ。Discord への通知は一切送っていない（意図的に未実装）。

## コマンド

`/member`

- `apply [user]` … 入部申請を始める。Google フォーム（2025年度 MCC入部フォーム）と同じ項目を
  モーダル3枚で集める。1枚目=氏名・ふりがな・性別・学科・学年、2枚目=学籍番号・大学メール・
  緊急連絡先・保険加入、3枚目=その他（任意）・個人情報の同意。各ステップは
  ephemeral の「次へ」ボタンでつなぐ（モーダル送信の応答では次のモーダルを開けないため）。
  表示名はフォームで聞かず、Discord のアカウント（サーバーニックネーム優先）から取る。
  `user` は管理者のみ指定でき、省略時は自分。代理申請は同意を取らず、承認待ちを積むところまで。
- `whoami` … 自分の登録内容（ephemeral）
- `list [grade] [status]` … 部員一覧
- `leave user` … 退部にする（学年ロールも外す）
- `reset user` … 登録を消して入部フローをやり直す（管理者のみ・承認を挟む）。
  台帳・個人情報・年度履歴・承認待ち・入部申請の下書き・未処理のロールジョブを消し、学年ロールも外す。
  監査ログは残す
- `grade user [grade]` … 学年を設定する（省略で学年不明に戻す）
- `pending` … 承認待ち一覧（承認ボタンつき）
- `roles check [user]` … 台帳の学年とロールのずれ（判定不能なら理由を出す）
- `roles show` … 学年→ロールの対応
- `roles set grade:N role:@…` … 対応づけ
- `roles clear grade:N` … 対応を消す
- `sync_roles [user]` … 台帳に合わせてロールを付け替える（キューに積む）

`/year`

- `snapshot [fiscal_year]` … 今年度の学年を履歴に記録
- `rollover [fiscal_year]` … 4月の進級確認（DM）を始める → 承認 → DM 送信

## 仕組み

- 入部フロー: `apply` → モーダル3枚（`member.submit` → `member.submit.step2` → `member.submit.step3`）→
  承認待ち（承認時に `member.register.execute` が登録してロールキューに積む）。
  途中までの入力は `apply_drafts`（DO）に持ち、ステップごとに15分延長・失効する。
  下書きは `open` / `submitted` / `superseded` / `cancelled` の状態を持ち、古い「次へ」を押されても
  「期限切れ」「新しい申請に置き換わった」「キャンセル済み」を返す（ボタンの時点で下書きを1回読む）。
  各ステップのメッセージには「キャンセル」ボタンを置き、押すと下書きを無効にしてボタンを消す。
  個人情報は `member_profile_fields` に項目名で入れる（full_name / furigana / gender / department /
  student_id / email / emergency_phone / insurance / note）。
  管理者が `user` を指定した代理申請も同じ経路で、承認待ちを積むところまで。
  表示名（ハンドルネーム）はフォームでは聞かず、提出時に Discord から引く（ニックネーム → グローバル表示名 → ユーザー名）。
  学年は String Select で 学部1〜4年 / 修士1〜2年 / OB・OG の7件。選択値は送信時に数値へ変換して保存する。
  学年の数値は 1〜4=学部、5〜6=修士、10=OB・OG（博士後期課程は OB/OG に寄せ、7〜9 は使わない）。
  旧・博士後期課程の 7〜9 が届いた場合（古いモーダル・`/member grade`）は OB/OG に寄せる。
  入学年度は持たない（学年が正）。昇級は 4月の DM（`/year rollover`）で本人が答える。
  （モーダルは 15 分で失効・nonce で二重送信を防ぐ。キャンセルは Discord がイベントを送らないため、
  開く時点で状態を作らないことで後始末を不要にしている）
- 承認は Discord（`/member pending`）と dashboard の両方から。dashboard の `POST /api/pending/:id/approve|deny`
  はセッションの管理者として dispatch を通す
- 承認待ちは `pending_actions.fields_json` の項目（Container + Section + Separator）で表示する。
  action の内部名は出さない。管理者でない人には承認・却下ボタンを出さない。
  却下結果も同じレイアウトで項目を出す
- ロール付与は `role_jobs` キュー + DO alarm（1ティック1件・1.2秒間隔、404 は即失敗、他はバックオフ再試行）
- 4月の進級確認: `/year rollover` が対象者（学部1〜修士2の在籍者）と期限を見せて承認 → `year.rollover.start` が DM を送る。
  DM は来年度の学年をこちらで計算して提示して確認する（「来年度は 学部2年 になります。合ってますか？」）。
  学部4は「修士1年（大学院に進学）」を既定にしつつ「学部4年のまま（留年）」「卒業してOB・OG」も並べ、
  修士2は次が無いので「修士2年のまま（留年）」「卒業してOB・OG」を提示する。
  選択肢は 合ってる / 留年 / 卒業 / 違う / 退部する（その学年にあるものだけ。B4・M2 で5個＝1行）。
  「違う」はモーダルで学年（学部1〜4・修士1〜2・OB・OG）と理由（任意）を受け、留年か計算どおりの進級で
  理由も無ければその場で反映する。飛び級・戻り・OB/OG・自由記述は管理者の承認待ち（`member.promotion.apply`）に積む。
  回答で学年・年度レコード・ロール同期をその場で反映する。卒業は OB/OG（grade 10）として台帳に残し、
  理由を年度レコードの note に書く（退部とは別）。退部は status=left で学年は変えない。
  期限は14日。7日前と2日前に未回答へリマインド（2回まで）。期限後の未回答は据え置きで閉じる。
  回答は1回だけ。期限後・回答済みの押下は理由を返して何もしない。
  DM を送れない人（DM を閉じている等）は `member.promotion.unreachable` の承認待ちに積む。
  手動の一括昇級（旧 `/year rollover` の適用）は廃止し、個別の修正は `/member grade` を使う
- dashboard 認証は Discord OAuth（identify + ギルド管理者判定）＋ HMAC 署名セッション Cookie

## オーナーの作業が要るもの

1. `DISCORD_CLIENT_SECRET`（Developer Portal → OAuth2）。未設定の間 `/auth/login` は 503
   `cf workers secrets update DISCORD_CLIENT_SECRET --worker discord-manager --type secret_text`
   （デプロイを通すためプレースホルダ `not-configured` が入っている）
2. OAuth2 の Redirects に `https://discord-manager.tuatmcc-com.workers.dev/auth/callback`
3. 実 Discord でのロール付与はまだ1件も流していない（`/member sync_roles` で確認できる）
4. 通知（承認依頼のチャンネル投稿）は未実装。実装するなら `member.submit` から承認ボタン付きで投稿する
5. dashboard からの学年ロール編集画面は未着手（コマンドを正とする方針）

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
