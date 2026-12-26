// Sender-only PDF workspace, embedded in the preview resource. The artwork is
// static. All names, PDF text and tool results enter the DOM as text nodes.
export const FORM_CARD_STYLE = `
body:has(> #root.pdf.fc) { background:transparent; }
#root.pdf.fc { padding:0; --rule:var(--color-border-secondary,light-dark(#deded9,#454544)); --panel:light-dark(#f3f3ef,#373736); background:light-dark(white,#282827); color:light-dark(#1e211e,#f7f7f5); border-radius:18px; overflow:hidden; }
.fc .upload > div { display:flex; align-items:center; gap:12px; }
.fc .upload .file { padding:7px 6px; background:var(--panel); border:1px solid var(--rule); border-radius:6px; font:bold 11px/1.6 system-ui; }
.fc .upload button { flex:none; }
.fc .upload .soft { display:block; }
.fc .banner { position:relative; isolation:isolate; color:#14382f; background:linear-gradient(100deg,#eff4eb 6%,#dfece2 65%); padding:20px 24px; }
.fc .brand { display:flex; gap:8px; align-items:center; font:700 20px/1.15 Georgia,serif; letter-spacing:-.04em; }
.fc .brand b { background:#183d34; color:white; font:400 21px/28px Georgia,serif; width:28px; flex:none; text-align:center; }
.fc .banner h1 { margin:18px 0 0; font-size:clamp(21px,4.5vw,31px); letter-spacing:-.045em; }
.fc .banner p { color:#405e54; margin:3px 0 0; }
.fc .banner > :is(h1,p,div) { max-width:calc(100% - 38px); }
.fc .listing > :is(h1,p,div) { max-width:60%; }
.fc .land { position:absolute; right:0; bottom:0; width:51%; z-index:-1; }
.fc .inside { padding:19px 24px; }
.fc .split { display:flex; gap:10px; align-items:center; justify-content:space-between; }
.fc .actions { border-top:1px solid var(--rule); padding-top:15px; margin-top:17px; flex-wrap:wrap; }
.fc .control { display:inline-flex; align-items:center; justify-content:center; gap:7px; font-size:14px; min-height:40px; background:none; color:inherit; padding:5px 8px; border-radius:12px; }
.fc .control:hover { background:#8882; }
.fc .control.primary { color:#181910; background:#ffe05b; border-radius:48px; padding:9px 17px; min-height:43px; margin-left:auto; }
.fc .control.primary:hover { background:#ffe981; }
.fc .control:disabled { opacity:.5; cursor:default; }
.fc .control.fold { position:absolute; right:8px; top:8px; background:#eff5ebdb; border-radius:50%; width:32px; min-height:32px; }
.fc .control > svg { width:17px; height:17px; flex:none; }
.fc .layout { display:grid; grid-template-columns:31% minmax(0,1fr); gap:23px; align-items:center; }
.fc .thumb { border-radius:12px; display:grid; grid-template-columns:100%; justify-items:center; width:100%; background:var(--panel); border:1px solid var(--rule); position:relative; padding:14px 0; }
.fc .control.enlarge { position:absolute; inset:0; width:100%; height:100%; min-height:0; border-radius:inherit; }
.fc .control.enlarge:focus-visible { outline-offset:-3px; }
.fc .thumb .enlarge > svg { position:absolute; right:6px; bottom:6px; color:white; background:#1a1a1adb; border-radius:50%; padding:6px; width:28px; height:28px; }
.fc .paper { margin:0 auto; position:relative; background:white; width:100%; overflow:hidden; container-type:inline-size; }
.fc .thumb .paper { width:70%; box-shadow:0 4px 10px #0002; }
.fc .original .paper { width:62%; transform:rotate(-4deg); box-shadow:3px 4px 0 #fafaf5,5px 6px 0 #b9c1b6,0 6px 12px #0003; }
.fc .paper .place { align-items:center; justify-content:center; min-height:0; color:var(--ink); background:color-mix(in srgb,var(--ink) 10%,white); border:1px dashed color-mix(in srgb,var(--ink) 60%,white); border-radius:3px; padding:0; font:600 2cqw/1.1 system-ui,sans-serif; }
.fc .paper .entries { pointer-events:none; }
.fc .sheet:is(.pending,.unavailable),.fc .editor .sheet:not(:has(canvas)) { background:var(--panel); color:inherit; box-shadow:none; }
.fc .sheet:not(:has(canvas)) :is(.entries,.place) { display:none; }
.fc .editor .page:not(.shut) .sheet:not(:has(canvas)) .blank { aspect-ratio:auto; }
.fc .editor .blank::after { content:"Loading page…"; }
.fc .paper:is(.pending,.unavailable),.fc .editor .page:not(.shut) .sheet:not(:has(canvas)) { display:grid; place-items:center; min-height:54px; padding:8px; font-size:13px; }
.fc .viewer .paper:is(.pending,.unavailable) { width:100% !important; aspect-ratio:auto !important; }

.fc .crop { position:relative; overflow:hidden; width:100%; min-height:0; display:block; margin:12px 0; border-radius:9px; padding:0; }
.fc .crop .paper { position:absolute; left:0; }
.fc .data > * + * { border-top:1px solid var(--rule); margin-top:10px; padding-top:10px; }
.fc .value { display:block; font-size:16px; font-weight:600; line-height:1.35; letter-spacing:-.018em; }
.fc .control.valueRow { width:100%; text-align:left; justify-content:space-between; border-radius:0; padding-inline:0; }
.fc .valueRow .soft { font-weight:400; display:block; }
.fc small,.fc .hint,.fc .soft { font-size:13px; }
.fc .inside p:last-child { margin-bottom:0; }
.fc .personLine { display:flex; gap:11px; align-items:center; margin-bottom:10px; }
.fc .personLine > b { flex:none; text-align:center; border-radius:50%; background:#dbe6fc; color:#284686; width:39px; line-height:39px; }
.fc .personLine > b.delivered { background:#d3f2dc; color:#1b6a44; font-size:20px; }
.fc .steps { display:flex; gap:5px; margin:18px 0 12px; }
.fc .steps span { flex:1; border-top:4px solid var(--rule); padding-top:7px; font-size:13px; }
.fc .steps .done { border-color:light-dark(#23634a,#98dfb0); }
.fc .summary { margin:14px 0; }
.fc .summary .copy { display:grid; grid-template-columns:66px auto; gap:4px; font-size:14px; margin-bottom:10px; }
.fc .summary .copy b { font-weight:450; }
.fc .summary p { margin:6px 0; }
.fc .inside h2 { margin:4px 0; font-size:20px; letter-spacing:-.03em; }
.fc .success { color:light-dark(#23634a,#98dfb0); }
.fc .viewer { padding:10px; background:var(--panel); }
.fc .viewport { margin:9px 0; overflow:auto; max-height:min(520px,130vw); }
.fc .editor { padding:0 16px 16px; }
.fc .alert { font-size:14px; padding:12px 16px; margin:0; background:light-dark(#fff4dd,#463b23); }
.fc label { display:block; margin:12px 0; }
.fc input { font:inherit; font-size:16px; display:block; width:100%; padding:10px; border-radius:9px; border:1px solid var(--rule); background:var(--panel); color:inherit; }
.fc details { margin:12px 0; }
.fc summary { cursor:pointer; }
@media (max-width:520px) {
  .fc .banner,.fc .inside { padding:16px; }
  .fc .brand { font-size:17px; }
  .fc .brand b { width:24px; font-size:18px; line-height:24px; }
  .fc .banner h1 { margin-top:15px; }
  .fc .listing > :is(h1,p,div) { max-width:68%; }
  .fc .land { width:39%; right:-4%; }
  .fc .layout { gap:14px; }
  .fc .thumb .paper { width:83%; }
  .fc .original .paper { width:73%; }
  .fc .thumb { padding:10px 0; }
  .fc .value { font-size:14px; }
  .fc .soft,.fc .hint { font-size:12px; }
  .fc .control { font-size:13px; padding:5px; }
  .fc .control.primary { padding:8px 13px; }
  .fc .inside h2 { font-size:17px; }
  .fc .split { gap:5px; }
  .fc .data > * + * { margin-top:8px; padding-top:8px; }
}
.fc .banner .brand img { max-width:100%; height:32px; object-fit:contain; object-position:left; }
.fc .banner .brand img.mark { width:32px; flex:none; }
.fc .banner .brand img.wide { max-width:min(100%,210px); height:36px; }
.fc .banner .brand img[hidden] { display:none; }
.fc .viewer select { font:inherit; color:inherit; background:var(--panel); border:1px solid var(--rule); padding:6px; border-radius:6px; }
.fc .viewer .split { flex-wrap:wrap; }
.fc .viewer .control { min-width:34px; }
.fc .viewer .pager { flex-wrap:nowrap; gap:4px; }
.fc .land { mask-image:linear-gradient(90deg,transparent,#000 29%); }
.fc .summary details,.fc .inside details { min-width:0; }
.fc details p { white-space:pre-line; }
#root.pdf.fc.branded {
  background:light-dark(var(--stock),var(--print)); color:light-dark(var(--print),var(--stock));
  --rule:color-mix(in srgb,currentColor 20%,transparent);
  --panel:light-dark(color-mix(in srgb,var(--stock),var(--print) 6%),color-mix(in srgb,var(--print),var(--stock) 10%));
  --color-text-secondary:color-mix(in srgb,currentColor 76%,transparent);
  box-shadow:inset 0 0 0 1px var(--rule);
}
.fc.branded .banner { color:var(--head-ink); background:var(--head-paper); border-bottom:1px solid var(--rule); }
.fc.branded .banner h1 { font-family:var(--heading); font-weight:500; line-height:1.12; font-size:clamp(23px,5vw,36px); }
.fc.branded .banner p { color:inherit; opacity:.86; margin-top:6px; }
.fc.branded .brand b { background:var(--accent); color:var(--on-accent); }
.fc.branded .brand { font-family:var(--heading); }
.fc.branded .control.fold { background:var(--stock); color:var(--print); }
.fc.branded .thumb { border-radius:6px; }
.fc.branded .control.primary {
  border-radius:5px; letter-spacing:.075em; text-transform:uppercase; font-size:clamp(10px,2.8vw,12px);
  color:light-dark(var(--on-accent),var(--print)); background:light-dark(var(--accent),var(--stock));
}
.fc.branded .control.primary:hover { filter:brightness(.92); }
.fc.branded .steps .done { border-color:light-dark(var(--accent),var(--stock)); }
.fc.branded .personLine > b { background:var(--panel); color:inherit; }
@media(max-width:370px) {
  .fc .viewer .control { padding-inline:3px; }
  .fc .viewer .control.primary { padding-inline:8px; }
  .fc .viewer select { padding-inline:2px; }
  .fc .viewer .control.primary svg { display:none; }
}
`;

export const HOUSE = `
<svg xmlns="http://www.w3.org/2000/svg" class="land" viewBox="0 0 400 181" aria-hidden="true">
<defs><linearGradient id="haze"><stop stop-color="var(--head-paper,#dfece2)"/><stop offset=".43" stop-color="var(--head-paper,#dfece2)" stop-opacity="0"/></linearGradient>
<g id="fir"><path fill="currentColor" d="M0 0l-3 15 2-1-6 14 4-2-7 17 4-2-7 15 6-1-8 15 7-3-10 18 16-3 1 9h2l1-9 16 3-9-15 6 1-8-17 6 3-8-16 5 3-7-17 4 2-6-16 2 2Z"/></g>
<linearGradient id="water" x2="0" y2="1"><stop stop-color="#bdcdd0"/><stop offset="1" stop-color="#89a4b2"/></linearGradient></defs>
<circle cx="208" cy="77" r="34" fill="#d4b078"/>
<g stroke="#5b7a8c" stroke-linecap="round" stroke-width="1.5" fill="none"><path d="M128 52q7-1 10 4 3-8 12-8m-1-13q5 0 7 3 4-6 9-5m-57 32q4-1 7 2 2-4 6-4"/></g>
<path fill="#dee1d9" d="M10 116 Q70 95 126 90T204 87Q248 94 284 69T400 47V146H0Z"/>
<path fill="#bbcbd0" d="M0 114Q47 109 108 100T197 104Q247 100 282 86T400 65V142H0Z"/>
<defs>
  <pattern color="#708e92" id="ridge" width="32" height="30" patternUnits="userSpaceOnUse">
    <path fill="currentColor" d="M0 15 3 7l2 8 3-14 4 18 2-10 4 11 4-16 3 12 3-9 4 12v11H0Z"/>
  </pattern>
</defs>
<path fill="#92abab" d="M5 123l17-18 5 4 3-12 4 7 5-6 8 7 5-10 5 9 4-6 10 7 14-12 10 11 9-14 6 8 8-6 4 6 6-7 7 9 34 6 39-3 29-7v30H5Z"/>
<path fill="url(#ridge)" color="#5f8086" d="M0 90h400v36H0Z"/>
<rect x="0" y="119" width="400" height="62" fill="url(#water)"/>
<path d="M0 119h250L0 124Z" fill="#91aaaf"/>
<path fill="#5b7a8c" opacity=".47" d="M160 130h240v51h-23l-86-17 43-1-102-13h39l-70-10 40-1Z"/>
<path fill="none" stroke="#dae2df" stroke-width=".8" d="M26 129h70m9-5h42m-18 6h35m-95 6h18m13 7h31m14-4h27m64 14h45m-36 7h24m-4 8h20m-95-1h26m-152-3h53m12-6h45m-62 16h35m100 2h42m82-10h18"/>
<path fill="none" stroke="#f5deaf" stroke-width="1.6" d="M189 123h37m-32 5h23m-31 4h40m-30 6h20m-30 5h34m-20 6h25m-35 6h28m-12 6h12"/>
<g color="#416057">
<use href="#fir" transform="translate(229 81) scale(.5)"/><use href="#fir" transform="translate(245 63) scale(.72)"/>
<use href="#fir" transform="translate(265 72) scale(.58)"/><use href="#fir" transform="translate(303 83) scale(.5)"/>
<use href="#fir" transform="translate(326 56) scale(.8)"/><use href="#fir" transform="translate(346 76) scale(.58)"/>
</g>
<path d="M400 102q-70 6-126 17l-73 11 50 5 149 4Z" fill="#526953"/>
<path d="M285 106h53v22h-53Z" fill="#ae8659"/><path d="M277 102h67l-21-27h-66Z" fill="#283b36"/>
<path d="M311 84V66h8v18" fill="#2e3d36"/><path d="M229 128v-24l28-29 29 29v24Z" fill="#f2ead8"/>
<path d="m222 107 35-36 36 36h-7l-29-29-28 29Z" fill="#263a34"/>
<path fill="#354943" d="M236 126v-19l21-22 22 22v19Z"/>
<path fill="#e1bf87" d="M239 106l16-16v16Zm20-16 16 16h-16ZM239 110h8v13h-8Zm11 0h6v13h-6Zm9 0h6v13h-6Zm9 0h8v13h-8ZM294 108h10v12h-10Z"/>
<path fill="none" stroke="#273d31" stroke-width="3" d="M226 128h104"/><path d="M400 122l-88 5-79 5 69 5-16 3 114 26Z" fill="#30483d"/>
<path d="M235 130l-47 7 3 2 55-8" fill="#6d5840"/><path d="M194 138v5m22-9v5" stroke="#2e3d36" stroke-width="2"/>
<use href="#fir" style="color:#344c41" transform="translate(339.0 25.0) scale(1.067 1.256)"/>
<use href="#fir" style="color:#3e5c4c" transform="translate(315.0 63.0) scale(0.671 0.789)"/>
<use href="#fir" style="color:#324b3d" transform="translate(381.0 45.0) scale(1.029 1.211)"/>
<use href="#fir" style="color:#476451" transform="translate(356.0 55.0) scale(0.859 1.011)"/>
<use href="#fir" style="color:#263d34" transform="translate(398.0 13.0) scale(1.407 1.656)"/>
<use href="#fir" style="color:#263e32" transform="translate(334.0 68.0) scale(0.756 0.889)"/>
<use href="#fir" style="color:#263a32" transform="translate(373.0 79.0) scale(0.774 0.911)"/><path fill="#24382f" d="M400 137q-34 8-87 8l38 9-34 2 83 19Z"/><rect width="400" height="181" fill="url(#haze)"/></svg>
`;

export const FORM_CARD_SCRIPT = String.raw`
  function drawFormCard(p, meta) {
    var f = asRead(p.form), info = f.card || { uploaded:true }, delivery = info.delivery;
    var look = info.look;
    var pass = meta && meta["yesdoc/formPass"];
    var folded = false, mode = "draft", previous = "draft", pageIndex = 0, zoom = 1;
    var busy = false, sent = null, uncertain = false, unavailable = false;
    var paths = {
      down:"m5 9 7 7 7-7", up:"m5 15 7-7 7 7", prev:"m15 6-6 6 6 6", next:"m9 6 6 6-6 6",
      expand:"M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5", arrow:"M4 12h15m-6-6 6 6-6 6",
      pen:"m16 4 4 4m-17 13 5-1L21 7a2.83 2.83 0 0 0-4-4L4 16Z",
      send:"M21 3 3 10l7 3 3 8 8-18Zm0 0L10 13", plus:"M5 12h14M12 5v14", minus:"M5 12h14",
      close:"m6 6 12 12M6 18 18 6", check:"m5 12 4 4L20 5"
    };
    function button(label, action, cls, glyph, only) {
      var b = el("button", "control " + (cls || ""), only ? "" : label);
      b.type = "button";
      if (only) b.setAttribute("aria-label", label);
      if (glyph) {
        var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        var path = document.createElementNS(svg.namespaceURI, "path");
        path.setAttribute("d", paths[glyph]);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "currentColor");
        path.setAttribute("stroke-width", "1.8");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
        svg.appendChild(path); b.appendChild(svg);
      }
      b.onclick = function () { if (!busy && b.isConnected) action(); };
      return b;
    }
    function row(a,b,cls) {
      var r = el("div", "split " + (cls || ""));
      r.append(a,b);
      return r;
    }
    function pair(name, detail) {
      var wrap = el("div");
      wrap.appendChild(el("span","value",name));
      if (detail) wrap.appendChild(el("span","soft",detail));
      return wrap;
    }
    function actions(a,b) { return row(a,b,"actions"); }
    function openReview() {
      if (!p.reviewUrl || !/^https?:\/\//.test(p.reviewUrl)) return;
      if (window.openai && typeof window.openai.openExternal === "function") window.openai.openExternal({ href: p.reviewUrl });
      else request("ui/open-link", { url:p.reviewUrl });
    }
    function external() { return button("Review in YesDoc",openReview,"primary","arrow"); }
    function change(next) { mode = next; paint(); }
    function goBack() {
      if (state.saving) return;
      if (state.dirty || state.editing) state.discard();
      change("draft");
    }
    function inspect(n) {
      previous = mode;
      pageIndex = Math.max(0,n);
      zoom = 1;
      change("pdf");
    }
    function viewPDF() { return button("View PDF",function () { inspect((state.missing.values().next().value || 1)-1); },"","expand"); }
    var editor = el("div","editor"), area = el("section"), notice = el("p","alert");
    root.classList.add("fc");
    if (look) {
      root.classList.add("branded");
      root.style.setProperty("--stock",look.paper);
      root.style.setProperty("--print",look.ink);
      root.style.setProperty("--heading",look.title);
      root.style.setProperty("--accent",look.accent);
      root.style.setProperty("--on-accent",look.onAccent);
      root.style.setProperty("--head-paper",look.band || look.paper);
      root.style.setProperty("--head-ink",look.onBand || look.ink);
    }
    root.append(area, editor, notice);
    notice.setAttribute("role","status");
    notice.hidden = editor.hidden = true;
    var state = drawForm(f,editor,!delivery);
    var signature = f.places.find(function (spot) { return spot.kind === "signature"; });
    state.saveError = function (message) {
      area.inert = busy = false;
      warn(message);
    };
    function active() { return state === formState && area.isConnected; }
    function warn(text) { notice.textContent = text; notice.hidden = !text; size(); }
    state.keep = function (data,metadata) {
      var next = data && data.preview && data.preview.form;
      if (busy || sent || uncertain || state.saving) return true;
      // Hosts replay tool results during layout and theme updates. Keep the
      // selected page, zoom and collapsed state of an unchanged saved PDF.
      if (!delivery && next && !next.proposalId && contentKey(next) === contentKey(p.form)) return true;
      if (next && f.proposalId && next.proposalId === f.proposalId) {
        if (!pass && metadata && metadata["yesdoc/formPass"]) {
          pass = metadata["yesdoc/formPass"];
          if (mode === "review") submit(false,"review");
          else if (mode === "draft" && !state.dirty) submit(false,"mount");
        }
        return true;
      }
      return false;
    };
    function receiptLabel() {
      if (sent.stage && sent.stage !== "Awaiting signature") return sent.stage;
      if (sent.deliveryFailed || (sent.mailed === false && !sent.signedSoFar)) return "Check delivery";
      return sent.stage || (sent.mailed ? "Sent for signature" : "Invitation created");
    }
    function header() {
      var top = el("div","banner");
      if (/\b(listing|real estate|realty|realtor|brokerage|residential (?:sale|purchase|contract|lease)|purchase (?:contract|agreement))\b/i.test([info.name,p.title,p.from,info.folder,look && look.name].join(" "))) {
        top.classList.add("listing");
        top.appendChild(document.getElementById("listing-art").content.cloneNode(true));
      }
      var brand = el("div","brand");
      var source = p.from || (look && look.name) || "YesDoc";
      var name = el("span","",source);
      if (look && look.logo) {
        var logo = el("img",look.logoWide ? "wide" : "mark");
        logo.alt = look.logoWide ? source : "";
        logo.referrerPolicy = "no-referrer";
        logo.onload = function () { name.hidden = !!look.logoWide; size(); };
        logo.onerror = function () { logo.hidden = true; name.hidden = false; size(); };
        logo.src = look.logo;
        brand.append(logo,name);
      } else {
        brand.append(el("b","",source.charAt(0).toUpperCase()),name);
      }
      top.append(brand,el("h1","",p.title),el("p","",sent ? receiptLabel() : delivery ? "For review · " + (info.date || p.sub || "PDF") : "Saved form" + (info.folder ? " · " + info.folder : "")));
      top.appendChild(button("Collapse form",function () { folded = true; paint(); },"fold","up",true));
      return top;
    }
    // One original PDF, rendered lazily. Reuse the same server-laid sender
    // entries as the placement editor, with inert, visibly unsigned fields.
    function paper(pg, width) {
      var wrap = el("span","paper sheet pending");
      var loading = el("span","","Loading…");
      wrap.appendChild(loading);
      wrap.style.aspectRatio = pg.width + "/" + pg.height;
      var entries = delivery && state.sheets[pg.page].node.querySelector(".entries");
      if (entries) wrap.appendChild(entries.cloneNode(true));
      // The saved original must show only the uploaded page. Assignments
      // belong to the working copy, never to a previous or future client.
      if (delivery) f.places.forEach(function (spot) {
        if (spot.page !== pg.page) return;
        var i = f.signers.findIndex(function (s) { return s.id === spot.signer; });
        var person = i >= 0 ? f.signers[i].name : spot.signer;
        var label = spot.label || KINDS[spot.kind];
        var marker = el("span","place", (spot.w / pg.width > 0.23 ? person.split(" ")[0] + " · " : "") + label);
        marker.style.fontSize = Math.min(2,spot.h*75/pg.width,spot.w*170/(pg.width*label.length)) + "cqw";
        marker.title = person + " · " + label;
        marker.style.setProperty("--ink", COLORS[Math.max(0,i) % COLORS.length]);
        marker.style.left = spot.x / pg.width * 100 + "%";
        marker.style.bottom = spot.y / pg.height * 100 + "%";
        marker.style.width = spot.w / pg.width * 100 + "%";
        marker.style.height = spot.h / pg.height * 100 + "%";
        wrap.appendChild(marker);
      });
      state.raster(pg,width).then(function (canvas) {
        if (!wrap.isConnected) return;
        state.missing.delete(pg.page);
        loading.remove();
        wrap.classList.remove("pending");
        if (!delivery) wrap.style.aspectRatio = canvas.width + "/" + canvas.height;
        wrap.prepend(canvas);
        size();
        var confirm = area.querySelector(".confirm");
        if (confirm && wrap.closest(".crop")) confirm.disabled = false;
      }).catch(function () {
        if (!active() || !wrap.isConnected) return;
        state.missing.add(pg.page);
        wrap.replaceChildren(el("span","", "PDF unavailable"));
        wrap.classList.remove("pending");
        wrap.classList.add("unavailable");
        if (mode === "review") { paint(); return; }
        if (mode === "pdf") {
          notice.replaceChildren(button("Retry page",paint,"","next"));
          notice.hidden = false;
          size();
        } else warn(delivery ? "Open the PDF to retry." : "Open the original to retry.");
      });
      return wrap;
    }
    function viewer() {
      var pg = f.pages[pageIndex];
      var wrap = el("div","viewer");
      var closer = button("Close PDF",function () { change(previous); },"","close",true);
      var smaller = button("Zoom out",function () { zoom -= .5; paint(); },"","minus",true);
      var larger = button("Zoom in",function () { zoom += .5; paint(); },"","plus",true);
      smaller.disabled = zoom <= 1; larger.disabled = zoom >= 3;
      var controls = row(smaller,larger); controls.appendChild(closer);
      wrap.appendChild(row(el("b","",sent ? "Original invitation" : delivery ? "Unsigned PDF" : info.uploaded ? "Original PDF" : "Saved PDF"),controls));
      var viewport = el("div","viewport");
      var sheet = paper(pg,Math.max(600,root.clientWidth)*zoom);
      sheet.style.width = zoom*100+"%";
      viewport.tabIndex = 0;
      viewport.appendChild(sheet);
      var prev = button("Previous page",function () { pageIndex--; paint(); },"","prev",true);
      var next = button("Next page",function () { pageIndex++; paint(); },"","next",true);
      prev.disabled = !pageIndex; next.disabled = pageIndex === f.pages.length - 1;
      var picker = el("select");
      picker.setAttribute("aria-label","PDF page");
      f.pages.forEach(function (item) {
        var option = el("option","",item.page + " / " + f.pages.length);
        option.selected = item.page === pg.page;
        picker.appendChild(option);
      });
      picker.onchange = function () { pageIndex = picker.selectedIndex; paint(); };
      var nav = row(prev,picker,"pager"); nav.appendChild(next);
      var advance = button("Done",function () { change(previous); },"primary","check");
      if (delivery && signature && signature.page !== pg.page) advance = button("Signature",function () { pageIndex = signature.page-1; zoom = 1; paint(); },"primary","next");
      wrap.append(viewport,row(nav,advance));
      area.appendChild(wrap);
    }
    function pageList(places) {
      var pages = Array.from(new Set(places.map(function (p) { return p.page; }))).sort(function (a,b) { return a-b; });
      var runs = [];
      for (var i=0; i<pages.length; i++) {
        var first = pages[i];
        while (pages[i+1] === pages[i]+1) i++;
        runs.push(first === pages[i] ? first : first + "–" + pages[i]);
      }
      return (pages.length === 1 ? "page " : "pages ") + runs.join(", ");
    }
    function fieldGuide() {
      var kinds = Array.from(new Set(f.places.map(function (p) { return p.kind; })));
      return kinds.map(function (kind) {
        var group = f.places.filter(function (p) { return p.kind === kind; });
        return KINDS[kind] + " on " + pageList(group);
      }).join(" · ");
    }
    function draft(body) {
      var tile = el("div","layout"), data = el("div","data");
      var thumb = el("div",delivery ? "thumb" : "thumb original");
      // These scaled previews illustrate the button. The viewer and field
      // list expose the entries without reading them as the control name.
      var thumbnail = paper(f.pages[0],340);
      thumbnail.setAttribute("aria-hidden","true");
      thumb.append(thumbnail,button("Enlarge PDF",function () { inspect(0); },"enlarge","expand",true));
      var count = f.places.length, pages = f.pages.length + (f.pages.length === 1 ? " page" : " pages");
      if (!delivery) {
        data.append(pair("Original PDF", pages + (f.signers.length ? " · " + f.signers.length + (f.signers.length === 1 ? " role" : " roles") : "")),
          pair(count ? count + " signing field" + (count === 1 ? "" : "s") + " saved" : "No saved layout",
            count ? fieldGuide() : "Tell me who signs and where."));
        data.appendChild(button("View original",function () { inspect(0); },"primary","expand"));
      } else {
        var signer = delivery.to[0];
        var recipient = button("",function () { change("email"); },"valueRow","pen");
        recipient.prepend(pair(delivery.to.length === 2 ? signer.name + " & " + delivery.to[1].name : signer.name + (delivery.to.length > 1 ? " + " + (delivery.to.length - 1) : ""),delivery.to.length === 1 ? signer.email : delivery.to.length + " signers · Edit addresses"));
        data.appendChild(recipient);
        var fields = (f.fills || []).filter(function (item) {
          return item.kind === "text" && !delivery.to.some(function (one) { return one.name === item.text; });
        });
        var first = fields[0];
        if (first) {
          var filled = button("",function () { inspect(first.page-1); },"valueRow","next");
          filled.prepend(pair(first.text.slice(0,75),fields.slice(1,4).map(function (item) { return item.text.slice(0,32); }).join(" · ") || "Page " + first.page));
          data.appendChild(filled);
        }
        var places = button("",function () { change("places"); },"valueRow","next");
        var kinds = Array.from(new Set(f.places.map(function (spot) { return KINDS[spot.kind]; })));
        places.prepend(pair(count + (count === 1 ? " signing field" : " signing fields"),kinds.join(" · ")));
        data.appendChild(places);
      }
      tile.append(thumb,data); body.appendChild(tile);
      if (delivery) body.appendChild(actions(viewPDF(),button("Review draft",function () {
        if (pass && delivery.canSend) submit(false,"review");
        else change("review");
      },"primary","arrow")));
    }
    function emailEditor(body) {
      body.appendChild(el("h2","","Signing addresses"));
      var inputs = delivery.to.map(function (one) {
        var label = el("label","",one.name);
        var input = el("input");
        input.type = "email"; input.required = true; input.value = one.email;
        label.appendChild(input); body.appendChild(label);
        return input;
      });
      body.appendChild(el("p","soft","This changes invitation addresses only. To change text on the PDF, describe the correction in chat."));
      body.appendChild(actions(button("Cancel",goBack),button("Save addresses",function () {
        if (!inputs.every(function (input) { return input.reportValidity(); })) return;
        var emails = inputs.map(function (input) { return input.value.trim(); });
        if (emails.every(function (email,i) { return email === delivery.to[i].email; })) return goBack();
        // Reuse the validated replacement path. Never edit a sent agreement.
        busy = area.inert = true;
        warn("Saving addresses…");
        state.saveEmails(emails);
      },"primary","check")));
    }
    function review(body) {
      // Sort the display only. A field still belongs to its original signer.
      delivery.to.map(function (_,i) { return i; }).sort(function (a,b) {
        return (f.signers[a].order || 1) - (f.signers[b].order || 1);
      }).forEach(function (i) {
        var one = delivery.to[i], id = f.signers[i].id;
        var own = f.places.filter(function (spot) { return spot.signer === id; });
        var person = el("div","personLine");
        var initials = one.name.trim().split(/\s+/).slice(0,2).map(function (w) { return w.charAt(0); }).join("").toUpperCase();
        person.append(el("b","",initials),pair(one.name,one.email + " · " + pageList(own) + (one.step ? " · Signing order " + one.step : "")));
        body.appendChild(person);
      });
      var summary = el("div","summary");
      var copy = el("div","copy");
      copy.append(el("span","soft","Sender"),el("b","",p.from + (delivery.senderEmail ? " · " + delivery.senderEmail : delivery.accountCopy ? " · Signed copy to your YesDoc account email" : "")));
      if (delivery.cc.length) copy.append(el("span","soft","Signed copy"),el("b","",delivery.cc.join(", ")));
      summary.appendChild(copy);
      // First block is the generated placement inventory. Keep the actual
      // human-readable terms (including money on a PDF) visible for review.
      drawBody({ blocks:p.blocks.slice(1) },summary);
      body.appendChild(summary);
      if (signature && !state.missing.size) {
        var pg = f.pages[signature.page-1];
        var crop = el("div","crop");
        var height = Math.min(pg.height,Math.max(pg.width*.15,signature.h+46));
        var top = Math.max(0,Math.min(pg.height-height,pg.height-signature.y-(height+signature.h)/2));
        crop.style.aspectRatio = pg.width + "/" + height;
        var sheet = paper(pg,Math.max(650,root.clientWidth));
        sheet.setAttribute("aria-hidden","true");
        sheet.style.top = (-100*top/height) + "%";
        crop.append(sheet,button("Inspect page " + pg.page,function () { inspect(pg.page-1); },"enlarge",null,true));
        body.appendChild(crop);
      }
      var all = el("details");
      all.append(el("summary","","Fields and entries"),el("p","soft",p.blocks[0] && p.blocks[0].text));
      body.append(row(all,viewPDF()),el("p","soft","Check the amounts on the PDF. Everyone listed can receive the signed copy, link and updates."));
      if (state.missing.size) body.appendChild(el("p","soft","Page " + state.missing.values().next().value + " couldn’t load. Use View PDF to retry."));
      var canSend = signature && pass && delivery.canSend && !state.missing.size && !unavailable;
      var approve = canSend ? button("Send for signature",function () { submit(true); },"primary confirm","send") : external();
      if (canSend) approve.disabled = true; // The actual page must render before approval.
      body.appendChild(actions(button("Back to draft",goBack),approve));
    }
    function receipt(body) {
      // With a signing order, only whoever signs first has been emailed.
      var turn = function (i) { return (f.signers[i] && f.signers[i].order) || 1; };
      var first = Math.min.apply(null,delivery.to.map(function (_,i) { return turn(i); }));
      var now = delivery.to.filter(function (_,i) { return turn(i) === first; });
      var later = delivery.to.filter(function (_,i) { return turn(i) !== first; }).map(function (one) { return one.name; });
      var names = now.map(function (one) { return one.name; }).join(", ");
      var signed = sent.stage === "Signed";
      var open = !sent.stage || sent.stage === "Awaiting signature";
      var progressed = sent.signedSoFar > 0 && sent.signers >= sent.signedSoFar;
      var emailed = sent.mailed === true && !sent.deliveryFailed;
      var outcome = el("div","personLine");
      if (progressed && sent.signers > 1 && (open || signed)) {
        if (signed) outcome.appendChild(el("b","delivered","✓"));
        var waiting = open && sent.waiting && sent.waiting.length ? "Waiting for " + sent.waiting.join(", ") : "";
        outcome.appendChild(pair(sent.signedSoFar + " of " + sent.signers + " signed",waiting));
        body.appendChild(outcome);
      } else if (open && !(sent.revision > 1)) {
        if (emailed) outcome.appendChild(el("b","delivered","✓"));
        outcome.appendChild(pair((emailed ? "Sent to " : "Invitation for ") + names,now.map(function (one) { return one.email; }).join(", ")));
        body.appendChild(outcome);
        if (later.length) body.appendChild(el("p","soft",later.join(", ") + (later.length === 1 ? " gets" : " get") + " an email when it’s their turn."));
      } else if (open && sent.waiting && sent.waiting.length) {
        body.appendChild(el("p","","Waiting for " + sent.waiting.join(", ")));
      }
      if (open || signed) {
        var steps = el("div","steps");
        steps.append(el("span","done","Created"),el("span",emailed || signed || progressed ? "done" : "soft","Sent"),el("span",signed ? "done" : "soft","Signed"));
        body.appendChild(steps);
      }
      if (open && sent.deliveryFailed) body.appendChild(el("p","","An invitation may not have arrived. Check delivery in YesDoc."));
      else if (open && sent.mailed === false && !progressed) body.appendChild(el("p","","Email delivery wasn’t confirmed for everyone. Check delivery before sharing the link."));
      if (sent.revision > 1) body.appendChild(el("p","soft","The agreement has changed. This preview shows the original invitation."));
      if (open && !progressed && sent.mailed === false && sent.link) {
        var link = el("input"); link.readOnly = true; link.value = sent.link;
        link.setAttribute("aria-label","Private link for the signers"); link.onfocus = function () { link.select(); };
        body.appendChild(link);
      }
      body.appendChild(actions(button("View original",function () { inspect(0); },"","expand"),button("Check status",function () { submit(false); },"","next")));
    }
    // Persist only a hint, never approval or a capability. A remounted card
    // must ask the server what happened even if the send reply was lost.
    function rememberAttempt() {
      if (!window.openai || typeof window.openai.setWidgetState !== "function") return;
      try {
        Promise.resolve(window.openai.setWidgetState({ sentProposal:f.proposalId })).catch(function () {});
      } catch (_) {}
    }
    async function submit(send, reason) {
      if (!active() || busy || state.dirty || !delivery || !delivery.canSend) return;
      if (send && (sent || uncertain || state.missing.size || mode !== "review" || !pass || unavailable)) return;
      var args = { proposalId:f.proposalId };
      if (send) Object.assign(args,{ pass:pass, confirmed:true, cc:delivery.cc, senderEmail:delivery.senderEmail || "",
        to:delivery.to.map(function (one) { return one.email; }) });
      busy = area.inert = true;
      if (send) { attempted = true; rememberAttempt(); }
      area.setAttribute("aria-busy","true");
      // A transient alert used to grow the host frame by a whole row on
      // every check. Keep progress inside the existing action’s footprint.
      var button = area.querySelector(".actions > button:last-child");
      if (reason !== "mount" && button) {
        button.style.minWidth = button.getBoundingClientRect().width + "px";
        button.textContent = send ? "Sending…" : "Checking…";
      }
      var reply = await request("tools/call",{ name:send ? "card_send_form" : "card_form_status", arguments:args }).catch(function () { return null; });
      if (!active()) return;
      busy = area.inert = false;
      area.removeAttribute("aria-busy");
      var result = reply && !reply.error && reply.result;
      var data = result && (result.structuredContent || result);
      var current = data && !result.isError && data.proposalId === f.proposalId;
      if (current && data.sent === true && typeof data.documentId === "string" && data.documentId) {
        sent = data;
        uncertain = false;
        if (send && capabilities.updateModelContext) request("ui/update-model-context", { content:[{ type:"text",text:
          "YesDoc proposal " + f.proposalId + " is now document " + sent.documentId + ". Do not send again. Use get_document for the current status." }] }).catch(function () {});
        change("receipt");
      } else if (sent) {
        paint();
        warn("Couldn’t refresh. Showing the last known status.");
      } else if (send && result && result.isError && data && (data.sent === false || data.code === "review_required")) {
        unavailable = true;
        paint();
        warn(data.reviewUrl ? "Confirm your email in YesDoc to complete the first send." :
          "This card couldn’t send. Check the latest proposal in YesDoc before continuing.");
      } else if (!send && current && data.status === "dismissed") {
        uncertain = false;
        unavailable = true;
        area.replaceChildren(el("div","inside","This draft was replaced. Use the latest proposal in chat."));
        warn("");
      } else if (!send && current && data.status === "waiting" && data.sent === false) {
        uncertain = false;
        // Leave the current thumbnail in place. Re-rendering the PDF here
        // would flash, reset the viewer and repeat a potentially large fetch.
        if (reason !== "mount") change(reason === "review" ? "review" : "draft");
      } else {
        uncertain = true;
        paint();
      }
    }
    function paint() {
      notice.textContent = "";
      notice.hidden = true;
      area.replaceChildren();
      editor.hidden = mode !== "places";
      if (mode === "pdf") { viewer(); size(); return; }
      if (info.uploaded) {
        var count = f.pages.length;
        var badge = el("span","file","PDF");
        badge.setAttribute("aria-hidden","true");
        var file = row(badge,pair(info.name || "Uploaded PDF",count + (count === 1 ? " page" : " pages")));
        area.appendChild(row(file,button("View original",function () { inspect(0); },"primary","expand"),"inside upload"));
        size(); return;
      }
      if (mode === "places") {
        var leave = button("Back to draft",goBack);
        state.onChange = function () { leave.textContent = "Discard edits"; };
        area.appendChild(row(el("b","","Signing fields"),leave,"inside"));
        state.showEditor();
        return;
      }
      if (folded) {
        area.appendChild(row(pair(p.title,sent ? receiptLabel() : delivery ? "Draft" : "Saved form"),
          button("Expand",function () { folded = false; paint(); },"","down"),"inside"));
        size(); return;
      }
      area.appendChild(header());
      var body = el("div","inside"); area.appendChild(body);
      if (uncertain) body.appendChild(row(el("b","",attempted ? "Send unconfirmed" : "Status unavailable"),button("Check status",function () { submit(false); },"primary")));
      else if (sent) receipt(body);
      else if (mode === "email") emailEditor(body);
      else if (mode === "review") review(body);
      else draft(body);
      size();
    }
    var saved = window.openai && window.openai.widgetState;
    var attempted = saved && saved.sentProposal === f.proposalId;
    // A sender can use another device, another chat or the review link.
    // The local hint alone can never tell us that a PDF is still a draft.
    if (delivery && delivery.canSend && (pass || attempted)) {
      checkOnMount(function () { paint(); return submit(false,"mount"); });
    } else paint();
  }
`;
