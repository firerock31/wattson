const shapes = {
  bolt: '<path d="m13.7 2-9 12h6.6L10 22l9-13h-6.5z"/>',
  tire: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="m5 8 2 1m4-6 .5 2.5M18 5l-1 2M21 12l-2 .5M16.8 19.7l-1-2M9 20.5l.6-2.2M4 16l2-1"/>',
  navigation: '<path d="m20 3-7.4 17.6-2.3-8.1L3 10z"/>',
  activity: '<path d="M2 13h4l3-7 4 13 3-9 2 3h4"/>',
  signal: '<path d="M3.5 19v-3m5.5 3v-6m5.5 6V9m5.5 10V5"/>',
  camera:
    '<path d="m4 8 3 0 2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  reset: '<path d="M4 10a8 8 0 1 1 0 5M4 4v6h6"/>',
  gauge: '<path d="M3 18a9 9 0 1 1 18 0H3zM12 15l4-5M5 13h2M12 7v2"/>',
  battery:
    '<rect x="2" y="7" width="17" height="10" rx="2"/><path d="M21 10v4M5 10v4m3-4v4m3-4v4"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
};
function icon(key) {
  return (
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    (shapes[key] || "") +
    "</svg>"
  );
}
export function applyIcons(root = document) {
  root.querySelectorAll("i[data-icon]").forEach((el) => {
    el.innerHTML = icon(el.dataset.icon);
  });
}
