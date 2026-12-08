# AGENTS.md

- コミットの前には `pnpm fmt` と `pnpm lint`（と `pnpm typecheck` と `pnpm test`）をしてネ☆
- 操作は `src/actions/` に集約する。スラッシュコマンド・ボタン・MCP・LLM ツールから同じ action を呼ぶこと。
- `src/agent/` には決定論的な処理だけを置く。LLM 呼び出しや自然言語の解釈を混ぜない。
- 台帳の真実の源は Durable Object の SQLite。D1 を足すなら読み取り専用ミラーにする。
- 個人情報（本名・学籍番号）は既定でマスクする。ログ・監査ログ・LLM のコンテキストに出さない。
- Components v2 は content / embeds が使えない。40コンポーネント / 4000字 / ボタン5個の制約は
  `src/discord/components.ts` が送信前に落とす。
- Discord の interaction は3秒以内に ACK。処理は `ctx.waitUntil` 側で `@original` を edit する。
