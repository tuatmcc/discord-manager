# 開発環境の確認結果

2026-12-08 に `nix develop` の中で一通り実行した記録。同じ手順を再現すれば同じ結果になる（バージョンは `flake.lock` と `pnpm-lock.yaml` で固定）。

## 環境

| tool   | version    | 取得元                                                                          |
| ------ | ---------- | ------------------------------------------------------------------------------- |
| node   | v24.21.0   | nixpkgs `nodejs-slim_24`                                                        |
| pnpm   | 11.27.0    | nixpkgs `pnpm`                                                                  |
| gh     | 2.101.0    | nixpkgs `gh`（ログインシェルでは `~/.local/bin` の gh 2.83.0 が先に解決される） |
| cf     | 1.0.0-rc.9 | devDependency（`node_modules/.bin/cf`）                                         |
| oxlint | 1.97.0     | devDependency（nixpkgs 版 1.65.0 より優先）                                     |
| oxfmt  | 0.70.0     | devDependency（nixpkgs 版 0.45.0 より優先）                                     |

## 実行したコマンド

```sh
nix develop --command bash -lc 'bash /tmp/verify.sh'
```

`verify.sh` の中身は次と同じ。

```sh
pnpm install --frozen-lockfile
pnpm fmt:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm dev                                   # dashboard を build して cf dev（:8787）
# cf dev が assets も配るので、画面と /api を同じオリジンで確認する
```

## 結果

| step                             | 結果 | 補足                                                                           |
| -------------------------------- | ---- | ------------------------------------------------------------------------------ |
| `pnpm install --frozen-lockfile` | PASS | postinstall の `cf workers types` が走り `.cloudflare/types/index.d.ts` を生成 |
| `pnpm fmt:check`                 | PASS | 40 files                                                                       |
| `pnpm lint`                      | PASS | 28 files / 115 rules / 0 warnings（`options.maxWarnings: 0`）                  |
| `pnpm typecheck`                 | PASS | `tsconfig.json`（src + cloudflare.config.ts）と `tsconfig.scripts.json` の2本  |
| `pnpm test`                      | PASS | 6 files / 22 tests                                                             |
| `pnpm build`                     | PASS | `.cloudflare/output/v1/` に Build Output                                       |
| `cf dev` 起動                    | PASS | `/health` → `{"ok":true}`                                                      |
| `cf dev` 署名付き PING           | PASS | `{"type":1}` / HTTP 200                                                        |
| `cf dev` 未署名 POST             | PASS | HTTP 401                                                                       |
| `cf dev` 停止                    | PASS | port 8831 が閉じたことを確認                                                   |

## Actions の lockfile 検証

```sh
gh extension install github/gh-actions-lock
gh actions-lock --verify
# → Scanning 2 workflows / All 2 workflows valid
```

## 補足

- アシスタントの `AI` binding は Workers AI のローカル実行が無いため、`cf dev` でも `cf login` 済みのアカウントが要る。
- `cf dev` は `.dev.vars` を読む。確認時は使い捨ての Ed25519 鍵を生成して `DISCORD_PUBLIC_KEY` に入れ、同じ鍵で署名した PING を投げている。
- `gh` は nixpkgs のものが devShell に入るが、ログインシェル（`bash -l`）ではホームの `~/.local/bin` が PATH の先に来るためそちらが使われる。どちらでも `gh auth` の設定は共有される。
- この環境では `~/.local/share/gh/extensions` が home-manager の symlink（nix store、読み取り専用）なので
  `gh extension install` が `permission denied` で失敗する。`XDG_DATA_HOME` を一時ディレクトリに向けると入る。
  CI のランナーでは通常どおり入る。

  ```sh
  XDG_DATA_HOME=/tmp/xdgdata gh extension install github/gh-actions-lock
  XDG_DATA_HOME=/tmp/xdgdata gh actions-lock --verify
  ```

- `oxlint` / `oxfmt` は `node_modules/.bin` を PATH の先頭に置いているので、`nix develop` の中でも package.json で固定したバージョンが使われる（shellHook が毎回バージョンを表示する）。
