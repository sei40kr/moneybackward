{ inputs, pkgs, ... }:
let
  pre-commit-check = import ./checks/pre-commit-check.nix { inherit inputs pkgs; };
in
pkgs.mkShell {
  packages = [
    pkgs.bun
    pkgs.nodejs_24
    pkgs.biome
    pkgs.awscli2
  ]
  ++ pre-commit-check.enabledPackages;

  shellHook = ''
    ${pre-commit-check.shellHook}
  '';
}
