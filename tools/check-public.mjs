// A public smoke test. No account, messages, submitted forms or writes.
// A nonzero exit means the public path needs attention.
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
const checks = [
  ["/health", (text) => text.trim() === "ok"],
  ["/", (text) => text.includes("Preview contract") && text.includes('id="widget-data"') && text.includes("Demo mode.") === demo],
  ["/pricing", (text) => text.includes("Clients sign for free") && text.includes("Planned monthly prices") &&
    (demo || (text.includes('href="/pilot?plan=solo"') && text.includes('href="/pilot?plan=business"')))],
  ["/contractors", (text) => text.includes("Get the extras approved")],
  ["/static/home.js", (text) => text.includes("ui/initialize")],
  ["/static/upload.js", (text) => text.includes("Review before sending") && text.includes("Apply saved layout")],
  ["/tour/example", (text, headers) => text.includes("Initial change") && headers.get("content-security-policy")?.includes("sandbox allow-scripts")],
  ["/business/signin", (text) => text.includes("<form")],
  ["/check", (text) => text.includes("Check a sealed PDF")],
];
if (!demo) for (const plan of ["solo", "business"]) {
  checks.push([`/pilot?plan=${plan}`, (text, headers) => text.includes(`action="/pilot?plan=${plan}"`) &&
    text.includes('name="email"') && headers.get("cache-control")?.includes("no-store")]);
}
for (const [path, check] of checks) {
  const then = performance.now();
  let ok = false;
  try {
    const response = await fetch(new URL(path, origin), { redirect: "error", signal: AbortSignal.timeout(8000) });
    ok = Boolean(response.ok && check(await response.text(), response.headers));
  } catch {
    /* No response, body or address is copied into alert logs. */
  }
  console.log(JSON.stringify({ path, ok, ms: Math.round(performance.now() - then) }));
  if (!ok) process.exitCode = 1;
}
