// Compare two capture directories produced by tools/visual-baseline.mjs.
//
//   node tools/visual-compare.mjs baseline after
//   node tools/visual-compare.mjs            # visual-baseline/ vs visual-after/
//
// Geometry: every width x surface x node, rect within 0.6px and the computed
// properties identical. Pixel: card/w screenshots (plus the 393 hostile shot)
// are diffed and written as diff-<name>.png into the after directory.
// <after>/compare.json holds both reports; this script never edits either
// capture directory's measure.json or screenshots.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// Local machine path, see tools/visual-baseline.mjs.
const requireLocal = createRequire('/home/ubuntu/.npm-global/lib/node_modules/@playwright/mcp/package.json');
const { chromium } = requireLocal('playwright');

const beforeDir = process.argv[2] || 'visual-baseline';
const afterDir = process.argv[3] || 'visual-after';
const chromePath = process.env.CHROME_PATH || '/opt/google/chrome/chrome';

for (const dir of [beforeDir, afterDir]) {
  if (!fs.existsSync(path.join(dir, 'measure.json'))) {
    console.error(`[visual-compare] missing ${path.join(dir, 'measure.json')} - run tools/visual-baseline.mjs first`);
    process.exit(1);
  }
}

const before = JSON.parse(fs.readFileSync(path.join(beforeDir, 'measure.json'), 'utf8'));
const after = JSON.parse(fs.readFileSync(path.join(afterDir, 'measure.json'), 'utf8'));
const widths = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  .sort((a, b) => Number(a) - Number(b));

const RECT_KEYS = ['x', 'y', 'w', 'h'];
const STYLE_KEYS = ['display', 'gap', 'pad', 'margin', 'radius', 'border', 'bg', 'font', 'box'];
const report = { geometry: [], a11y: [], errors: [], pixel: [] };

for (const w of widths) {
  const b = before[w];
  const a = after[w];
  if (!b || !a) {
    report.geometry.push({ w, missing: true, before: Boolean(b), after: Boolean(a) });
    continue;
  }
  for (const surface of ['clean', 'hostile', 'compactSync']) {
    if (!b[surface] || !a[surface]) {
      if (Boolean(b[surface]) !== Boolean(a[surface])) {
        report.geometry.push({ w, surface, missing: true, before: Boolean(b[surface]), after: Boolean(a[surface]) });
      }
      continue;
    }
    for (const node of Object.keys(b[surface].nodes || {})) {
      const bn = b[surface].nodes[node];
      const an = (a[surface].nodes || {})[node];
      if (!bn || !an) {
        if (Boolean(bn) !== Boolean(an)) report.geometry.push({ w, surface, node, missing: true, before: Boolean(bn), after: Boolean(an) });
        continue;
      }
      for (const k of RECT_KEYS) {
        if (Math.abs(bn[k] - an[k]) > 0.6) report.geometry.push({ w, surface, node, key: k, before: bn[k], after: an[k] });
      }
      for (const k of STYLE_KEYS) {
        if (bn[k] !== an[k]) report.geometry.push({ w, surface, node, key: k, before: bn[k], after: an[k] });
      }
    }
    if (surface === 'clean' && b.clean.tokens) {
      for (const k of Object.keys(b.clean.tokens)) {
        if (b.clean.tokens[k] !== (a.clean.tokens || {})[k]) {
          report.geometry.push({ w, surface, key: 'token:' + k, before: b.clean.tokens[k], after: (a.clean.tokens || {})[k] });
        }
      }
    }
  }
  const a11yBefore = b.clean && b.clean.a11y;
  const a11yAfter = a.clean && a.clean.a11y;
  report.a11y.push({ w, same: JSON.stringify(a11yBefore) === JSON.stringify(a11yAfter), before: a11yBefore, after: a11yAfter });
  if ((b.errors || []).length || (a.errors || []).length) {
    report.errors.push({ w, before: b.errors || [], after: a.errors || [] });
  }
}

// Pixel diff. Screenshots are decoded in the browser (canvas), which keeps the
// repo free of image libraries; only the numbers and the diff images leave.
const browser = await chromium.launch({ headless: true, executablePath: chromePath });
const page = await browser.newPage();
const pairs = [];
for (const w of widths) {
  pairs.push('card-' + w + '.png', 'w-' + w + '.png');
}
pairs.push('hostile-393.png');
for (const name of pairs) {
  const p1 = path.join(beforeDir, name);
  const p2 = path.join(afterDir, name);
  if (!fs.existsSync(p1) || !fs.existsSync(p2)) continue;
  const b64a = fs.readFileSync(p1).toString('base64');
  const b64b = fs.readFileSync(p2).toString('base64');
  const res = await page.evaluate(async ({ a, b }) => {
    const load = async (s) => {
      const i = new Image();
      i.src = 'data:image/png;base64,' + s;
      await i.decode();
      return i;
    };
    const ia = await load(a);
    const ib = await load(b);
    if (ia.naturalWidth !== ib.naturalWidth || ia.naturalHeight !== ib.naturalHeight) {
      return { sizeMismatch: true, wa: ia.naturalWidth, ha: ia.naturalHeight, wb: ib.naturalWidth, hb: ib.naturalHeight };
    }
    const make = (img) => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const x = c.getContext('2d');
      x.drawImage(img, 0, 0);
      return x.getImageData(0, 0, c.width, c.height);
    };
    const da = make(ia);
    const db = make(ib);
    let diff = 0;
    let hard = 0;
    const out = document.createElement('canvas');
    out.width = da.width;
    out.height = da.height;
    const octx = out.getContext('2d');
    const img = octx.createImageData(da.width, da.height);
    for (let i = 0; i < da.data.length; i += 4) {
      const d = Math.abs(da.data[i] - db.data[i]) + Math.abs(da.data[i + 1] - db.data[i + 1]) + Math.abs(da.data[i + 2] - db.data[i + 2]);
      if (d > 12) {
        diff++;
        img.data[i] = 255;
        img.data[i + 1] = 0;
        img.data[i + 2] = 0;
        img.data[i + 3] = 255;
      } else {
        img.data[i] = db.data[i];
        img.data[i + 1] = db.data[i + 1];
        img.data[i + 2] = db.data[i + 2];
        img.data[i + 3] = 90;
      }
      if (d > 90) hard++;
    }
    octx.putImageData(img, 0, 0);
    return {
      imgW: da.width,
      imgH: da.height,
      diffRatio: +(diff / (da.width * da.height) * 100).toFixed(3),
      hardRatio: +(hard / (da.width * da.height) * 100).toFixed(3),
      url: out.toDataURL('image/png'),
    };
  }, { a: b64a, b: b64b });
  if (res.url) {
    fs.writeFileSync(path.join(afterDir, 'diff-' + name), Buffer.from(res.url.split(',')[1], 'base64'));
    delete res.url;
  }
  report.pixel.push({ name, ...res });
}
await browser.close();

fs.writeFileSync(path.join(afterDir, 'compare.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  geometryDiffs: report.geometry.length,
  a11yDiffs: report.a11y.filter((r) => !r.same).length,
  errorWidths: report.errors.map((r) => r.w),
  pixel: report.pixel.filter((p) => p.sizeMismatch || p.diffRatio > 0),
  written: path.join(afterDir, 'compare.json'),
}, null, 2));
