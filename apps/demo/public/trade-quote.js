// Keep the quote in the form. Only the edited flag needs to follow it through
// starter changes, extra rows and validation errors.
const form = document.querySelector("#trade-quote");
const edited = form.elements.namedItem("edited");
const warning = document.querySelector("[data-unsaved]");

function confirmExit(event) {
  event.preventDefault();
  event.returnValue = true;
}

function protectDraft() {
  edited.value = "1";
  warning.hidden = false;
  window.addEventListener("beforeunload", confirmExit);
}

form.addEventListener("input", protectDraft);
form.addEventListener("change", protectDraft);
// Reveal invalid fields before the browser focuses them, even inside a closed section.
form.addEventListener("invalid", event => {
  for (let node = event.target.parentElement; node && node !== form; node = node.parentElement) {
    if (node instanceof HTMLDetailsElement) node.open = true;
  }
}, true);
form.addEventListener("submit", () => window.removeEventListener("beforeunload", confirmExit));
window.addEventListener("pageshow", () => {
  if (edited.value === "1") protectDraft();
});
