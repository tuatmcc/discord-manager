# AGENTS.md

- コミットの前には `pnpm fmt` と `pnpm lint`（と `pnpm typecheck` と `pnpm test`）をしてネ☆
- CLI は `wrangler` ではなく `cf`。設定は `apps/worker/cloudflare.config.ts`（`wrangler.jsonc` は無い）。
  `wrangler` は cf のバンドラとして devDependency に残っているだけで、直接叩かない。
- workspace は `apps/worker`（bot 本体）と `apps/dashboard`（管理画面）。worker のコードを
  dashboard に持ち込まない。dashboard は `hc<ApiType>` の型付きクライアント経由でしか API を叩かない。
- `/api` の型は `apps/worker/src/api/router.ts` が集約する。入部フォームの `/api/apply` は
  `apps/worker/src/api/apply.ts` にあり、型は router から再 export する。型を足したら dashboard も追随する。
- dashboard は worker の静的アセットとして配る（Pages は使わない）。`apps/dashboard/dist` を
  `apps/worker/wrangler.config.ts` の `assetsDirectory` が指しているので、**worker の build/deploy の前に
  dashboard を build する**。ルートの `pnpm build` / `pnpm deploy` はその順序で動く。
- `app.get('*')` の `ASSETS.fetch` フォールバックは最後に置く。ここより後ろにルートを足さない。
- `Env` は `cloudflare.config.ts` から生成される（`pnpm types` → `.cloudflare/types/index.d.ts`）。
  手書きの binding 型を足さない。型が無いと言われたら `pnpm types` を先に走らせる。
- Discord API の型は `discord-api-types` から取る。自前で interface を書かない。
- workflow の `uses:` はタグで書き、SHA を手で書かない。`uses:` を変えたら `gh actions-lock` を実行して
  `.github/workflows/actions.lock` も一緒にコミットする（CI が `--verify` で落とす）。
- 操作は `src/actions/` に集約する。スラッシュコマンド・ボタン・MCP・LLM ツールから同じ action を呼ぶこと。
- `src/agent/` には決定論的な処理だけを置く。LLM 呼び出しや自然言語の解釈を混ぜない。
- 台帳の真実の源は Durable Object の SQLite。D1 を足すなら読み取り専用ミラーにする。
- 個人情報（本名・学籍番号）は既定でマスクする。ログ・監査ログ・LLM のコンテキストに出さない。
- Components v2 は content / embeds が使えない。40コンポーネント / 4000字 / ボタン5個の制約は
  `src/discord/components.ts` が送信前に落とす。
- Discord の interaction は3秒以内に ACK。処理は `ctx.waitUntil` 側で `@original` を edit する。
- 署名検証は **生のボディ**（`c.req.text()`）で行う。`c.req.json()` に置き換えると再エンコードで
  署名が合わなくなる。`apps/worker/src/routes/interactions.ts` の順序を崩さないこと。
