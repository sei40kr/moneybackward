import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The export the e2e tests build, served the way CloudFront serves out/: through viewer-request.js. */
const root = fileURLToPath(new URL("../out-e2e/", import.meta.url));

const viewerRequest = new Function(
  `${await readFile(new URL("../viewer-request.js", import.meta.url), "utf8")}\nreturn handler;`,
)() as (event: { request: { uri: string } }) => { uri: string };

// As S3 types them from the extension; Next reads an RSC payload only as text/plain.
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://localhost");
  const { uri } = viewerRequest({ request: { uri: pathname } });
  let path: string;
  try {
    path = resolve(root, `.${decodeURIComponent(uri)}`);
  } catch {
    res.writeHead(400).end();
    return;
  }
  // An encoded ../ resolves out of the export.
  const body = path.startsWith(root)
    ? await readFile(path).catch(() => null)
    : null;
  if (body) {
    res.writeHead(200, {
      "content-type": TYPES[extname(uri)] ?? "application/octet-stream",
    });
    res.end(body);
    return;
  }
  res.writeHead(404, { "content-type": TYPES[".html"] });
  res.end(await readFile(join(root, "404.html")));
}).listen(Number(process.env.PORT), "127.0.0.1");
