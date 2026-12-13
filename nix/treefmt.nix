{ pkgs, ... }:
{
  projectRootFile = "flake.nix";

  programs.nixfmt.enable = true;

  # Written by `bunx skills`.
  settings.global.excludes = [ "skills-lock.json" ];

  settings.formatter.bun = {
    command = pkgs.lib.getExe pkgs.bun;
    options = [ "fmt" ];
    includes = [
      "*.ts"
      "*.tsx"
      "*.js"
      "*.json"
      "*.md"
      "*.css"
      "*.yaml"
      "*.yml"
    ];
  };
}
