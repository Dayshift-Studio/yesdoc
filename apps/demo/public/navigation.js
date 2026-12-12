// Native disclosures and plain links work without scripting, including on phones.
const menus = document.querySelectorAll(".siteNav details");
function dismiss(event) {
  for (const menu of menus) {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  }
}
document.addEventListener("click", dismiss);
document.addEventListener("focusin", dismiss);
for (const menu of menus) {
  menu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !menu.open) return;
    event.preventDefault();
    menu.open = false;
    menu.querySelector("summary").focus();
  });
  menu.addEventListener("click", (event) => {
    if (event.target.closest("a")) menu.open = false;
  });
}
