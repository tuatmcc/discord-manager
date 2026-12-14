# AGENTS.md

- コミット前に `pnpm fmt`、`pnpm lint`、`pnpm typecheck`、`pnpm test` を回す。
- CLI は `cf`。`wrangler` はバンドラとして devDependency にあるだけで、直接叩かない。
- dashboard は worker のコードを import しない。API は `hc` で型付けしたクライアント経由で叩く。
- 操作は `src/actions/` に集約し、スラッシュコマンド・ボタンから同じ action を呼ぶ。
- `src/agent/` には決定論的な処理だけを置く。
- サーバーの登録情報は Durable Object の SQLite を正とする。D1 を追加する場合は読み取り専用ミラーにする。
- 個人情報（本名・学籍番号）はログ・監査ログに出さない。管理者だけが使うダッシュボードAPIでは生値を返してよい。
- UI をいじったときはスクリーンショットを貼って報告する。
