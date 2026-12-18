{
  description = "Development environment for discord-manager";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-parts.url = "github:hercules-ci/flake-parts";
    agent-skills.url = "github:Kyure-A/agent-skills-nix";
    vercel-agent-skills = {
      url = "github:vercel-labs/agent-skills";
      flake = false;
    };
  };

  outputs = inputs@{ flake-parts, ... }:
    let
      agentLib = inputs.agent-skills.lib.agent-skills;
    in
    flake-parts.lib.mkFlake { inherit inputs; } {
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];

      perSystem = { pkgs, ... }:
        let
          sources = {
            vercel = {
              path = inputs.vercel-agent-skills;
              subdir = "skills";
            };
            local = {
              path = ./.agents/sources;
            };
          };
          catalog = agentLib.discoverCatalog sources;
          allowlist = agentLib.allowlistFor {
            inherit catalog sources;
            enable = [
              "dashboard-screenshot"
              "web-design-guidelines"
            ];
          };
          selection = agentLib.selectSkills {
            inherit catalog allowlist sources;
            skills = { };
          };
          bundle = agentLib.mkBundle { inherit pkgs selection; };
          agentTargets = {
            agents = agentLib.defaultLocalTargets.agents // { enable = true; };
          };
          installSkills = agentLib.mkShellHook {
            inherit pkgs bundle;
            targets = agentTargets;
            excludePatterns = agentLib.defaultExcludePatterns ++ [
              "/dashboard-screenshot/scripts/node_modules"
            ];
            quiet = true;
          };
        in
        {
          devShells.default = pkgs.mkShell {
            packages = with pkgs; [
              pnpm
              nodejs-slim_24
              gh
            ];
            shellHook = ''
              ${installSkills}
              printf 'nodejs %s\npnpm %s\n' \
                '${pkgs.nodejs-slim_24.version}' \
                '${pkgs.pnpm.version}' > .tool-versions
              git config core.hooksPath .githooks 2>/dev/null || true
            '';
          };
        };
    };
}
