// The "Copy the prompt" button on a guide.
const copy = document.querySelector("[data-copy]");
const prompt = document.querySelector("[data-prompt]");
let reset = 0;
copy?.addEventListener("click", async () => {
  clearTimeout(reset);
  try {
    await navigator.clipboard.writeText(prompt.textContent);
    copy.textContent = "Copied";
  } catch {
    // No clipboard here: select the words so they can be copied by hand.
    getSelection().selectAllChildren(prompt);
    copy.textContent = "Selected: now copy";
  }
  reset = setTimeout(() => (copy.textContent = "Copy the prompt"), 2500);
});
