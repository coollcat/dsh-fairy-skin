// Fairy client patch: image.svg / image.html support.
// Inserted into the vendored GenUI client bundle at build time. All free
// identifiers (Qo, up, O, J, Y, _, X) come from the surrounding bundle scope.
function fairyHtmlDoc(e) {
  let t = String(e).slice(0, X.maxCode);
  return t
    .replace(/<\s*(script|style|link|meta|base|iframe|object|embed|form)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ``)
    .replace(/<\s*(script|style|link|meta|base|iframe|object|embed|form)\b[^>]*\/?>/gi, ``)
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, ``)
    .replace(/javascript\s*:/gi, ``);
}
function fairyImageAuto({ node: e }) {
  if (typeof e.svg === `string`) return (0, _.jsxs)(`figure`, { className: O.media, children: [
    (0, _.jsx)(Qo, { node: { type: `svg`, code: e.svg, ...e.alt === void 0 ? {} : { title: e.alt } } }),
    e.caption !== void 0 && (0, _.jsx)(`figcaption`, { className: O.mediaCaption, children: J(e.caption) }),
  ] });
  if (typeof e.html === `string`) return (0, _.jsxs)(`figure`, { className: O.media, children: [
    e.alt !== void 0 && (0, _.jsx)(`figcaption`, { className: O.mediaLabel, children: J(e.alt) }),
    (0, _.jsx)(`iframe`, { title: e.alt ?? Y(`block.image`), sandbox: ``, srcDoc: fairyHtmlDoc(e.html), loading: `lazy`, referrerPolicy: `no-referrer`, style: { display: `block`, width: `100%`, minHeight: 240, border: 0 } }),
    e.caption !== void 0 && (0, _.jsx)(`figcaption`, { className: O.mediaCaption, children: J(e.caption) }),
  ] });
  return (0, _.jsx)(up, { node: e });
}
