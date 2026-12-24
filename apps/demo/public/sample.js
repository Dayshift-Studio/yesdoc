// Only embedded in the sandboxed homepage example. No signing API or storage.
// Add the receipt and the change to the existing price and payment rows.
function decorateAgreement(root, u, el, send) {
  if (!u) return;
  const { phase, sender, senderLabel, change, price, revised, remaining, signer, original } = u;
  const pending = phase === "proposed" || phase === "accepted";
  const done = phase === "complete";
  const declined = phase === "declined";
  const initials = (name) =>
    name
      .split(" ")
      .map((word) => word[0])
      .join("");
  function button(label, command, style = "plain quiet") {
    const b = el("button", style, label);
    b.type = "button";
    b.onclick = () => send(command);
    return b;
  }
  // Keep the reader's role and the fictional dates explicit throughout,
  // including the signature pad (which normally uses the visitor's date).
  const byline = root.querySelector(".head p.soft");
  byline.textContent = byline.textContent.replace(/^for /i, "Client view · ").replace("2026-12-11", "Dec 11, 2026");
  const date = root.querySelector(".signing .date");
  if (date) date.textContent = "Dec 11, 2026";
  const edit = root.querySelector(".signing .links .link");
  if (edit) edit.addEventListener("click", () => send("review"));
  const totals = root.querySelector(".totals");
  // These examples have no tax or fees. A second identical subtotal adds noise.
  const total = totals.querySelector(".total");
  totals.replaceChildren(total);
  const [deposit, balance] = root.querySelector("h3.soft").parentElement.querySelectorAll(".row");
  balance.querySelector(".due").textContent = "Due " + u.deadline + ", 2027";
  if (phase === "review") {
    if (!u.gate || date) return;
    const row = root.querySelector('[name="on.extra"]').closest(".row");
    if (u.gate === "standard") {
      row.firstChild.append(button("Request a 48-inch gate", "gate", "plain quiet gateAsk"));
    } else {
      const waiting = u.gate === "requested";
      const status = el("div", "gateStatus",
        waiting ? "48-inch gate requested · Waiting for " + senderLabel : senderLabel + "’s update · +$100 vs. the 36-inch gate");
      status.setAttribute("role", "status");
      row.classList.add(waiting ? "gatePending" : "gateRevised");
      row.append(status);
      if (waiting) {
        root.querySelectorAll("input, .foot button").forEach((control) => { control.disabled = true; });
      }
    }
    return;
  }
  const bar = root.querySelector(".closed");
  bar.classList.add("state");
  bar.setAttribute("role", "status");
  bar.textContent = original
    ? "Signed original · Dec 11"
    : done
      ? "Change approved · Dec 15"
      : declined
        ? "Original terms kept"
        : pending
          ? "Signed · Change pending"
          : "✓ Signed · Dec 11, 2026";
  if (done || declined) bar.append(button(original ? "Back to current" : "View original", "version"));
  root.querySelector(".signed-by p").textContent = "Original signed by " + signer + " · Dec 11, 2026";
  if (original || phase === "signed") return;
  deposit.classList.add("settled");
  deposit.querySelector(".due").textContent = "e-Transfer · Confirmed by " + senderLabel + " on Dec 12";
  deposit.querySelector(".amount").before(el("span", "paidMark", "✓ Paid"));
  balance.classList.add("balance");
  if (phase === "paid") return;
  const line = el("section", "amendment " + (done ? "agreed" : declined ? "rejected" : ""));
  line.setAttribute("aria-label", "Change order 1");
  const top = el("div", "amendTop");
  top.append(el("strong", "", change), el("strong", "amount", declined ? "Declined" : "+ " + price));
  line.append(top);
  const detail = el("div", "amendDetail");
  line.append(detail);
  if (phase === "proposed") {
    detail.append(el("span", "", "Proposed by " + sender + " · Dec 15"));
    const actions = el("div", "amendActions");
    actions.append(button("Keep original", "decline"), button("Initial change", "initial", "approve"));
    detail.append(actions);
  } else if (declined) {
    detail.append(el("span", "", "You declined the " + price + " change on Dec 15."));
  } else {
    detail.append(el("span", "", done ? "Approved by you and " + sender + " · Dec 15" : "You initialled · Waiting for " + senderLabel));
    const ink = el("div", "ink");
    for (const name of done ? [signer, sender] : [signer]) {
      const mark = el("span", "", initials(name));
      mark.title = name;
      mark.setAttribute("aria-label", "Initials of " + name);
      ink.append(mark);
    }
    detail.append(ink);
  }
  totals.before(line);
  if (pending) {
    const preview = el("div", "forecast");
    preview.append(el("span", "", "Total if approved"), el("strong", "", revised));
    totals.append(preview);
    total.firstChild.textContent = "Signed total";
    const due = el("div", "forecast");
    due.append(el("span", "", "Balance if approved"), el("strong", "", remaining));
    balance.append(due);
  } else if (done) {
    total.firstChild.textContent = "Updated total";
    total.lastChild.textContent = revised;
    deposit.firstChild.firstChild.textContent = "Original deposit";
    balance.querySelector(".amount").textContent = remaining;
  }
}
