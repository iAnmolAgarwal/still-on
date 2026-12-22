// Runs before anything is drawn and gives the page its colour, so Jira's white never shows through while the rest is loading.
// Forge refuses scripts and styles inside the page, so this is a file of its own. src/look/dash/Look.tsx writes the choice.
{
  let light = false;
  try { light = localStorage.getItem('still-on:look') === 'light'; } catch { /* A browser that keeps nothing shows black. */ }
  if (light) {
    document.documentElement.dataset.look = 'light';
    document.querySelector('meta[name=color-scheme]').content = 'light';
  }
  document.documentElement.style.backgroundColor = light ? '#f7f3ec' : '#060607';
}
