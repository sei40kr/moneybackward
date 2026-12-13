// CloudFront's viewer request function for the web app (deploy/lib/site.ts), which the e2e tests'
// server runs as well (e2e/serve.ts). CloudFront's JavaScript runtime 2.0: a script, no modules.

// The export builds each Connection's and Transactions page once, for the IDs "_" (EXPORTED_IDS in
// src/routes.ts). Every Connection's, Account's and Transaction's address gets that page, and its
// RSC payloads, which are named by the route's params, not their values. An ID never has a dot; a
// file name does. "new" is the page that adds a Connection, which no ID is.
const TRANSACTIONS =
  /^\/connections\/[^/]+\/accounts\/[^/]+\/transactions(\/[^/.]+)?(\/.*)?$/;
const CONNECTION = /^\/connections\/(?!new(?:\/|$))[^/.]+(\/.*)?$/;

// biome-ignore lint/correctness/noUnusedVariables: CloudFront calls it by this name.
function handler(event) {
  const request = event.request;
  let uri = request.uri;
  const match = TRANSACTIONS.exec(uri);
  if (match) {
    uri = `/connections/_/accounts/_/transactions${match[1] ? "/_" : ""}${match[2] || "/"}`;
  } else {
    const connection = CONNECTION.exec(uri);
    if (connection) uri = `/connections/_${connection[1] || "/"}`;
  }
  // Next's export is a folder per route (trailingSlash), and S3 has no index documents for them.
  if (uri.endsWith("/")) uri += "index.html";
  else if (uri.indexOf(".") === -1) uri += "/index.html";
  request.uri = uri;
  return request;
}
