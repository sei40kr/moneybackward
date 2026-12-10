{ pkgs, ... }:
{
  projectRootFile = "flake.nix";

  programs.nixfmt.enable = true;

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
