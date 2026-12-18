// A public smoke test. No account, messages, submitted forms or writes.
// A nonzero exit means the public path needs attention.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const [base, mode] = process.argv.slice(2);
const origin = new URL(base);
if (
  origin.pathname !== "/" ||
  origin.search ||
  origin.hash ||
  origin.username ||
  origin.password ||
  !(origin.protocol === "https:" || (origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname)))
) {
  throw Error("Use the public HTTPS origin or a local preview.");
}
const demo = mode === "--demo";
const asset = (name) => readFileSync(new URL(`../apps/demo/public/${name}`, import.meta.url));
const image = asset("og.png");
const imagePath = "/static/og.png?v=" + createHash("sha256").update(image).digest("hex").slice(0, 10);
const sample = asset("sample.pdf");
const fingerprint = createHash("sha256").update(sample).digest("hex");
const checks = [
  ["/health", (text) => text.trim() === "ok"],
  ["/", (text) => text.includes("Preview contract") && text.includes('id="widget-data"') && text.includes("Demo mode.") === demo &&
    text.includes("Draft with your AI") && text.includes("their own AI before signing") && !text.includes("No emails are sent") &&
    text.includes("Request a 48-inch gate") && text.includes(imagePath)],
  ["/ai", (text) => text.includes('id="client-example"') && text.includes("private notes beside the terms") &&
    text.includes('data-src="/tour/card"') && !text.includes("No messages or payments")],
  ["/pricing", (text) => text.includes("Clients sign for free") && text.includes("Planned monthly prices") &&
    (demo || (text.includes("Free during the pilot") && text.includes('href="/pilot?plan=solo"') && text.includes('href="/pilot?plan=business"')))],
  ["/llms.txt", (text, headers) => headers.get("content-type")?.startsWith("text/plain") &&
    text.includes("payment schedules") && text.includes("does not process payments") && text.includes("/trust") &&
    (demo ? text.includes("on screen") : text.includes("free pilot"))],
  ["/contractors", (text) => text.includes("Get the extras approved") && text.includes("Quote Erin ") && text.includes("Erin McLeod")],
  ["/static/home.js", (text) => text.includes("ui/initialize")],
  ["/static/upload.js", (text) => text.includes("Review before sending") && text.includes("Apply saved layout")],
  ["/tour/example", (text, headers) => text.includes("Initial change") && headers.get("content-security-policy")?.includes("sandbox allow-scripts")],
  ["/business/signin", (text) => text.includes("<form")],
  ["/check", (text) => text.includes("Check a sealed PDF") && text.includes(`data-sample-sha256="${fingerprint}"`)],
  ["/trust", (text) => text.includes('href="/check?sample=1"') && text.includes(`href="/static/sample.pdf?v=${fingerprint.slice(0, 10)}"`)],
  ["/support", (text) => text.includes("Keep your agreement link") && text.includes("Retry failed emails") &&
    text.includes("Withdraw request") && text.includes("Forget this device") && (demo || text.includes("mailto:"))],
  ["/privacy", (text) => text.includes("Privacy policy") && text.includes("Your choices")],
  ["/terms", (text) => text.includes("Terms of use") && text.includes('href="/privacy"')],
  ["/guides/renovation-quote", (text) => text.includes("Request a change") && (demo || text.includes("30 days"))],
  [imagePath, (body, headers) => headers.get("content-type")?.startsWith("image/png") && image.equals(body), true],
  ["/static/sample.pdf", (body, headers) => headers.get("content-type")?.startsWith("application/pdf") && sample.equals(body), true],
];
// Exercise the hosted database with a synthetic, never-issued fingerprint.
// The compiled loopback smoke test intentionally has no database connection.
if (!demo) checks.push([`/check/lookup?sha256=${"0".repeat(64)}`, (text, headers) =>
  headers.get("content-type")?.startsWith("application/json") && JSON.parse(text).found === false]);
if (!demo) for (const plan of ["solo", "business"]) {
  checks.push([`/pilot?plan=${plan}`, (text, headers) => text.includes(`action="/pilot?plan=${plan}"`) &&
    text.includes('name="email"') && headers.get("cache-control")?.includes("no-store")]);
}
// The hosted ChatGPT connection uses a separate origin. Check both discovery
// documents without registering a client or accessing a user's account.
if (!demo && origin.origin === "https://yesdoc.app") {
  const issuer = "https://yesdoc.dev";
  checks.push(
    [issuer + "/.well-known/oauth-protected-resource/mcp", (text) => {
      const resource = JSON.parse(text);
      return resource.resource === issuer + "/mcp" && resource.authorization_servers.includes(issuer) &&
        resource.scopes_supported.includes("documents");
    }],
    [issuer + "/.well-known/oauth-authorization-server", (text) => {
      const auth = JSON.parse(text);
      return auth.issuer === issuer && auth.authorization_endpoint === issuer + "/oauth/authorize" &&
        auth.registration_endpoint === issuer + "/oauth/register" && auth.token_endpoint === issuer + "/oauth/token" &&
        auth.scopes_supported.includes("documents") && auth.code_challenge_methods_supported.includes("S256");
    }],
  );
}
for (const [path, check, binary] of checks) {
  const then = performance.now();
  let ok = false;
  try {
    const response = await fetch(new URL(path, origin), { redirect: "error", signal: AbortSignal.timeout(8000) });
    const body = binary ? Buffer.from(await response.arrayBuffer()) : await response.text();
    ok = Boolean(response.ok && check(body, response.headers));
  } catch {
    /* No response, body or address is copied into alert logs. */
  }
  console.log(JSON.stringify({ path, ok, ms: Math.round(performance.now() - then) }));
  if (!ok) process.exitCode = 1;
}
