// YesDoc's own chat beside a draft: send without leaving the page. The
// agreement beside it redraws by itself (draft.js in its frame) as the
// assistant edits it, mid-answer. Without this script the form posts and the
// page reloads.

const box = document.querySelector("[data-build]");
const form = box?.querySelector("form.composer");
if (box && form) {
  const list = box.querySelector("#said");
  const scroll = box.querySelector("#scroll");
  const text = form.querySelector("textarea");
  const button = form.querySelector("button");
  const down = () => scroll.scrollTo({ top: scroll.scrollHeight, behavior: "smooth" });
  const said = (cls, words) => {
    const item = document.createElement("li");
    item.className = `msg ${cls}`;
    const p = document.createElement("p");
    p.textContent = words;
    item.append(p);
    list.append(item);
    down();
    return item;
  };
  const grow = () => {
    text.style.height = "auto";
    text.style.height = `${Math.min(text.scrollHeight, 180)}px`;
  };
  scroll.scrollTop = scroll.scrollHeight;
  text.addEventListener("input", grow);
  text.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  for (const starter of box.querySelectorAll(".starter"))
    starter.addEventListener("click", () => {
      text.value = starter.textContent;
      form.requestSubmit();
    });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const words = text.value.trim();
    if (!words || button.disabled) return;
    box.querySelector("#hello")?.remove();
    box.querySelector(".msg-error")?.remove();
    said("mine", words);
    text.value = "";
    grow();
    button.disabled = true;
    const thinking = said("theirs thinking", "");
    thinking.querySelector("p").innerHTML = '<span class="dots" aria-label="Working"><i></i><i></i><i></i></span>';
    try {
      const response = await fetch(form.action, { method: "POST", headers: { Accept: "application/json" }, body: new URLSearchParams({ text: words }) });
      const answer = await response.json().catch(() => ({ error: "Something went wrong. Try again." }));
      thinking.remove();
      if (answer.error) said("theirs failed", answer.error);
      else said("theirs", answer.reply);
      if (typeof answer.title === "string" && answer.title) {
        box.querySelector("#title").textContent = answer.title;
        document.title = `${answer.title} (draft) · yesdoc`;
      }
      const state = box.querySelector("#state");
      const propose = box.querySelector("#propose");
      if (state && typeof answer.ready === "boolean") {
        state.textContent = answer.ready ? "Ready to propose" : `${answer.left} ${answer.left === 1 ? "thing" : "things"} to settle`;
        state.classList.toggle("ready", answer.ready);
        if (propose) propose.disabled = !answer.ready;
      }
    } catch {
      thinking.remove();
      said("theirs failed", "Couldn't reach YesDoc. Check your connection and try again.");
    } finally {
      button.disabled = false;
      text.focus();
    }
  });
}
