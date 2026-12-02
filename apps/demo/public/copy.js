// The "Copy the prompt" button on a guide.
const copy = document.querySelector("[data-copy]");
const prompt = document.querySelector("[data-prompt]");
copy?.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(prompt.textContent);
    copy.textContent = "Copied";
  } catch {
    // No clipboard here: select the words so they can be copied by hand.
    getSelection().selectAllChildren(prompt);
    copy.textContent = "Selected: now copy";
  }
  setTimeout(() => (copy.textContent = "Copy the prompt"), 2500);
});
