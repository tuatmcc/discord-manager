# AGENTS.md

## 開発スタイルは trunk として `main` へ直接入れる方法である

- `main` が trunk である。feature branch と Pull Request は作らない。作業は `main` へ直接 commit して push する。
- 変更を行ったら、必ず commit と push を一連の作業として行う。変更をローカルに残したまま終了しない。
- 並行作業は git worktree で隔離する。`main` は1つの worktree でしか checkout できないため、worktree 内では detached HEAD で作業し、push の直前に `origin/main` へ rebase してから `git push origin HEAD:main` で `main` へ直接 push する。push が競合したら fetch と rebase をやり直す。
- Pull Request では CI を回さない。`main` はステージング環境であり、`main` への push 時 CI が `fmt:check`、`lint`、`typecheck`、`test`、`build` を実行し、成功したら GitHub の `staging` environment へ deploy する。本番環境はまだない。
- push の前に `.githooks/pre-push` が `fmt:check`、`lint`、`typecheck`、`test` を実行し、失敗したら push できない。hook の有効化は `git config core.hooksPath .githooks` で行う。direnv の devShell に入ると自動で有効化される。
- Dependabot が作る Pull Request は GitHub 上で merge しない。ローカルで `main` に取り込み、pre-push hook を通してから push する。

- コミット前に `pnpm fmt`、`pnpm lint`、`pnpm typecheck`、`pnpm test` を回す。
- CLI は `cf`。`wrangler` はバンドラとして devDependency にあるだけで、直接叩かない。
- dashboard は worker のコードを import しない。API は `hc` で型付けしたクライアント経由で叩く。
- 操作は `src/actions/` に集約し、スラッシュコマンド・ボタンから同じ action を呼ぶ。
- `src/agent/` には決定論的な処理だけを置く。
- サーバーの登録情報は Durable Object の SQLite を正とする。D1 を追加する場合は読み取り専用ミラーにする。
- 個人情報（本名・学籍番号）はログ・監査ログに出さない。管理者だけが使うダッシュボードAPIでは生値を返してよい。
- UI をいじったときはスクリーンショットを貼って報告する。
