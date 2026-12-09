// The reader's assistant's notes, in the sheet's margin. Without this the
// margin is a column per part, which pads a short clause out to its note's
// height. With room to spare this lifts each group of notes out of that flow
// and sets it level with the words it is about (its pin in the text), pushing
// a note down only as far as the one above it needs, like comments on a page.
(() => {
  const paper = document.querySelector(".paper.has-notes");
  if (!paper) return;
  const wide = window.matchMedia("(min-width: 70rem)");
  const GAP = 18;
  // The column's one label sits at the top of the margin, level with the letterhead.
  const label = paper.querySelector(".agent-notes .notes-head");
  const head = label && label.cloneNode(true);
  if (head) {
    head.classList.add("margin-head");
    head.setAttribute("aria-hidden", "true");
    paper.appendChild(head);
  }
  // Pointing at a note lights its words in the agreement, and the other way round.
  function light(n, on) {
    for (const node of paper.querySelectorAll(`#n-${n}, .pin.text[data-n="${n}"]`)) node.classList.toggle("lit", on);
    const pin = paper.querySelector(`.pin.text[data-n="${n}"]`);
    const mark = pin && pin.previousElementSibling;
    if (mark && mark.matches("mark.hl")) mark.classList.toggle("lit", on);
  }
  for (const note of paper.querySelectorAll(".agent-note[id^='n-']")) {
    const n = note.id.slice(2);
    note.addEventListener("mouseenter", () => light(n, true));
    note.addEventListener("mouseleave", () => light(n, false));
    note.addEventListener("focusin", () => light(n, true));
    note.addEventListener("focusout", () => light(n, false));
    const pin = paper.querySelector(`.pin.text[data-n="${n}"]`);
    const mark = pin && pin.previousElementSibling;
    for (const node of [pin, mark]) if (node) {
      node.addEventListener("mouseenter", () => light(n, true));
      node.addEventListener("mouseleave", () => light(n, false));
    }
  }
  function place() {
    const asides = [...paper.querySelectorAll(".noted > .agent-notes")];
    paper.classList.toggle("float-notes", wide.matches);
    paper.style.removeProperty("--notes-end");
    for (const aside of asides) aside.style.removeProperty("top");
    if (!wide.matches) return;
    const box = paper.getBoundingClientRect();
    let floor = 0;
    if (head) {
      // Level with the first thing drawn at the top of the sheet (the letterhead, or else the title).
      const top = [...paper.querySelectorAll(".letterhead, h1")].find((node) => node.getBoundingClientRect().height > 0);
      const at = top ? top.getBoundingClientRect().top - box.top : 56;
      head.style.top = `${Math.round(at)}px`;
      floor = at + head.getBoundingClientRect().height + 28;
    }
    for (const aside of asides) {
      const noted = aside.parentElement;
      const first = aside.querySelector(".agent-note");
      const n = first && first.id.replace(/^n-/, "");
      // Level with the pin in the text, else with the part's first line.
      const pin = n && noted.querySelector(`.noted-part .pin.text[data-n="${n}"]`);
      const anchor = (pin || noted.querySelector(".noted-part")).getBoundingClientRect();
      const lift = 0;
      // The note's own pin is 1.5rem; centre it on the anchor's line.
      const marginPin = first && first.querySelector(".pin.margin");
      const pinH = marginPin ? marginPin.getBoundingClientRect().height : 0;
      let top = anchor.top - box.top + anchor.height / 2 - pinH / 2 - lift;
      if (!pin) top = anchor.top - box.top - lift;
      top = Math.max(top, floor);
      aside.style.top = `${Math.round(top)}px`;
      floor = top + aside.getBoundingClientRect().height + GAP;
    }
    paper.style.setProperty("--notes-end", `${Math.ceil(floor)}px`);
  }
  let queued = 0;
  const later = () => {
    cancelAnimationFrame(queued);
    queued = requestAnimationFrame(place);
  };
  wide.addEventListener("change", later);
  window.addEventListener("resize", later);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(later);
  if (typeof ResizeObserver === "function") new ResizeObserver(later).observe(paper.querySelector("#picks") || paper);
  place();
})();
