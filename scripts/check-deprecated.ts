// Fails when any package uses an API its declaration marks @deprecated. Neither `bun check` nor
// Biome reports these: TypeScript only offers them as suggestion diagnostics.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { API } from "typescript/unstable/sync";

const root = path.resolve(import.meta.dirname, "..");
// tsconfig is JSONC; TypeScript reads it and prints the result as JSON.
const { references } = JSON.parse(
  execFileSync(
    path.join(root, "node_modules/.bin/tsc"),
    ["--showConfig", "-p", "tsconfig.json"],
    { cwd: root, encoding: "utf8" },
  ),
) as { references: { path: string }[] };
// A reference names either a project's directory or its config file.
const configs = references.map(({ path: p }) =>
  path.join(root, p, ...(p.endsWith(".json") ? [] : ["tsconfig.json"])),
);

const api = new API({ cwd: root });
const snapshot = api.updateSnapshot({ openProjects: configs });

let found = 0;
for (const config of configs) {
  const project = snapshot.getProject(config);
  if (!project) throw new Error(`${config} did not open`);
  const { program } = project;
  for (const d of program.getSuggestionDiagnostics()) {
    const file = d.fileName;
    if (!d.reportsDeprecated || !file || file.includes("/node_modules/"))
      continue;
    // pos counts UTF-16 code units, as JavaScript strings do.
    const before = readFileSync(file, "utf8").slice(0, d.pos).split("\n");
    const line = before.length;
    const col = (before.at(-1)?.length ?? 0) + 1;
    console.log(`${path.relative(root, file)}:${line}:${col} ${d.text}`);
    found++;
  }
}
api.close();
process.exit(found === 0 ? 0 : 1);
