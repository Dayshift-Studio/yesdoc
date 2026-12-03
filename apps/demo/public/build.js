// YesDoc's own chat beside a draft: send without leaving the page. The
// agreement beside it redraws by itself (draft.js in its frame) as the
// assistant edits it. Without this script the form posts and the page reloads.

const box = document.querySelector("[data-build]");
const form = box?.querySelector("form.say");
if (box && form) {
  const list = box.querySelector("#said");
  const text = form.querySelector("textarea");
  const button = form.querySelector("button");
  const said = (role, words) => {
    const item = document.createElement("li");
    item.className = `said ${role.split(" ").map((one, i) => (i ? one : `by-${one}`)).join(" ")}`;
    const p = document.createElement("p");
    p.textContent = words;
    item.append(p);
    list.append(item);
    item.scrollIntoView({ block: "end", behavior: "smooth" });
    return item;
  };
  text.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const words = text.value.trim();
    if (!words || button.disabled) return;
    said("person", words);
    text.value = "";
    button.disabled = true;
    const thinking = said("assistant thinking", "Working on it…");
    try {
      const response = await fetch(form.action, { method: "POST", headers: { Accept: "application/json" }, body: new URLSearchParams({ text: words }) });
      const answer = await response.json().catch(() => ({ error: "Something went wrong. Try again." }));
      thinking.remove();
      said(answer.error ? "assistant error" : "assistant", answer.error ?? answer.reply);
      const propose = box.querySelector('form[action$="/propose"] button');
      if (propose && typeof answer.ready === "boolean") {
        propose.disabled = !answer.ready;
        propose.title = answer.ready ? "" : "Not complete yet";
      }
    } catch {
      thinking.remove();
      said("assistant error", "Couldn't reach YesDoc. Try again.");
    } finally {
      button.disabled = false;
      text.focus();
    }
  });
}
