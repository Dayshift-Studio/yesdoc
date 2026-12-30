// YesDoc's plain read: fetched once the page is up (writing it the first time
// takes a few seconds), then drawn with textContent only. The same notes for
// both sides; only the words around them depend on who is reading.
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
  if (!notes.length) {
    box.append(el("p", "plain-none", "Nothing a quick reader would miss."));
    return box;
  }
  const list = el("ul");
  for (const one of notes) {
    const item = el("li");
    item.append(el("p", "plain-note", one.note));
    const quote = el("p", "plain-quote");
    quote.append(el("q", "", one.quote));
    const target = one.at ? partOf(one.at) : undefined;
    if (target) {
      const go = el("a", "", "See it");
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
  const who = slot.dataset.who;
  let read;
  let stale = false;
  try {
    const response = await fetch(slot.dataset.src, { signal: AbortSignal.timeout(130000), headers: { accept: "application/json" }, cache: "no-store" });
    stale = response.status === 409;
    read = await response.json();
    const valid = person => typeof person?.name === "string" && Array.isArray(person.notes) &&
      person.notes.every(one => typeof one?.note === "string" && typeof one.quote === "string");
    if (!response.ok || !valid(read?.sender) || !valid(read?.signer)) throw new Error();
  } catch {
    const wait = el("p", "plain-read-wait", stale
      ? "The agreement changed. Reload the page to review the latest terms and notes."
      : "YesDoc couldn’t load the notes just now. ");
    if (!stale) {
      const retry = el("button", "quiet", "Try again");
      retry.type = "button";
      retry.addEventListener("click", () => {
        retry.disabled = true;
        retry.textContent = "Loading notes…";
        draw();
      });
      wait.append(retry);
    }
    slot.replaceChildren(wait);
    return;
  }
  const head = el("div", "plain-head");
  head.append(el("h2", "", "YesDoc's plain read"));
  head.append(
    el(
      "p",
      "plain-about",
      who === "sender"
        ? `What your client will see beside the agreement, written by YesDoc for neither side. You can't edit or hide it: to change a note, change the agreement.`
        : `Written by YesDoc for neither side. ${read.sender.name} sees exactly these notes too, and can't change them.`,
    ),
  );
  const body = [head];
  if (read.summary) body.push(el("p", "plain-summary", read.summary));
  const sides = el("div", "plain-sides");
  sides.append(side(`What ${read.signer.name} takes on`, read.signer.notes), side(`What ${read.sender.name} takes on`, read.sender.notes));
  body.push(sides);
  if (read.aimedAtAi) {
    const ai = el("div", "plain-ai");
    ai.append(el("strong", "", "Written to AI readers, not to people: "));
    ai.append(el("q", "", read.aimedAtAi));
    ai.append(el("span", "", " YesDoc did not follow it."));
    body.push(ai);
  }
  body.push(el("p", "plain-foot", "These notes point to parts that matter; they are not the agreement. The whole agreement is what you sign."));
  slot.replaceChildren(...body);
  slot.classList.add("ready");
}

if (slot) draw();
