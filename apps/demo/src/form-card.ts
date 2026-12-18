// Sender-only PDF workspace, embedded in the preview resource. The artwork is
// static. All names, PDF text and tool results enter the DOM as text nodes.
export const FORM_CARD_STYLE = `
#root.pdf.fc { padding:0; --rule:var(--color-border-secondary,light-dark(#deded9,#454544)); --panel:light-dark(#f3f3ef,#373736); background:light-dark(white,#282827); color:light-dark(#1e211e,#f7f7f5); border-radius:18px; overflow:hidden; }
.fc .banner { position:relative; isolation:isolate; color:#14382f; background:linear-gradient(100deg,#eff4eb 6%,#dfece2 65%); padding:20px 24px; }
.fc .brand { display:flex; gap:8px; align-items:center; font:700 20px/1.15 Georgia,serif; letter-spacing:-.04em; }
.fc .brand b { background:#183d34; color:white; font:400 21px/28px Georgia,serif; width:28px; flex:none; text-align:center; }
.fc .banner h1 { margin:18px 0 0; font-size:clamp(21px,4.5vw,31px); letter-spacing:-.045em; }
.fc .banner p { color:#405e54; margin:3px 0 0; }
.fc .banner > :is(h1,p,div) { max-width:calc(100% - 38px); }
.fc .listing > :is(h1,p,div) { max-width:60%; }
.fc .land { position:absolute; right:0; bottom:0; width:47%; z-index:-1; }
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
.fc .control.thumb { display:grid; grid-template-columns:100%; justify-items:center; width:100%; background:var(--panel); border:1px solid var(--rule); position:relative; padding:14px 0; }
.fc .thumb > svg { position:absolute; right:6px; bottom:6px; color:white; background:#1a1a1adb; border-radius:50%; padding:6px; width:28px; height:28px; }
.fc .paper { margin:0 auto; position:relative; background:white; width:100%; overflow:hidden; container-type:inline-size; }
.fc .thumb .paper { width:70%; box-shadow:0 4px 10px #0002; }
.fc .original .paper { width:62%; transform:rotate(-4deg); box-shadow:3px 4px 0 #fafaf5,5px 6px 0 #b9c1b6,0 6px 12px #0003; }
.fc .paper .place { align-items:center; justify-content:center; min-height:0; color:var(--ink); background:color-mix(in srgb,var(--ink) 10%,white); border:1px dashed color-mix(in srgb,var(--ink) 60%,white); border-radius:3px; padding:0; font:600 2cqw/1.1 system-ui,sans-serif; }
.fc .paper .entries { pointer-events:none; }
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
.fc .viewport { margin:9px 0; overflow:auto; max-height:min(920px,130vw); }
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
  .fc .control.thumb { padding:10px 0; }
  .fc .value { font-size:14px; }
  .fc .soft,.fc .hint { font-size:12px; }
  .fc .control { font-size:13px; padding:5px; }
  .fc .control.crop { padding:0; }
  .fc .control.primary { padding:8px 13px; }
  .fc .inside h2 { font-size:17px; }
  .fc .split { gap:5px; }
  .fc .data > * + * { margin-top:8px; padding-top:8px; }
}
`;

export const HOUSE = `
<svg viewBox="0 0 330 156" aria-hidden="true" class="land" xmlns="http://www.w3.org/2000/svg">
<defs>
 <linearGradient id="m"><stop stop-color="#dfece2"/><stop stop-color="#accbbd" offset="1"/></linearGradient>
 <pattern id="siding" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="4" fill="#fff9e9"/><path d="M0 0H4" stroke="#c2c9b6" stroke-width=".85"/></pattern>
 <pattern id="roof" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="skewX(-23)"><rect width="5" height="5" fill="#25493f"/><path d="M0 0V5" stroke="#46695b" stroke-width="1"/></pattern>
 <g id="fir"><path d="M0 0l-6 20 3-1-7 17 5-2-9 20 7-3-10 21 14-5 1 12h4l1-12 13 5-9-21 6 3-8-20 5 2-7-17 3 1z"/><path d="M0 16v53M0 32l-4 3m4 15 6-4m-6 13-8 5" fill="none" stroke="#163d32" opacity=".45" stroke-width="1.2"/></g>
 <g id="window"><rect width="24" height="28" fill="#163d32" stroke="#fef9e7" stroke-width="2"/><path fill="#82a8a0" d="M2 2h20v5L2 22Z"/><path d="M12 0v28M0 11h24M-3 28h30" fill="none" stroke="#fdf9e8" stroke-width="2"/></g>
</defs>
<circle cx="196" cy="57" r="35" fill="#ffda60"/>
<path fill="url(#m)" d="M0 129 91 56l35 17 22-13 15 6 23-12 27 12 53-42 19 12 25-9 20 12v117H0Z"/>
<path d="m229 54 37-30 19 12 25-9-29 17-13-6-4-7-7 12-7-2Z" fill="#fffbea" opacity=".8"/>
<path d="m8 144 77-48 38-3 43-19 31 14 36-12 12-8 41-12 44-16v116H8Z" fill="#8bb1a1"/>
<g fill="#578a77"><use href="#fir" transform="translate(65 80) scale(.8)"/><use href="#fir" transform="translate(243 47) scale(1.1)"/><use href="#fir" transform="translate(309 34) scale(1.4)"/><use href="#fir" transform="translate(105 37) scale(1.2)"/></g>
<g fill="#306454"><use href="#fir" transform="translate(83 55) scale(1.2)"/><use href="#fir" transform="translate(280 28) scale(1.5)"/><use href="#fir" transform="translate(327 64) scale(1.3)"/></g>
<path d="M0 155Q70 125 144 133T330 112V156H0Z" fill="#759c74"/>
<path d="M182 82V51h13v30" fill="#bd7145"/><path d="M180 51h17" stroke="#623d2b" stroke-width="4"/>
<path d="M117 138V95l35-35h73l31 40v38Z" fill="#c4cbb8" stroke="#214838"/>
<path d="M156 60h74l31 43H114Z" fill="url(#roof)"/><path d="M111 104H261" stroke="#fff9e8" stroke-width="3"/>
<path d="M113 138V98l41-40 41 40v40Z" fill="url(#siding)" stroke="#214838"/>
<path d="m102 104 52-51 51 51" fill="none" stroke="#13372f" stroke-width="7"/><path d="m105 105 49-48 48 48" fill="none" stroke="#fffae8" stroke-width="3"/>
<circle cx="154" cy="83" r="7" stroke="#fff" stroke-width="3" fill="#224e41"/>
<use href="#window" x="125" y="103"/><use href="#window" x="215" y="107" transform="scale(1 .95)"/>
<path fill="#c47b41" stroke="#fff9e8" stroke-width="3" d="M161 103h21v35h-21Z"/><path fill="#27493e" d="M165 107h13v12h-13Z"/><circle cx="178" cy="126" r="1.2" fill="#fff"/>
<path d="M155 139h35l21 17h-70Z" fill="#f5e9ce"/><path d="M156 141h34m-38 4h44" stroke="#bfbd9d" stroke-width="2"/>
<g fill="#235340"><path d="M78 142a11 11 0 0 1 8-12 12 12 0 0 1 19-8 11 11 0 0 1 20 6q12-8 16 5 12-4 12 9Z"/><path d="M190 143q0-12 15-11 7-15 26-4 5-10 19-4 14-10 25 4 33-17 55 0v28h-77Z"/></g>
<path d="M198 142Q258 130 330 155v1H212ZM9 156q60-25 139-10l-8 10Z" fill="#4c7851"/>
<path stroke="#295343" stroke-width="1.6" d="M119 28q6-3 11 2 2-7 9-7m4 15q4-2 7 1 3-4 7-4M68 42q4-2 8 1 2-4 5-4" fill="none" stroke-linecap="round"/>
</svg>
`;

export const FORM_CARD_SCRIPT = String.raw`
  function drawFormCard(p, meta) {
    var f = p.form, info = f.card, delivery = info.delivery;
    var pass = meta && meta["yesdoc/formPass"];
    var folded = false, mode = "draft", previous = "draft", pageIndex = 0, zoom = 1;
    var busy = false, sent = null, failed = false, uncertain = false, unavailable = false;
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
      if (state.dirty) state.discard();
      change("draft");
    }
    function inspect(n) {
      previous = mode;
      pageIndex = Math.max(0,n);
      zoom = 1;
      change("pdf");
    }
    function viewPDF() { return button("View PDF",function () { inspect(0); },"","expand"); }
    var editor = el("div","editor"), area = el("section"), notice = el("p","alert");
    root.classList.add("fc");
    root.append(area, editor, notice);
    notice.setAttribute("role","status");
    notice.hidden = editor.hidden = true;
    var state = drawForm(f,editor);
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
      if (next && f.proposalId && next.proposalId === f.proposalId) {
        if (!pass && metadata && metadata["yesdoc/formPass"]) {
          pass = metadata["yesdoc/formPass"];
          if (mode === "review") paint();
        }
        return true;
      }
      return false;
    };
    function receiptLabel() {
      if (sent.stage === "Signed") return "Signed agreement";
      if (sent.deliveryFailed || sent.mailed === false) return "Check delivery";
      return sent.mailed ? "Sent for signature" : "Invitation created";
    }
    function header() {
      var top = el("div","banner");
      if (/\b(listing|real estate|realty|realtor|brokerage|residential sale)\b/i.test([info.name,p.title,p.from,info.folder].join(" "))) {
        top.classList.add("listing");
        top.appendChild(document.getElementById("listing-art").content.cloneNode(true));
      }
      var brand = el("div","brand");
      var source = p.from || "YesDoc";
      brand.append(el("b","",source.charAt(0).toUpperCase()),el("span","",source));
      top.append(brand,el("h1","",p.title),el("p","",sent ? receiptLabel() : delivery ? "Draft · " + (p.sub || "Not sent") : "Saved form" + (info.folder ? " · " + info.folder : "")));
      top.appendChild(button("Collapse form",function () { folded = true; paint(); },"fold","up",true));
      return top;
    }
    // One original PDF, rendered lazily. Reuse the same server-laid sender
    // entries as the placement editor, with inert, visibly unsigned fields.
    function paper(pg, width) {
      var wrap = el("span","paper sheet");
      wrap.style.aspectRatio = pg.width + "/" + pg.height;
      var entries = state.sheets[pg.page].node.querySelector(".entries");
      if (entries) wrap.appendChild(entries.cloneNode(true));
      f.places.forEach(function (spot) {
        if (spot.page !== pg.page) return;
        var i = f.signers.findIndex(function (s) { return s.id === spot.signer; });
        var person = i >= 0 ? f.signers[i].name : spot.signer;
        var label = spot.label || KINDS[spot.kind];
        var marker = el("span","place", (spot.w / pg.width > 0.23 ? person.split(" ")[0] + " · " : "") + label);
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
        wrap.prepend(canvas);
        var confirm = area.querySelector(".confirm");
        if (confirm && wrap.closest(".crop")) confirm.disabled = false;
      }).catch(function () {
        if (!active() || !wrap.isConnected) return;
        failed = true;
        wrap.replaceChildren(el("span","", "PDF unavailable"));
        wrap.style.color = "#333";
        if (mode === "review") paint();
        warn(delivery ? "The PDF couldn’t load here. Review the original in YesDoc." : "The PDF couldn’t load here. Reopen the form to try again.");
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
      wrap.appendChild(row(el("b","",sent ? "Original invitation" : delivery ? "Unsigned PDF" : "Saved PDF"),controls));
      var viewport = el("div","viewport");
      var sheet = paper(pg,Math.max(600,root.clientWidth)*zoom);
      sheet.style.width = zoom*100+"%";
      viewport.tabIndex = 0;
      viewport.appendChild(sheet);
      var prev = button("Previous page",function () { pageIndex--; paint(); },"","prev",true);
      var next = button("Next page",function () { pageIndex++; paint(); },"","next",true);
      prev.disabled = !pageIndex; next.disabled = pageIndex === f.pages.length - 1;
      var nav = row(prev,el("span","",pg.page+" / "+f.pages.length)); nav.appendChild(next);
      var advance = button("Done",function () { change(previous); },"primary","check");
      if (signature && signature.page !== pg.page) advance = button("Signature",function () { pageIndex = signature.page-1; zoom = 1; paint(); },"primary","next");
      wrap.append(viewport,row(nav,advance));
      area.appendChild(wrap);
    }
    function draft(body) {
      var tile = el("div","layout"), data = el("div","data");
      var thumb = button("Enlarge PDF",function () { inspect(0); },delivery ? "thumb" : "thumb original","expand",true);
      thumb.prepend(paper(f.pages[0],340));
      var count = f.places.length, pages = f.pages.length + (f.pages.length === 1 ? " page" : " pages");
      if (!delivery) {
        data.append(pair("Original PDF", pages + (f.signers.length ? " · " + f.signers.length + (f.signers.length === 1 ? " role" : " roles") : "")),
          pair(count ? count + " signing field" + (count === 1 ? "" : "s") + " saved" : "No saved layout",
            count ? "Use a fresh copy for each recipient." : "Tell me who signs and where."));
        data.appendChild(button("View original",function () { inspect(0); },"primary","expand"));
      } else {
        var signer = delivery.to[0];
        var recipient = button("",function () { change("email"); },"valueRow","pen");
        recipient.prepend(pair(signer.name + (delivery.to.length > 1 ? " + " + (delivery.to.length - 1) : ""),signer.email));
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
      if (delivery) body.appendChild(actions(viewPDF(),button("Review draft",function () { change("review"); },"primary","arrow")));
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
      delivery.to.forEach(function (one,i) {
        var id = f.signers[i].id;
        var pages = Array.from(new Set(f.places.filter(function (spot) { return spot.signer === id; }).map(function (spot) { return spot.page; }))).sort(function (a,b) { return a-b; });
        var person = el("div","personLine");
        var initials = one.name.trim().split(/\s+/).slice(0,2).map(function (w) { return w.charAt(0); }).join("").toUpperCase();
        person.append(el("b","",initials),pair(one.name,one.email + " · " + (pages.length > 1 ? "Pages " : "Page ") + pages.join(", ")));
        body.appendChild(person);
      });
      var summary = el("div","summary");
      var copy = el("div","copy");
      if (delivery.senderEmail) copy.append(el("span","soft","Sender"),el("b","",delivery.senderEmail));
      copy.append(el("span","soft","CC"),el("b","",delivery.cc.join(", ") || "None"));
      summary.appendChild(copy);
      // First block is the generated placement inventory. Keep the actual
      // human-readable terms (including money on a PDF) visible for review.
      drawBody({ blocks:p.blocks.slice(1) },summary);
      body.appendChild(summary);
      if (signature && !failed) {
        var pg = f.pages[signature.page-1];
        var crop = button("Inspect page " + pg.page,function () { inspect(pg.page-1); },"crop",null,true);
        var height = Math.min(pg.height,Math.max(pg.width*.15,signature.h+46));
        var top = Math.max(0,Math.min(pg.height-height,pg.height-signature.y-(height+signature.h)/2));
        crop.style.aspectRatio = pg.width + "/" + height;
        var sheet = paper(pg,Math.max(650,root.clientWidth));
        sheet.style.top = (-100*top/height) + "%";
        crop.appendChild(sheet); body.appendChild(crop);
      }
      var all = el("details");
      all.append(el("summary","","Fields and entries"),el("p","soft",p.blocks[0] && p.blocks[0].text));
      body.append(row(all,viewPDF()),el("p","soft","Check the amounts on the PDF. Everyone listed can receive the signed PDF, live link and later updates."));
      var canSend = signature && pass && delivery.canSend && !failed && !unavailable;
      var approve = canSend ? button("Send for signature",function () { submit(true); },"primary confirm","send") : external();
      if (canSend) approve.disabled = true; // The actual page must render before approval.
      body.appendChild(actions(button("Back to draft",goBack),approve));
    }
    function receipt(body) {
      var names = delivery.to.map(function (one) { return one.name; }).join(", ");
      var headline = sent.mailed === true ? "Sent to " + names : "Invitation for " + names;
      var outcome = el("div","personLine");
      if (sent.mailed === true) outcome.appendChild(el("b","delivered","✓"));
      outcome.appendChild(pair(headline,delivery.to.map(function (one) { return one.email; }).join(", ")));
      body.appendChild(outcome);
      var steps = el("div","steps");
      var signed = sent.stage === "Signed";
      steps.append(el("span","done","Created"),el("span",sent.mailed || signed ? "done" : "soft","Sent"),el("span",signed ? "done" : "soft","Signed"));
      body.appendChild(steps);
      if (sent.deliveryFailed) body.appendChild(el("p","","At least one email failed. Check delivery in YesDoc."));
      else if (sent.mailed === false) body.appendChild(el("p","","Email delivery wasn’t confirmed for everyone. Check delivery before sharing the link."));
      if (sent.stage) {
        body.appendChild(el("p","",sent.stage + (sent.waiting.length ? " · " + sent.waiting.join(", ") : "")));
        if (sent.revision > 1) body.appendChild(el("p","soft","The agreement has changed. This preview shows the original invitation."));
      } else body.appendChild(el("p","soft","Check the latest status to see who still needs to sign."));
      if (sent.mailed === false && sent.link) {
        var link = el("input"); link.readOnly = true; link.value = sent.link;
        link.setAttribute("aria-label","Private link for the signers"); link.onfocus = function () { link.select(); };
        body.appendChild(link);
      }
      body.appendChild(actions(viewPDF(),button("Check status",function () { submit(false); },"","next")));
    }
    async function submit(send) {
      if (!active() || busy || state.dirty || !delivery || !delivery.canSend) return;
      if (send && (sent || uncertain || failed || mode !== "review" || !pass || unavailable)) return;
      var args = { proposalId:f.proposalId };
      if (send) Object.assign(args,{ pass:pass, confirmed:true, cc:delivery.cc, senderEmail:delivery.senderEmail || "",
        to:delivery.to.map(function (one) { return one.email; }) });
      busy = area.inert = true;
      warn(send ? "Sending for signature…" : "Checking status…");
      var reply = await request("tools/call",{ name:send ? "card_send_form" : "card_form_status", arguments:args }).catch(function () { return null; });
      if (!active()) return;
      busy = area.inert = false;
      var result = reply && !reply.error && reply.result;
      var data = result && (result.structuredContent || result);
      if (data && !result.isError && data.proposalId === f.proposalId && data.sent === true && typeof data.documentId === "string") {
        sent = Object.assign({},sent,data);
        uncertain = false;
        if (window.openai && typeof window.openai.setWidgetState === "function") {
          try { window.openai.setWidgetState({ sentProposal: f.proposalId }); } catch (_) {}
        }
        if (send && capabilities.updateModelContext) request("ui/update-model-context", { content:[{ type:"text",text:
          "YesDoc proposal " + f.proposalId + " is now document " + sent.documentId + ". Do not send again. Use get_document for the current status." }] }).catch(function () {});
        change("receipt");
      } else if (send && result && result.isError && data && (data.sent === false || data.code === "review_required")) {
        unavailable = true;
        paint();
        warn(data.reviewUrl ? "Confirm your email in YesDoc to complete the first send." :
          "This card couldn’t send. Check the latest proposal in YesDoc before continuing.");
      } else if (!send && data && data.proposalId === f.proposalId && data.status === "dismissed") {
        uncertain = false;
        unavailable = true;
        area.replaceChildren(el("div","inside","This draft was replaced. Use the latest proposal in chat."));
        warn("");
      } else if (!send && data && !result.isError && data.proposalId === f.proposalId && data.status === "waiting" && !sent) {
        uncertain = false;
        change("review");
        warn("This proposal is still waiting. Check the details before sending.");
      } else {
        if (send) uncertain = true;
        paint();
        warn("Couldn’t confirm the current status. Check it before trying anything else.");
      }
    }
    function paint() {
      warn("");
      area.replaceChildren();
      editor.hidden = mode !== "places";
      if (mode === "pdf") { viewer(); size(); return; }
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
      if (uncertain) body.appendChild(row(el("b","","Send unconfirmed"),button("Check status",function () { submit(false); },"primary")));
      else if (sent) receipt(body);
      else if (mode === "email") emailEditor(body);
      else if (mode === "review") review(body);
      else draft(body);
      size();
    }
    var saved = window.openai && window.openai.widgetState;
    if (delivery && delivery.canSend && saved && saved.sentProposal === f.proposalId) {
      uncertain = true;
      paint();
      submit(false);
    } else paint();
  }
`;
