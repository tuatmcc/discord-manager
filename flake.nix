{
  description = "Development environment for discord-manager";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";
    flake-parts.url = "github:hercules-ci/flake-parts";
  };

  outputs = inputs@{ flake-parts, ... }:
    flake-parts.lib.mkFlake { inherit inputs; } {
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];

      perSystem = { pkgs, ... }: {
        devShells.default = pkgs.mkShell {
          packages = with pkgs; [
            pnpm
            nodejs-slim_24
            gh
            # pnpm install 前でも lint / fmt を叩けるように入れておく。
            # 実際に使うのは package.json で固定した node_modules/.bin 側（下の shellHook）。
            oxlint
            oxfmt
          ];
          shellHook = ''
            # pnpm で入れたバージョンを優先する（nixpkgs 版とは minor がずれることがある）
            if [ -x node_modules/.bin/oxlint ]; then
              export PATH="$PWD/node_modules/.bin:$PATH"
              printf 'oxlint %s / oxfmt %s (project)\n' \
                "$(node_modules/.bin/oxlint --version | head -n1)" \
                "$(node_modules/.bin/oxfmt --version | head -n1)"
            else
              printf 'oxlint %s / oxfmt %s (nix: pnpm install で固定版が入る)\n' \
                '${pkgs.oxlint.version}' \
                '${pkgs.oxfmt.version}'
            fi
            printf 'nodejs %s\npnpm %s\n' \
              '${pkgs.nodejs-slim_24.version}' \
              '${pkgs.pnpm.version}' > .tool-versions
          '';
        };
      };
    };
}
