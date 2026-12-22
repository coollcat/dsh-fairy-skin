// Fairy client patch: PC map interaction.
// Inserted into the vendored MapLibre asset at build time (the same build patch
// enables scroll zoom). `f` (the Map instance) and `e` (its container) come
// from the surrounding mountMap scope, so this snippet must stay inside XF.
//
// MapLibre's own ScaleControl is tree-shaken out of the asset bundle, so the
// scale bar is drawn here from the live zoom and latitude:
//   metersPerPx = 156543.03392 * cos(lat) / 2^zoom   (Web Mercator, 256px tiles)
// The bar picks a 1/2/5×10^n distance that fits ~72px and never wider than
// 140px, then labels it in m or km. It re-renders on every move/zoom event.
let fairyScale = document.createElement(`div`);
fairyScale.className = `fairy-map-scale`;
fairyScale.setAttribute(`aria-hidden`, `true`);
e.appendChild(fairyScale);
let fairyScaleWidth = ``;
let fairyScaleText = ``;
let fairyScaleTick = () => {
  let center = f.getCenter();
  let zoom = f.getZoom();
  let lat = Math.max(-85, Math.min(85, center.lat));
  let metersPerPx = 156543.03392 * Math.cos(lat * Math.PI / 180) / 2 ** zoom;
  let target = 72 * metersPerPx;
  let unit = target >= 1000 ? 1000 : 1;
  let raw = target / unit;
  let pow = 10 ** Math.floor(Math.log10(raw));
  let nice = [1, 2, 5, 10].find((n) => n * pow >= raw) ?? 10;
  let meters = nice * pow * unit;
  let width = Math.round(Math.min(140, meters / metersPerPx)) + `px`;
  if (width !== fairyScaleWidth) {
    fairyScale.style.width = width;
    fairyScaleWidth = width;
  }
  let text = meters >= 1000
    ? `${+(meters / 1000).toFixed(meters >= 10000 ? 0 : 1)} km`
    : `${Math.round(meters)} m`;
  if (text !== fairyScaleText) {
    fairyScale.textContent = text;
    fairyScaleText = text;
  }
};
f.on(`move`, fairyScaleTick);
fairyScaleTick();
