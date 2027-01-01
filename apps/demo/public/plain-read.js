// YesDoc's plain read: fetched once the page is up (writing it the first time
// takes a few seconds), then drawn with textContent only. The same notes for
// both sides, including source quotes and any warnings.
const slot = document.querySelector("#plain-read[data-src]");

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

/** The part a note is about, on this page, if it is drawn here. */
const partOf = (id) => ["t-", "p-", "s-", "note-", "w-"].map((prefix) => document.getElementById(prefix + id)).find(Boolean);

function side(title, notes) {
  const box = el("div", "plain-side");
  box.append(el("h3", "", title));
  const list = el("ul");
  for (const one of notes) {
    const item = el("li");
    item.append(el("p", "plain-note", one.note));
    const quote = el("p", "plain-quote");
    quote.append(el("q", "", one.quote));
    const target = one.at ? partOf(one.at) : undefined;
    if (target) {
      const go = el("a", "", "View clause");
      go.href = "#" + target.id;
      go.addEventListener("click", (event) => {
        event.preventDefault();
        target.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
        target.classList.add("plain-lit");
        setTimeout(() => target.classList.remove("plain-lit"), 2200);
      });
      quote.append(" ", go);
    } else if (one.page) quote.append(` Page ${one.page}.`);
    item.append(quote);
    list.append(item);
  }
  box.append(list);
  return box;
}

async function draw() {
  let read;
  try {
    const response = await fetch(slot.dataset.src, { headers: { accept: "application/json" } });
    // An error from the host rather than from YesDoc is not JSON.
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error);
    read = await response.json();
  } catch (problem) {
    slot.replaceChildren(el("p", "plain-read-wait", problem.message || "YesDoc couldn't read this agreement just now. Reload the page to try again."));
    return;
  }
  const sides = [read.signer, read.sender].filter((party) => party.notes.length);
  if (!read.summary && !sides.length && !read.aimedAtAi) {
    slot.hidden = true;
    document.querySelector('a[href="#plain-read"]')?.remove();
    return;
  }
  const body = [el("h2", "", "Summary by YesDoc")];
  if (read.summary) body.push(el("p", "plain-summary", read.summary));
  if (sides.length) {
    const columns = el("div", "plain-sides");
    for (const party of sides) columns.append(side(party.name, party.notes));
    body.push(columns);
  }
  if (read.aimedAtAi) {
    const ai = el("div", "plain-ai");
    ai.append(el("strong", "", "Written to AI readers, not to people: "));
    ai.append(el("q", "", read.aimedAtAi));
    ai.append(el("span", "", " YesDoc did not follow it."));
    body.push(ai);
  }
  body.push(el("p", "plain-foot", "Shared with both sides. You sign the full agreement."));
  slot.replaceChildren(...body);
  slot.classList.add("ready");
}

if (slot) draw();
