{ inputs, pkgs, ... }:
let
  treefmtEval = inputs.treefmt.lib.evalModule pkgs ../treefmt.nix;
in
inputs.git-hooks.lib.${pkgs.stdenv.hostPlatform.system}.run {
  src = inputs.self;
  hooks = {
    actionlint.enable = true;
    nil.enable = true;
    statix.enable = true;
    treefmt = {
      enable = true;
      package = treefmtEval.config.build.wrapper;
    };
    # The built-in biome hook runs `biome check --write`, which also rewrites imports; lint only.
    biome-lint = {
      enable = true;
      name = "biome lint";
      entry = "${pkgs.lib.getExe pkgs.biome} lint --no-errors-on-unmatched";
      types_or = [
        "ts"
        "tsx"
        "javascript"
        "jsx"
        "json"
      ];
    };
  };
}
