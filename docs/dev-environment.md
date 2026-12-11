# 開発環境の注意点

`AI` binding は Workers AI のローカル実行が無いため、`cf dev` でも `cf login` 済みのアカウントが要る。
`cf dev` は `.dev.vars` を読む。署名付き PING を投げるときは、使い捨ての Ed25519 鍵を生成して
`DISCORD_PUBLIC_KEY` に入れ、同じ鍵で署名する。

`gh extension install github/gh-actions-lock` は、この環境では
`~/.local/share/gh/extensions` が home-manager の symlink（nix store、読み取り専用）なので
`permission denied` で失敗する。`XDG_DATA_HOME` を一時ディレクトリに向けると入る。

```sh
XDG_DATA_HOME=/tmp/xdgdata gh extension install github/gh-actions-lock
XDG_DATA_HOME=/tmp/xdgdata gh actions-lock --verify
```
