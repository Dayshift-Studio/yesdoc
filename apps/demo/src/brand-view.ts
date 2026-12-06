// The business's brand page: pull a look from a website or a document they
// like, tune it, and see one of their agreements wearing it.

import { coverOf, spinesOf, swatchesOf, TYPEFACES, typefaceOf, type Brand, type Typeface } from "@yesdoc/core";

import { html, type Html } from "./html.ts";

const FACE_LABEL: Record<Typeface, string> = { sans: "Clean sans", serif: "Classic serif", grotesk: "Grotesk", rounded: "Rounded", mono: "Mono" };

export function brandPage(o: {
  brand?: Brand;
  sha?: string;
  /** True when the brand shown is what the business sends in now. */
  inUse: boolean;
  /** Something is in use, but a different look is shown here to try. */
  hasOther: boolean;
  agreement: Html;
  site?: string;
  error?: string;
  ok?: string;
}): Html {
  const b = o.brand;
  const logos = b?.choices?.logos ?? (b?.logo ? [b.logo] : []);
  const colors = b ? swatchesOf(b) : [];
  const stage = b ? coverOf(b).stage : undefined;
  const spines = b ? spinesOf(b) : [];
  const faces = b ? [...new Set([...(b.font ? [b.font.family] : []), ...(b.choices?.faces ?? [])])].slice(0, 4) : [];
  return html`<header class="page-head slim">
      <div>
        <h1>Your brand</h1>
        <p class="sub">Your logo, colours and type dress every agreement you send: the page your client opens, the card in their chat, the email and the PDF.</p>
      </div>
      ${
        b && !o.inUse
          ? html`<form method="post" action="/business/brand" class="actions"><input type="hidden" name="do" value="use"><input type="hidden" name="brand" value="${o.sha}"><button>Use this brand</button></form>`
          : b
            ? html`<span class="pill signed">In use</span>`
            : ""
      }
    </header>
    ${o.error ? html`<p class="notice error" role="alert">${o.error}</p>` : ""}${o.ok ? html`<p class="notice ok" role="status">${o.ok}</p>` : ""}
    <div class="brand-layout">
      <div class="brand-controls">
        <section class="card brand-pull">
          <h2>Pull it from your website</h2>
          <form method="post" action="/business/brand" class="brand-site">
            <input type="hidden" name="do" value="pull">
            <label class="visually-hidden" for="brand-site">Your website</label>
            <input id="brand-site" name="site" type="text" inputmode="url" autocomplete="url" placeholder="yourbusiness.com" value="${o.site ?? b?.source?.ref?.replace(/^https?:\/\//, "") ?? ""}" required>
            <button>Pull</button>
          </form>
          <p class="brand-or">Or from a document you like, such as a quote or letter you already send.</p>
          <form class="brand-file" data-brand-file action="/business/brand/file">
            <label class="button quiet small"><input type="file" accept="application/pdf,.pdf" data-kind="document" hidden>Choose a PDF</label>
            <span class="hint" data-brand-file-status></span>
          </form>
        </section>
        ${
          b && o.sha
            ? html`<form method="post" action="/business/brand" class="card brand-tune" data-brand-tune>
                <input type="hidden" name="do" value="edit">
                <input type="hidden" name="from" value="${o.sha}">
                <h2>Tune it</h2>
                <label class="brand-field"><span>Name</span><input name="name" value="${b.name}" maxlength="80"></label>
                <fieldset class="brand-field">
                  <legend>Logo</legend>
                  <div class="logo-tiles">
                    ${logos.map(
                      (one, i) => html`<label class="logo-tile t-${i}${one.blob === b.logo?.blob ? " on" : ""}"><input type="radio" name="logo" value="${one.blob}"${one.blob === b.logo?.blob ? html` checked` : ""}><img src="/brand/${o.sha}/choice/${i}" alt="Logo option ${i + 1}"></label>`,
                    )}
                    <label class="logo-tile none${b.logo ? "" : " on"}"><input type="radio" name="logo" value="none"${b.logo ? "" : html` checked`}>${b.wordmark ? html`<img src="/brand/${o.sha}/wordmark" alt="Your wordmark, as your site sets it">` : html`<span>Name only</span>`}</label>
                  </div>
                  <span class="logo-upload"><label class="link-button"><input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" data-kind="logo" hidden>Upload a logo</label> <span class="hint" data-brand-file-status></span></span>
                </fieldset>
                <fieldset class="brand-field">
                  <legend>Down the side</legend>
                  <div class="swatches">
                    ${spines.map(
                      (one, i) => html`<label class="swatch${one === stage ? " on" : ""}" title="${one}"><input type="radio" name="spine" value="${one}"${one === stage ? html` checked` : ""}><span class="brand-swatch d-${i}"></span><span class="visually-hidden">${one}</span></label>`,
                    )}
                    <label class="swatch own" title="Pick any colour"><input type="color" name="ownSpine" value="${stage ?? "#16181d"}" data-own-color="spine"><input type="hidden" name="ownSpineWas" value="${stage ?? "#16181d"}"><span class="visually-hidden">Pick any colour</span></label>
                  </div>
                </fieldset>
                <fieldset class="brand-field">
                  <legend>Buttons and picks</legend>
                  <div class="swatches">
                    ${colors.map(
                      (one, i) => html`<label class="swatch${one === b.accent ? " on" : ""}" title="${one}"><input type="radio" name="accent" value="${one}"${one === b.accent ? html` checked` : ""}><span class="brand-swatch s-${i}"></span><span class="visually-hidden">${one}</span></label>`,
                    )}
                    <label class="swatch own" title="Pick any colour"><input type="color" name="own" value="${b.accent}" data-own-color="accent"><span class="visually-hidden">Pick any colour</span></label>
                  </div>
                </fieldset>
                <fieldset class="brand-field">
                  <legend>Titles</legend>
                  <div class="face-tiles">
                    ${faces.map(
                      (family) => html`<label class="face-tile${family === b.font?.family ? " on" : ""}"><input type="radio" name="face" value="${family}"${family === b.font?.family ? html` checked` : ""}><span class="face-aa face-${typefaceOf(family) ?? "sans"}${family === b.font?.family ? " own" : ""}">Aa</span><span>${family}</span></label>`,
                    )}
                    ${TYPEFACES.filter((face) => !faces.length || face === "serif" || face === "sans").map(
                      (face) => html`<label class="face-tile${!b.font && face === b.type ? " on" : ""}"><input type="radio" name="face" value="kind:${face}"${!b.font && face === b.type ? html` checked` : ""}><span class="face-aa face-${face}">Aa</span><span>${FACE_LABEL[face]}</span></label>`,
                    )}
                  </div>
                </fieldset>
                <noscript><button>Show it</button></noscript>
              </form>
              ${
                o.inUse
                  ? html`<form method="post" action="/business/brand" class="brand-clear"><input type="hidden" name="do" value="clear"><button class="link">Send in YesDoc's plain look instead</button></form>`
                  : o.hasOther
                    ? html`<p class="hint brand-clear"><a href="/business/brand">Back to the brand in use</a></p>`
                    : ""
              }`
            : ""
        }
      </div>
      <div class="brand-preview">
        <p class="brand-preview-label">${b ? (o.inUse ? "How your agreements look" : "How your agreements will look") : "How your agreements look now"}</p>
        <div class="${b ? "branded" : ""}">${o.agreement}</div>
      </div>
    </div>`;
}
