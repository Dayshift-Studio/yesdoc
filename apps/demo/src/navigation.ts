// Shared by the public product, guide and policy pages. Keep the signing and
// account screens separate: visitors to an agreement have a different task.
import { html, staticUrl } from "./html.ts";

export function siteAsset(name: string): string {
  return staticUrl("/static/" + name);
}

export function shareImage(origin: string) {
  const url = origin + "/static/og.png?v=9d06c90e08";
  const alt = "YesDoc. From a sentence to a signed contract. A signed fence quote for $4,950.";
  return html`<meta property="og:image" content="${url}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:type" content="image/png">
<meta property="og:image:alt" content="${alt}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${url}">
<meta name="twitter:image:alt" content="${alt}">`;
}

const product = [
  ["/ai", "Use your AI assistant", "Draft or review an agreement in chat"],
  ["/#try", "Interactive demo", "Try a contract as the client"],
  ["/pdf", "Sign an existing PDF", "Keep the layout of your own forms"],
  ["/trust", "Signing and verification", "See what each side keeps"],
] as const;
const examples = [
  ["/contractors", "Contractors", "Fence quote with a change order"],
  ["/agencies", "Agencies", "Web proposal with optional copywriting"],
  ["/photographers", "Photographers", "Wedding booking with a deposit"],
] as const;
const menus = [
  ["Product", product],
  ["Examples", examples],
] as const;

const logo = html`<a class="wordLogo" href="/" aria-label="YesDoc home">YesDoc</a>`;

export function pilotHref(path: string) {
  return path === "/contractors" ? "/pilot?start=quote" : path === "/pdf" ? "/pilot?start=pdf" : "/pilot";
}

export function siteHeader(path: string, pilot = false, signedIn = false, setup = false) {
  const groups = menus.map(([name, items]) => ({
    name, items: setup && items === product ? [["/connect", "Connect your AI", "Choose your assistant and approve access"] as const, ...items] : items,
  }));
  const link = ([href, label, hint]: readonly [string, string, string?]) =>
    html`<a href="${href}" ${path === href ? html`aria-current="page"` : ""}>${label}${hint ? html`<small>${hint}</small>` : ""}</a>`;
  return html`<header class="masthead">
    ${logo}
    <nav class="siteNav" aria-label="Main">
      ${groups.map(
        ({ name, items }) => html`<details name="navigation" class="desktopMenu">
        <summary>${name}<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="m3 5 4 4 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></summary>
        <div class="navPanel">${items.map(link)}</div>
      </details>`,
      )}
      ${link(["/pricing", "Pricing"])}
      ${path === "/pilot" ? html`<a class="pilotSignIn" href="/business">${signedIn ? "Agreements" : "Sign in"}</a>` : html`
        <a class="accountLink" href="/business">Sign in</a>
        ${pilot ? html`<a class="begin" href="${pilotHref(path)}">Join free pilot</a>` : html`<a class="begin" href="/business/build">Create a contract</a>`}`}
      <details class="phoneMenu">
        <summary aria-label="Menu"><svg width="22" height="22" viewBox="0 0 22 22" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2 5h18M2 11h18M2 17h18"/><path d="m4 4 14 14M4 18 18 4"/></svg></summary>
        <div class="navPanel">
          ${path === "/pilot" ? "" : html`<a href="/business">Sign in</a>`}
          ${groups.map(({ name, items }) => html`<strong>${name}</strong>${items.map(([url, text]) => link([url, text]))}`)}
          <strong>Help</strong><a href="/guides">Guides</a><a href="/support">Support</a>
        </div>
      </details>
    </nav>
  </header>`;
}

const footerGroups = [
  ["Product", [...product.slice(0, 3), ["/pricing", "Pricing"]]],
  ["Examples", examples],
  [
    "Resources",
    [
      ["/guides", "Guides"],
      ["/developers", "Developers"],
      ["/llms.txt", "For AI agents"],
      ["https://github.com/Dayshift-Studio/yesdoc", "Source code"],
    ],
  ],
  [
    "Help & trust",
    [
      ["/support", "Contact support"],
      ["/trust", "How signing works"],
      ["/check", "Verify a PDF"],
      ["/business", "Sign in"],
    ],
  ],
] as const;

export function siteFooter(signedIn = false) {
  return html`<footer class="siteFooter">
    <div class="footerGrid">
      <div class="footerBrand">${logo}<p>From a sentence to a signed contract.</p></div>
      <nav aria-label="Footer">${footerGroups.map(
        ([label, links]) => html`<div><strong>${label}</strong>${links.map(([path, title]) => html`<a href="${path}">${signedIn && path === "/business" ? "Agreements" : title}</a>`)}</div>`,
      )}
      </nav>
    </div>
    <div class="finePrint"><span>Made by <a href="https://dayshift.studio">Dayshift Studio</a></span><a href="/privacy">Privacy</a><a href="/terms">Terms</a></div>
  </footer>`;
}
