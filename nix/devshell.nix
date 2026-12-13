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
    # Started by vitest.dynamodb-local.ts for the repository tests.
    pkgs.dynamodb-local
  ]
  ++ pre-commit-check.enabledPackages;

  # The browsers come from nixpkgs, so the npm @playwright/test must be the same version as
  # playwright-driver (see web/package.json).
  PLAYWRIGHT_BROWSERS_PATH = pkgs.playwright-driver.browsers;
  PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";

  shellHook = ''
    ${pre-commit-check.shellHook}
  '';
}
