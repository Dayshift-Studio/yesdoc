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
form.addEventListener("submit", () => window.removeEventListener("beforeunload", confirmExit));
window.addEventListener("pageshow", () => {
  if (edited.value === "1") protectDraft();
});
