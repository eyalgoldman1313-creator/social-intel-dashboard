// Static site generator: data/data.json -> dist/*.html  (zero dependencies)
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { mdToHtml } from './md.mjs';
import { fixLinks } from './fix-external-links.mjs';
import { makeRenderer, loadJson, loadDriveLinks, rankTop10, nicheIds } from './creatives.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
function loadMailerSort() {
  const sandbox = {};
  sandbox.window = sandbox;
  vm.runInNewContext(readFileSync(join(root, 'public/mailer-sort.js'), 'utf8'), sandbox);
  return sandbox.MailerSort;
}
const MailerSort = loadMailerSort();
function loadCommerceEvents() {
  const sandbox = {};
  sandbox.window = sandbox;
  vm.runInNewContext(readFileSync(join(root, 'public/events.js'), 'utf8'), sandbox);
  return sandbox.CommerceEvents;
}
const CommerceEvents = loadCommerceEvents();
const data = JSON.parse(readFileSync(join(root, 'data/data.json'), 'utf8'));
const commerceEvents = JSON.parse(readFileSync(join(root, 'data/events.json'), 'utf8'));
{
  const eventErrors = CommerceEvents.validate(commerceEvents);
  if (eventErrors.length) {
    console.error(eventErrors.join('\n'));
    process.exit(1);
  }
}
const creatives = loadJson(root, 'data/creatives.json', { items: [] });
{ // one card per ad: drop items whose id is another item's alias (or a repeated id)
  const seen = new Set(), alias = new Set(creatives.items.flatMap((i) => (i.alias_ids || []).map((a) => `${i.source}:${a}`)));
  const before = creatives.items.length;
  creatives.items = creatives.items.filter((i) => { const k = i.library_id ? `${i.source}:${i.library_id}` : i.id; if (seen.has(k) || (i.library_id && alias.has(k))) return false; seen.add(k); return true; });
  if (creatives.items.length !== before) console.warn(`! creatives: ${before - creatives.items.length} duplicate/alias card(s) dropped`);
}
const specs = loadJson(root, 'data/specs.json', { items: {}, mailers: [] });
const top10 = loadJson(root, 'data/top10.json', { weeks: {} });
const { siteDates, fmtIL, fmtILTime } = await import('./dates.mjs');
const orgItems = creatives.items.filter((i) => i.source === 'organic');
const igPosts = orgItems.filter((i) => i.plat === 'instagram').length, fbPosts = orgItems.filter((i) => i.plat === 'facebook').length;
const igProfiles = Object.values(data.scans[data.scans.length - 1].organic?.brandStats || {}).filter((b) => b.igFollowers).length;
const SD = siteDates({ root, data, creatives, top10 });
const UPDATED = fmtIL(SD.updated), BUILT = `${fmtIL(SD.built)} ${fmtILTime(SD.built)}`;
console.log(`dates: updated ${UPDATED} (from ${SD.updatedSrc}), built ${BUILT} Israel time`);
{ const { checkDates } = await import('./check-dates.mjs'); for (const w of checkDates({ root, data, sd: SD })) console.warn('! dates: ' + w); }
const driveLinks = loadDriveLinks(root);
{ // image health: never let cards go blank silently. The checker landed in build.mjs before its module.
  const checker = join(root, 'scripts/check-images.mjs');
  if (existsSync(checker)) {
    const { checkImages } = await import('./check-images.mjs');
    for (const [tab, o] of Object.entries(checkImages(root))) {
      if (o.missing.length + o.remote.length + o.broken.length)
        console.warn(`! images[${tab}]: ${o.missing.length} missing, ${o.remote.length} remote/expiring, ${o.broken.length} broken of ${o.total} – run scripts/fetch-ad-images.mjs`);
      if (o.blank && o.blank.length) console.warn(`! images[${tab}]: ${o.blank.length} blank (<1KB or height ≤ 40px) – warning only`);
    }
  }
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(root, 'public'), dist, { recursive: true });
// insights pages: data/insights/*.md -> dist/insights/<name>.html (styled like the dashboard)
{
  const idir = join(root, 'data/insights');
  if (existsSync(idir)) {
    mkdirSync(join(dist, 'insights'), { recursive: true });
    for (const f of readdirSync(idir).filter((f) => f.endsWith('.md'))) {
      const body = mdToHtml(readFileSync(join(idir, f), 'utf8'));
      writeFileSync(join(dist, 'insights', f.replace(/\.md$/, '.html')), `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>תובנות רוחב — מתחרי נישה</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;600;700;800&display=swap"><link rel="stylesheet" href="/style.css"></head><body>
<div class="ins-bar"><a href="/#top10">→ חזרה ל-Top 10 — מתחרים בנישה</a><a href="/#creatives">קריאייטיבים</a></div>
<main class="ins-page"><section class="panel"><div class="panel-head"><h2>תובנות רוחב — מתחרי נישה</h2></div>
<div class="callout"><b>מגבלת נתונים:</b> אין נתוני הוצאה או מעורבות (לייקים/תקציב) למודעות Meta בישראל. ״מה עובד״ מוסק מוותק הריצה, ממספר הגרסאות ומהניתוח בלבד. התוכן תורגם לעברית מדוח מאפיין המודעות, ללא הוספה או השמטה של עובדות.</div>
<article class="ins-md" dir="rtl">${body}</article></section></main></body></html>`);
    }
  }
}
// spec pages: copy specs/*.html to dist/specs/, injecting a small back-to-dashboard bar (content untouched)
{
  const sd = join(root, 'specs');
  if (existsSync(sd)) {
    mkdirSync(join(dist, 'specs'), { recursive: true });
    const bar = '<div style="position:sticky;top:0;z-index:9999;background:#0f172a;color:#fff;font:600 14px Heebo,Arial,sans-serif;padding:8px 16px;display:flex;gap:16px;align-items:center;direction:rtl"><a href="/#creatives" style="color:#fff;text-decoration:none">→ חזרה ללוח המודיעין</a><a href="/#mailers" style="color:#cbd5e1;text-decoration:none">מיילרים</a><span style="opacity:.6;font-weight:400">דף אפיון</span></div>';
    for (const f of readdirSync(sd).filter((f) => f.endsWith('.html'))) {
      let h = readFileSync(join(sd, f), 'utf8');
      h = /<body[^>]*>/i.test(h) ? h.replace(/<body[^>]*>/i, (m) => m + bar) : bar + h;
      if (!/name="robots"/.test(h)) h = h.replace(/<head[^>]*>/i, (m) => m + '<meta name="robots" content="noindex, nofollow">');
      writeFileSync(join(dist, 'specs', f), h);
      // unmodified copy (no header bar) of the same doc, used to sync the bots' Drive copies
      mkdirSync(join(dist, 'specs', 'raw'), { recursive: true }); writeFileSync(join(dist, 'specs', 'raw', f), readFileSync(join(sd, f)));
    }
  }
}

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (n) => Number(n).toLocaleString('en-US');
const brandById = Object.fromEntries(data.brands.map((b) => [b.id, b]));
const docUrl = (id) => id ? `https://docs.google.com/document/d/${id}/edit` : '';
const PLAT = data.platforms;
const GROUP_LABEL = { niche: 'נישה', reference: 'רפרנס' };
const PLATFORM_LABEL = { meta: 'Meta', tiktok: 'TikTok', google: 'Google', organic: 'אורגני', instagram: 'Instagram', general: 'כללי' };

const chip = (p) => `<span class="chip plat-${esc(p)}">${esc(PLATFORM_LABEL[p] || p)}</span>`;
const srcTag = (p, text) => `<span class="src plat-${esc(p)}-t">מקור: ${esc(text || PLAT[p]?.source || p)}</span>`;
const bdi = (s) => `<bdi>${esc(s)}</bdi>`;
const brandName = (id) => esc(brandById[id]?.name || id);
const groupBadge = (g) => `<span class="badge g-${g}">${GROUP_LABEL[g]}</span>`;
// per-brand platform report: Drive id -> link; explicit null slot -> visible 'not created yet' placeholder; absent -> hidden
const brandDoc = (docs, p, text) => docs && Object.prototype.hasOwnProperty.call(docs, p) && !docs[p] ? `<span class="doclink pending" title="הדוח עדיין לא נוצר – הקישור יתווסף כשיהיה זמין">${esc(text)} · דוח טרם נוצר</span>` : link(docUrl(docs?.[p]), text);
const link = (href, text) => !href ? '' : `<a class="doclink" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text)} ↗</a>`;
const fullDoc = (id, text = 'למסמך המלא') => link(docUrl(id), text);

// horizontal bar chart (RTL: bars grow from the right edge)
function bars({ items, max, unit = '', title, source, note }) {
  const m = max ?? Math.max(...items.map((i) => i.value), 1);
  const rows = items.map((i) => {
    const pct = Math.max(0.8, (i.value / m) * 100);
    const g = i.group || 'niche';
    return `<div class="bar-row"><div class="bar-label">${i.label}</div>
      <div class="bar-track"><div class="bar-fill g-${g}" style="width:${pct.toFixed(1)}%"></div></div>
      <div class="bar-val" dir="ltr">${esc(i.display ?? num(i.value))}${unit ? `<small>${esc(unit)}</small>` : ''}${i.delta ? ` <em class="delta">${esc(i.delta)}</em>` : ''}</div></div>`;
  }).join('');
  return `<figure class="chart">${title ? `<figcaption><b>${esc(title)}</b>${source || ''}</figcaption>` : ''}
    <div class="bars">${rows}</div>${note ? `<p class="fine">${note}</p>` : ''}</figure>`;
}

function legend() {
  return `<div class="legend"><span><i class="dot g-niche"></i>נישה (משקל גבוה)</span><span><i class="dot g-reference"></i>רפרנס (משקל נמוך)</span></div>`;
}

function stack({ title, source, segments, total, note }) {
  const t = total ?? segments.reduce((a, s) => a + s.value, 0);
  const segs = segments.map((s, k) => `<div class="seg s${k}" style="width:${((s.value / t) * 100).toFixed(2)}%" title="${esc(s.label)}: ${s.value}"><span dir="ltr">${s.value}</span></div>`).join('');
  const leg = segments.map((s, k) => `<span><i class="dot s${k}"></i>${esc(s.label)} <b dir="ltr">${s.value}</b> <small dir="ltr">(${Math.round((s.value / t) * 100)}%)</small></span>`).join('');
  return `<figure class="chart"><figcaption><b>${esc(title)}</b>${source || ''}</figcaption><div class="stack">${segs}</div><div class="legend">${leg}</div>${note ? `<p class="fine">${note}</p>` : ''}</figure>`;
}

function section(id, title, inner, { docs = '' } = {}) {
  return `<section class="panel" id="${id}" data-tab="${id}"><div class="panel-head"><h2>${title}</h2><div class="panel-docs">${docs}</div></div>${inner}</section>`;
}

const notesList = (arr) => `<ul class="notes">${arr.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`;

// ---------- renderers ----------
function render(scan, prev, { isLatest, scans }) {
  const D = scan.drive;
  const allBrands = data.brands.filter((b) => scan.brandCards?.[b.id]);
  // brands without stats in this scan (e.g. added after it) are excluded from stats panels but still get a competitor card
  const brands = data.brands.filter((b) => scan.meta?.brandStats?.[b.id]);
  const niche = brands.filter((b) => b.group === 'niche');
  const ref = brands.filter((b) => b.group === 'reference');
  const delta = (platform, id, key) => {
    const a = scan[platform]?.brandStats?.[id]?.[key];
    const b = prev?.[platform]?.brandStats?.[id]?.[key];
    if (a == null || b == null || a === b) return undefined;
    return (a - b > 0 ? '+' : '') + num(a - b) + ' מהסריקה הקודמת';
  };

  // ----- header & exec summary -----
  // Countdown text is filled in the browser from data/events.json (Asia/Jerusalem, rolling 120 days).
  const eventBoard = CommerceEvents.renderBoard(commerceEvents, CommerceEvents.israelToday(new Date()), { featured: 3 });

  const takeaways = scan.summary.takeaways.map((t, i) => `<li class="take"><span class="take-n">${i + 1}</span><div>${chip(t.platform)}<p>${esc(t.text)}</p></div></li>`).join('');
  const actions = scan.summary.actions.map((a) => `<li class="act"><span class="act-n">${a.rank}</span><div><h4>${esc(a.title)}</h4><p><b>למה:</b> ${esc(a.why)}</p><div class="tags"><span class="tag pr-${esc(a.priority)}">עדיפות: ${esc(a.priority)}</span><span class="tag">מאמץ: ${esc(a.effort)}</span>${a.platforms.map(chip).join('')}</div></div></li>`).join('');

  const scanSwitch = scans.length > 1
    ? `<nav class="scans" aria-label="סריקות">${scans.map((s) => `<a href="${s.id === scans[scans.length - 1].id ? '/' : `/archive/${s.id}/`}"${s.id === scan.id ? ' aria-current="page"' : ''}>${esc(s.date)}</a>`).join('')}</nav>` : '';

  const header = `<header class="top">
    <div class="top-in">
      <div><p class="eyebrow">${esc(data.site.subtitle)}</p><h1>${esc(data.site.title)}</h1>
      <p class="updated"><span class="live"></span> ${isLatest ? `עודכן לאחרונה: <b data-updated>${esc(UPDATED)}</b> / ${esc(SD.label)}<span class="upd-src" title="נבנה ${esc(BUILT)} (שעון ישראל) · סריקת בסיס ${esc(scan.date)}"></span>` : `סריקה מ-<b>${esc(scan.date)}</b> · <b>ארכיון</b>`} <a class="info-i" href="#limits" title="מגבלות וכיסוי" aria-label="מגבלות וכיסוי">i</a></p>
      ${scanSwitch}</div>
      <div class="event-board" data-event-board>${eventBoard}</div>
    </div></header>`;

  const summary = `<section class="summary" id="status" aria-labelledby="status-h">
    <div class="summary-in"><h2 id="status-h">תמונת מצב</h2>
    <div class="summary-grid"><div><h3>7 מסקנות מרכזיות</h3><ol class="takes">${takeaways}</ol></div>
    <div><h3>5 פעולות מומלצות לפי עדיפות</h3><ol class="acts">${actions}</ol></div></div>
    <p class="fine">המלצות = הסקה על בסיס תצפיות בדוחות, לא תוצאות שנמדדו. ${esc(SD.label)} (סריקת בסיס ${esc(scan.date)}); ראו <a href="#limits">״מגבלות וכיסוי״</a>.</p></div></section>`;

  // ----- overview -----
  const nicheMeta = niche.map((b) => scan.meta.brandStats[b.id]);
  const advertisersMeta = nicheMeta.filter((m) => m.active || m.results > 0).length;
  const kpi = (n, t, s) => `<div class="kpi"><div class="kpi-n" dir="ltr">${n}</div><div class="kpi-t">${t}</div>${s ? `<div class="kpi-s">${s}</div>` : ''}</div>`;
  const mostRes = niche.filter((b) => !scan.meta.brandStats[b.id].inflated).reduce((a, b) => (scan.meta.brandStats[b.id].results > scan.meta.brandStats[a.id].results ? b : a));
  const longest = [...niche].reduce((a, b) => ((scan.meta.brandStats[b.id].longestDays || 0) > (scan.meta.brandStats[a.id].longestDays || 0) ? b : a));
  const topTik = brands.filter((b) => !scan.tiktok.brandStats[b.id].none).reduce((a, b) => (scan.tiktok.brandStats[b.id].topViews > scan.tiktok.brandStats[a.id].topViews ? b : a));
  const topFb = brands.filter((b) => scan.organic.brandStats[b.id]?.fbFollowers).reduce((a, b) => (scan.organic.brandStats[b.id].fbFollowers > scan.organic.brandStats[a.id].fbFollowers ? b : a));
  const ncv = scan.meta.nicheCreatives;
  const kpis = `<div class="kpis">
    ${kpi(String(brands.length), 'אתרים בסריקה', `${niche.length} נישה · ${ref.length} רפרנס`)}
    ${kpi(`${advertisersMeta}/${niche.length}`, 'מתחרי נישה מפרסמים ב-Meta', 'בכל השפות, סריקת בסיס ' + scan.date)}
    ${kpi('~' + num(scan.meta.brandStats[mostRes.id].results), `תוצאות Meta של ${mostRes.name}`, 'התאמת טקסט, לא ספירת מודעות')}
    ${kpi('~' + scan.meta.brandStats[longest.id].longestDays, 'ימי ריצה – המודעה הוותיקה בנישה', `${longest.name}, Meta`)}
    ${kpi(`${ncv.image} / ${ncv.video}`, `תמונה·קרוסלה / וידאו (מתוך ${ncv.total})`, `~${Math.round((ncv.image / ncv.total) * 100)}% / ~${Math.round((ncv.video / ncv.total) * 100)}%`)}
    ${kpi(num(scan.google.nicheCoverage.total), 'מודעות גוגל באתרי הנישה', `מתועדות ${scan.google.nicheCoverage.documented} (~${scan.google.nicheCoverage.documentedPct}%)`)}
    ${kpi(scan.tiktok.brandStats[topTik.id].topViewsLabel, 'צפיות בפוסט המוביל ב-TikTok', `${topTik.name} · אורגני`)}
    ${kpi(Math.round(scan.organic.brandStats[topFb.id].fbFollowers / 1000) + 'K', `עוקבי פייסבוק ${topFb.name}`, 'הגדול בנישה')}
  </div>`;

  const cell = (v, cls = '') => `<td class="${cls}" dir="ltr">${v}</td>`;
  const matrixRows = brands.map((b) => {
    const m = scan.meta.brandStats[b.id] || {};
    const t = scan.tiktok.brandStats[b.id] || {};
    const g = scan.google.brandStats[b.id] || {};
    const o = scan.organic.brandStats[b.id] || {};
    return `<tr class="grp-${b.group}"><th scope="row">${bdi(b.name)} ${groupBadge(b.group)}</th>
      ${cell(m.resultsLabel || (m.results > 0 ? '~' + num(m.results) : '0'), m.results || m.resultsLabel ? '' : 'zero')}
      ${cell(t.noProfile ? 'אין פרופיל' : t.none ? '—' : num(t.followers), t.none ? 'zero' : '')}
      ${cell(g.notFound ? 'לא נמצא' : g.total ? (g.approx ? '~' : '') + num(g.total) : '0', g.total ? '' : 'zero')}
      ${cell(o.fbFollowers ? num(o.fbFollowers) : o.fbUnavailable ? 'לא זמין' : o.fbNotFound ? 'לא נמצא' : '—', o.fbFollowers ? '' : 'zero')}
      ${cell(o.igFollowers ? num(o.igFollowers) : 'אין פרופיל', o.igFollowers ? '' : 'zero')}</tr>`;
  }).join('');
  const matrix = `<div class="tablewrap"><table class="matrix"><caption>מטריצת נוכחות – מספר מודעות ועוקבים לכל מתחרה ופלטפורמה ${srcTag('general', 'דוחות ההשוואה בדרייב')}</caption>
    <thead><tr><th>מתחרה</th><th>Meta<small>תוצאות מודעות</small></th><th>TikTok<small>עוקבים (אורגני)</small></th><th>Google<small>מודעות</small></th><th>פייסבוק<small>עוקבים</small></th><th>Instagram<small>עוקבים · 12.10.2026</small></th></tr></thead><tbody>${matrixRows}</tbody></table></div>`;

  const overviewDocs = `<div class="doc-grid">
    ${['meta', 'tiktok', 'google', 'organic'].map((p) => `<div class="doc-card">${chip(p)}<div>${fullDoc(D.comparative[p], 'דוח השוואתי')}${link(D.folders[p], 'תיקייה')}</div></div>`).join('')}
  </div>`;

  const overview = section('overview', 'סקירה כללית', `${summary}${kpis}${matrix}
    <h3>מה בסריקה</h3>
    <ul class="notes"><li>${data.brands.filter((b) => b.group === 'niche').length} אתרי נישה (משקל גבוה מאוד) ו-${data.brands.filter((b) => b.group === 'reference').length} אתרי רפרנס מחוץ לנישה (משקל נמוך – טרנדים, מבצעים עונתיים, פורמטים).</li>
    <li>4 פלטפורמות נותחו: Meta (מודעות), TikTok (אורגני בלבד), Google (שקיפות מודעות), נראות אורגנית (אינסטגרם, פייסבוק, YouTube, פיד אינסטגרם מוטמע).</li>
    <li>היקף: מודעות ותוכן נותחו בכל שפה ובכל מדינה (לא רק עברית) – בתוקף מ-${esc(scan.date)}.</li>
    <li>אינסטגרם ופייסבוק: מחוברים. נותחו ${igProfiles} פרופילי אינסטגרם (12.10.2026); בגלריה ${igPosts} פוסטי אינסטגרם ו-${fbPosts} פוסטי פייסבוק.</li></ul>
    <h3>הדוחות המלאים בדרייב</h3>${overviewDocs}`);

  // ----- creatives-first panels -----
  const CR = makeRenderer({ esc, brandName, section, specs: specs.items || {}, driveLinks });
  const mailers = specs.mailers || [];
  const NICHE_MAILER = ['by harmony', 'goom', 'ecosupp', 'mycolivia', 'mayven', 'fill it', 'mycospring', 'wonders teva', 'tevakid'];
  const mailerCard = (m) => {
    const niche = NICHE_MAILER.includes(String(m.brand).toLowerCase());
    const ind = [['🎁', 'הצעה', m.offer], ['🪝', 'הוק', m.hook], ['👆', 'CTA', m.cta]].filter((x) => x[2]);
    // data-* is the raw field (client parses DD.MM.YYYY and decimal scores). Visible tags stay the fallback.
    const brandAttr = esc(String(m.brand ?? '').trim());
    const scoreAttr = esc(m.score == null ? '' : String(m.score).trim());
    const dateAttr = esc(m.date == null ? '' : String(m.date).trim());
    return `<a class="mailer-card" href="/specs/${esc(m.file.replace(/\.html$/, ''))}" target="_blank" rel="noopener" data-brand="${brandAttr}" data-score="${scoreAttr}" data-date="${dateAttr}">${m.img ? `<div class="ml-thumb"><img src="${esc(m.img)}" alt="צילום ראש המייל: ${esc(m.title)}" loading="lazy" width="600" height="720"></div>` : ''}<div class="ml-body"><div class="ml-tags"><span class="brand-tag ${niche ? 'bt-niche' : 'bt-ref'}">${esc(m.brand)}</span>${m.score ? `<span class="ml-score"><bdi dir="ltr">${esc(m.score)}/10</bdi></span>` : ''}${m.date ? `<span class="ml-date"><bdi dir="ltr">${esc(m.date)}</bdi></span>` : ''}</div><h3>${esc(m.title)}</h3>${ind.length ? `<ul class="ml-ind">${ind.map(([ic, l, v]) => `<li><span class="ml-ic" aria-hidden="true">${ic}</span><b>${l}</b><span>${esc(v)}</span></li>`).join('')}</ul>` : ''}<span class="spec-tag">📄 ניתוח המייל ←</span></div></a>`;
  };
  const mailerSortOptions = [['date-desc', 'תאריך: חדש לישן'], ['date-asc', 'תאריך: ישן לחדש'], ['score-desc', 'ציון: גבוה לנמוך'], ['score-asc', 'ציון: נמוך לגבוה']]
    .map(([v, label], i) => `<option value="${v}"${i === 0 ? ' selected' : ''}>${label}</option>`).join('');
  const mailerBrands = MailerSort.competitorOptions(mailers.map((m) => m.brand));
  const mailerBrandOptions = `<option value="" selected>הכל (${mailers.length})</option>`
    + mailerBrands.map((b) => `<option value="${esc(b.name)}">${esc(b.name)} (${b.count})</option>`).join('');
  const mailerToolbar = `<div class="ml-toolbar" role="region" aria-label="סינון ומיון מיילרים"><div class="ml-pair"><label for="ml-sort">מיון</label><select id="ml-sort" class="ml-sort" aria-label="מיון" aria-controls="mailer-grid">${mailerSortOptions}</select></div><div class="ml-pair"><label for="ml-brand">מתחרה</label><select id="ml-brand" class="ml-brand" aria-label="מתחרה" aria-controls="mailer-grid">${mailerBrandOptions}</select></div><p class="ml-count" id="ml-count">${mailers.length} מיילרים</p></div><p class="media-empty ml-empty" id="ml-empty" hidden role="status">אין מיילרים להצגה לפי הסינון שנבחר.</p>`;
  const mailersPanel = section('mailers', 'מיילרים', mailers.length ? `<p class="scope">ניתוחי מיילים שיווקיים של מתחרים – כל ניתוח נפתח כדף באתר.</p><div class="ml-legend"><span class="brand-tag bt-niche">מתחרה נישה</span><span class="brand-tag bt-ref">מתחרה רגיל / רפרנס</span><span class="ml-score">ציון /10</span><span class="ml-date">תאריך שליחה</span></div>${mailerToolbar}<div class="mailer-grid" id="mailer-grid">${mailers.map(mailerCard).join('')}</div>` : '<p class="fine">אין עדיין ניתוחי מיילרים.</p>');
  const creativesPanel = CR.galleryPanel({ creatives, brands, scanDate: scan.date, asof: creatives.asof });
  // niche Top 10: fallback for snapshots made before the niche list existed (latest week only, from current creatives)
  { const ws = Object.values(top10.weeks || {}).sort((a, b) => a.key.localeCompare(b.key)); const lw = ws[ws.length - 1];
    if (lw && !lw.niche) { lw.nicheBrands = nicheIds(brands); lw.niche = rankTop10(creatives.items || [], { brandIds: lw.nicheBrands }); } }
  const lib = (id) => `https://www.facebook.com/ads/library/?active_status=all&ad_type=all&country=ALL&id=${id}&media_type=all`;
  const wc = (data.winnerChanges || []).slice().sort((a, b) => b.date.localeCompare(a.date));
  const changesHtml = wc.length ? `<div class="callout"><h3>שינויים במנצחות</h3><ul>${wc.map((c) => `<li><b dir="ltr">${c.date.split('-').reverse().join('.')}</b> · ${bdi(c.brand)}${c.id ? ` · ${c.platform === 'meta' ? `<a href="${lib(c.id)}" target="_blank" rel="noopener noreferrer" dir="ltr">${c.id}</a>` : `<span dir="ltr">${c.id}</span>`}` : ''} – ${esc(c.text)}</li>`).join('')}</ul></div>` : '';
  const top10Panel = CR.top10Panel({ top10, creatives, brands, scanDate: scan.date }).replace(/(<section[^>]*>(?:\s*<div class="panel-head">[\s\S]*?<\/div>\s*<\/div>)?)/, (m) => m + changesHtml);
  const galleryHint = (txt) => `<p class="gal-link"><a href="#creatives" data-go="creatives">🖼 ${txt} ←</a></p>`;

  // ----- Meta -----
  const ms = scan.meta.brandStats;
  const metaResultsItems = [...niche, ...ref].filter((b) => ms[b.id].results > 0 && !ms[b.id].inflated).sort((a, b) => ms[b.id].results - ms[a.id].results).map((b) => ({ label: bdi(b.name), value: ms[b.id].results, display: '~' + num(ms[b.id].results), group: b.group, delta: delta('meta', b.id, 'results') }));
  const inflatedMeta = [...niche, ...ref].filter((b) => ms[b.id].inflated).map((b) => `<span class="pill">${bdi(b.name)} ${esc(ms[b.id].resultsLabel)}</span>`).join('');
  const longestItems = [...niche, ...ref].filter((b) => ms[b.id].longestDays).sort((a, b) => ms[b.id].longestDays - ms[a.id].longestDays).map((b) => ({ label: bdi(b.name), value: ms[b.id].longestDays, display: '~' + ms[b.id].longestDays, group: b.group }));
  const maxRun = Math.ceil(Math.max(210, ...[...niche, ...ref].map((b) => ms[b.id].longestDays || 0)) / 50) * 50 + 20;
  const dotRows = [...niche, ...ref].filter((b) => ms[b.id].runDays).sort((a, b) => ms[b.id].longestDays - ms[a.id].longestDays).map((b) => `<div class="dot-row"><div class="bar-label">${bdi(b.name)}</div><div class="dot-track">${ms[b.id].runDays.map((d) => `<i class="adot g-${b.group}" style="right:${(d / maxRun) * 100}%" title="${d} ימים"></i>`).join('')}</div><div class="bar-val" dir="ltr">${ms[b.id].runDays.length}</div></div>`).join('');
  const dotChart = `<figure class="chart"><figcaption><b>משך ריצה של כל קריאייטיב שנדגם (ימים)</b>${srcTag('meta', 'Meta Ad Library')}</figcaption>
    <div class="dots">${dotRows}</div><div class="dot-row axis-row"><div></div><div class="axis">${[0, 100, 200, 300, 400, 500, 600].filter((v) => v < maxRun).map((v) => `<span style="right:${(v / maxRun) * 100}%">${v}</span>`).join('')}</div><div class="bar-val">&nbsp;</div></div>
    <p class="fine">כל נקודה = קריאייטיב/משפחה אחת בדוח המותג. ימי ריצה מתאריך ההתחלה עד 04.10.2026 בהנחה שהמודעה פעילה. העמודה השמאלית = מספר קריאייטיבים במדגם.</p></figure>`;
  const nc = scan.meta.nicheCreatives;
  const formatSplit = stack({ title: `פורמט בנישה – ${nc.total} יחידות ניתוח`, source: srcTag('meta', 'Meta Ad Library · ספירה בדוח ההשוואתי'), segments: [{ label: 'תמונה / כרטיס / קרוסלה', value: nc.image }, { label: 'וידאו', value: nc.video }, { label: 'לא תועד', value: nc.fmtUnknown }], total: nc.total });
  const perBrandFmt = niche.filter((b) => ms[b.id]?.image != null).map((b) => ({ label: bdi(b.name), segs: [ms[b.id].image, ms[b.id].video] }));
  const perBrandStack = `<figure class="chart"><figcaption><b>תמונה / וידאו לפי מתחרה (נישה)</b>${srcTag('meta', 'Meta Ad Library')}</figcaption><div class="bars">${perBrandFmt.map((r) => `<div class="bar-row"><div class="bar-label">${r.label}</div><div class="bar-track mini-stack"><div class="seg s0" style="width:${(r.segs[0] / (r.segs[0] + r.segs[1])) * 100}%"><span dir="ltr">${r.segs[0]}</span></div><div class="seg s1" style="width:${(r.segs[1] / (r.segs[0] + r.segs[1])) * 100}%"><span dir="ltr">${r.segs[1]}</span></div></div><div class="bar-val" dir="ltr">${r.segs[0] + r.segs[1]}</div></div>`).join('')}</div><div class="legend"><span><i class="dot s0"></i>תמונה/קרוסלה</span><span><i class="dot s1"></i>וידאו</span></div></figure>`;
  const ctaSplit = stack({ title: 'CTA בנישה: רך מול ישיר', source: srcTag('meta', 'Meta Ad Library'), segments: [{ label: 'רך (Learn more / See details / Sign up)', value: nc.ctaSoft }, { label: 'ישיר (Shop / Order now)', value: nc.ctaDirect }, { label: 'מעורב / לא נראה', value: nc.ctaMixed + nc.ctaUnknown }], total: nc.total });
  const signals = bars({ title: `מאפיינים ב-${nc.total} יחידות הניתוח בנישה (קריאייטיבים / משפחות)`, source: srcTag('meta', 'Meta Ad Library · ספירה שלנו בדוח'), max: nc.total, items: [
    { label: 'הצעה כספית / משלוח חינם בקופי', value: nc.withOffer, display: `${nc.withOffer} (~${Math.round((nc.withOffer / nc.total) * 100)}%)` },
    { label: 'מבוססי יוצרים / לקוחות (UGC, עדויות)', value: nc.ugc, display: `~${nc.ugc}` },
    { label: 'מזכירים משלוח חינם', value: nc.freeShipping },
    { label: 'מומחה / מייסד מסביר', value: nc.expert, display: `~${nc.expert}` },
    { label: 'טענת מספר לקוחות', value: nc.customerClaim },
    { label: 'מבצע חג / עונתי (סוכות)', value: nc.holiday },
    { label: 'שימור (מנוי / נאמנות / אפליקציה)', value: nc.retention },
    { label: 'מתנה ברכישה', value: nc.gift },
    { label: 'ריטרגטינג עגלה נטושה', value: nc.retargeting },
    { label: 'ניסיון / החזר כספי (מסגור ״חודש ניסיון״; התחייבות להחזר: 0)', value: nc.trial }] });
  const topics = bars({ title: 'נושאי הצורך ב-40 הקריאייטיבים העבריים הראשונים (מודעה יכולה לשלב כמה)', source: srcTag('meta', 'Meta Ad Library'), max: 10, items: scan.meta.needTopics.map((t) => ({ label: esc(t.label), value: t.count, display: (t.approx ? '~' : '') + (t.note || t.count) })) });
  const offerTiers = `<ul class="offers">${scan.meta.offerTiers.map((o) => `<li>${groupBadge(o.group)} ${esc(o.text)}</li>`).join('')}</ul>`;
  const metaBrandDocs = allBrands.map((b) => brandDoc(D.perBrand[b.id], 'meta', b.name)).join('');
  const metaPanel = section('meta', 'Meta – מודעות ממומנות', `
    ${galleryHint('לראות את הקריאייטיבים עצמם – גלריה, ותק ריצה ו-Top 10')}
    <p class="scope">${esc(scan.meta.scope)}</p>${legend()}
    <div class="grid2">
      ${bars({ title: 'תוצאות Meta לפי מפרסם', source: srcTag('meta', 'Meta Ad Library'), items: metaResultsItems, note: `<b>התאמת טקסט – לא ספירת מודעות; אין להשוות נפחים בין מותגים.</b> לא מוצגים בגרף (מנופח): ${inflatedMeta}` })}
      ${bars({ title: 'הריצה הארוכה ביותר (ימים)', source: srcTag('meta', 'Meta Ad Library'), items: longestItems, max: maxRun })}
    </div>
    ${dotChart}
    <div class="grid2">${formatSplit}${ctaSplit}</div>
    <div class="grid2">${perBrandStack}${signals}</div>
    <div class="grid2">${topics}<figure class="chart"><figcaption><b>רמות הצעה שנצפו</b>${srcTag('meta', 'Meta Ad Library')}</figcaption>${offerTiers}</figure></div>
    <h3>הערות שיטה</h3>${notesList(scan.meta.notes)}
    <h3>דוחות לפי מתחרה</h3><div class="links">${metaBrandDocs}</div>`,
    { docs: fullDoc(D.comparative.meta) + link(D.folders.meta, 'תיקיית Meta') });

  // ----- TikTok -----
  const ts = scan.tiktok.brandStats;
  const tikBrands = [...niche, ...ref].filter((b) => !ts[b.id].none);
  const followers = bars({ title: 'עוקבים', source: srcTag('tiktok', 'TikTok · פרופילים ציבוריים'), items: [...tikBrands].sort((a, b) => ts[b.id].followers - ts[a.id].followers).map((b) => ({ label: bdi(b.name), value: ts[b.id].followers, group: b.group, delta: delta('tiktok', b.id, 'followers') })) });
  const topViews = bars({ title: 'צפיות בפוסט המוביל', source: srcTag('tiktok', 'TikTok · אורגני'), items: [...tikBrands].sort((a, b) => ts[b.id].topViews - ts[a.id].topViews).map((b) => ({ label: bdi(b.name), value: ts[b.id].topViews, display: ts[b.id].topViewsLabel, group: b.group })) });
  const medians = bars({ title: 'חציון צפיות בפוסטים שנדגמו', source: srcTag('tiktok', 'TikTok · אורגני'), items: [...tikBrands].sort((a, b) => ts[b.id].medianViews - ts[a.id].medianViews).map((b) => ({ label: bdi(b.name), value: ts[b.id].medianViews, group: b.group })) });
  const sampleRows = tikBrands.map((b) => `<tr class="grp-${b.group}"><th scope="row">${bdi(b.name)} ${groupBadge(b.group)}</th><td dir="ltr">${num(ts[b.id].sample)}</td><td dir="ltr">${num(ts[b.id].selected)}</td><td dir="ltr">${ts[b.id].analysed}</td><td dir="ltr">${esc(ts[b.id].lastPost)}</td><td class="txt">${esc(ts[b.id].formats)}${ts[b.id].note ? `<br><small>${esc(ts[b.id].note)}</small>` : ''}</td></tr>`).join('');
  const sampleTable = `<div class="tablewrap"><table class="matrix"><caption>גודל מדגם לכל מותג ${srcTag('tiktok', 'TikTok · אורגני')}</caption><thead><tr><th>מותג</th><th>מדגם (פוסטים)</th><th>נבחרו (30%)</th><th>נותחו ויזואלית</th><th>פוסט אחרון</th><th>פורמטים דומיננטיים</th></tr></thead><tbody>${sampleRows}</tbody></table></div>
    <p class="fine">trygmila – לא נמצא חשבון. סכום מדגמי הנישה בטבלה: ${num(niche.reduce((a, b) => a + ts[b.id].sample, 0))} פוסטים; רפרנס: ${num(ref.filter((b) => !ts[b.id].none).reduce((a, b) => a + ts[b.id].sample, 0))} (חישוב מהטבלה).</p>`;
  const sound = stack({ title: 'סאונד ב-21 הפוסטים המובילים בנישה (3 לכל מותג)', source: srcTag('tiktok', 'TikTok · נספח יוצרים'), segments: [{ label: 'צליל מקורי', value: scan.tiktok.soundStat.original }, { label: 'סאונד אחר', value: scan.tiktok.soundStat.total - scan.tiktok.soundStat.original }], total: scan.tiktok.soundStat.total });
  const codes = `<div class="tablewrap"><table class="matrix"><caption>קודי יוצרים והנחות שנצפו ${srcTag('tiktok', 'TikTok · נספח יוצרים')}</caption><thead><tr><th>מותג</th><th>קוד</th><th>הצעה</th></tr></thead><tbody>${scan.tiktok.creatorCodes.map((c) => `<tr><th scope="row">${bdi(brandById[c.brand].name)}</th><td dir="ltr"><code>${esc(c.code)}</code></td><td class="txt">${esc(c.offer)}</td></tr>`).join('')}</tbody></table></div>
    <h4>סימוני שיתוף ממומן שנצפו</h4>${notesList(scan.tiktok.paidPartnership)}`;
  const tiktokPanel = section('tiktok', 'TikTok – תוכן אורגני בלבד', `
    <div class="callout warn"><b>חשוב:</b> אלה פוסטים אורגניים, לא מודעות ממומנות מאומתות. ספריית המודעות של TikTok לא מכסה ישראל. קריאייטיב אורגני חזק מצביע על כיוון, אך אינו הוכחה לביצועי מודעות.</div>
    ${galleryHint('לראות את הפוסטים המובילים (פריימים) בגלריה')}
    <p class="scope">${esc(scan.tiktok.scope)}</p>${legend()}
    <div class="grid2">${followers}${topViews}</div>
    ${medians}
    ${sampleTable}
    <div class="grid2">${sound}<figure class="chart"><figcaption><b>יוצרים</b>${srcTag('tiktok', 'TikTok · נספח יוצרים')}</figcaption><p class="big-stat"><b dir="ltr">${scan.tiktok.creatorsFound.brandsWithCreators}/${scan.tiktok.creatorsFound.nicheBrands}</b> מותגי נישה עם קריאייטיב יוצרים/UGC שנמצא בחיפוש הציבורי (goom, ecosupp, fillit, mayven, mycospring). ל-by-harmony ול-mycolivia לא נמצאו יוצרים עצמאיים.</p></figure></div>
    ${codes}
    <h3>דפוסים חוצי מותגים</h3>${notesList(scan.tiktok.patterns)}
    <h3>הערות שיטה</h3>${notesList(scan.tiktok.notes)}
    <h3>דוחות לפי מתחרה</h3><div class="links">${allBrands.map((b) => brandDoc(D.perBrand[b.id], 'tiktok', b.name)).join('')}</div>`,
    { docs: fullDoc(D.comparative.tiktok) + fullDoc(D.extra.tiktokCreators.id, D.extra.tiktokCreators.label) + link(D.folders.tiktok, 'תיקיית TikTok') });

  // ----- Google -----
  const gs = scan.google.brandStats;
  const gBrands = [...niche, ...ref].filter((b) => gs[b.id].total > 0);
  const gTotals = bars({ title: 'סה״כ מודעות במרכז השקיפות של גוגל', source: srcTag('google', 'Google Ads Transparency Center'), items: [...gBrands].sort((a, b) => gs[b.id].total - gs[a.id].total).map((b) => ({ label: bdi(b.name), value: gs[b.id].total, display: (gs[b.id].approx ? '~' : '') + num(gs[b.id].total), group: b.group })), note: `<b>mywoof:</b> לא נמצאה תוצאה לישראל.` });
  const fmtNiche = niche.map((b) => ({ b, g: gs[b.id] }));
  const fmtStack = `<figure class="chart"><figcaption><b>פילוח פורמטים – אתרי נישה</b>${srcTag('google', 'Google Ads Transparency Center')}</figcaption><div class="bars">${fmtNiche.map(({ b, g }) => { const t = g.image + g.text + g.video; return `<div class="bar-row"><div class="bar-label">${bdi(b.name)}</div><div class="bar-track mini-stack">${[['image', 's0'], ['text', 's1'], ['video', 's2']].map(([k, c]) => g[k] ? `<div class="seg ${c}" style="width:${(g[k] / t) * 100}%"><span dir="ltr">${g[k]}</span></div>` : '').join('')}</div><div class="bar-val" dir="ltr">${g.total}${g.formatSumMismatch ? '<sup>*</sup>' : ''}</div></div>`; }).join('')}</div>
    <div class="legend"><span><i class="dot s0"></i>תמונה</span><span><i class="dot s1"></i>טקסט / חיפוש</span><span><i class="dot s2"></i>וידאו</span></div>
    <p class="fine">* EcoSupp: סה״כ 86 בדוח, אך סכום הפורמטים 97 – אי-התאמה בדוח המקור, מוצג כפי שהוא. אחוז טקסט: Mayven 94%, Mycolivia 76%, Fill It 64%, Harmony 61%.</p></figure>`;
  const cov = scan.google.nicheCoverage;
  const covRows = niche.map((b) => `<tr><th scope="row">${bdi(b.name)}</th><td dir="ltr">${gs[b.id].total}</td><td dir="ltr">${gs[b.id].target}</td><td dir="ltr">${gs[b.id].checked}</td><td dir="ltr">${gs[b.id].documented}</td><td dir="ltr">${gs[b.id].withCopy}</td><td dir="ltr">${gs[b.id].searchHits}</td></tr>`).join('');
  const covTable = `<div class="tablewrap"><table class="matrix"><caption>כיסוי המדגם בגוגל – אתרי נישה ${srcTag('google', 'Google Ads Transparency Center')}</caption><thead><tr><th>אתר</th><th>סה״כ מודעות</th><th>יעד 30%</th><th>נבדקו</th><th>מתועדות</th><th>עם קופי קריא</th><th>חיפוש אורגני (הופעות)</th></tr></thead><tbody>${covRows}<tr class="sum"><th scope="row">סה״כ נישה</th><td dir="ltr">${cov.total}</td><td dir="ltr">${cov.target}</td><td dir="ltr">${cov.checked} (${cov.checkedPct}%)</td><td dir="ltr">${cov.documented} (${cov.documentedPct}%)</td><td dir="ltr">${cov.withCopy}</td><td>—</td></tr></tbody></table></div>`;
  const covBar = bars({ title: 'כיסוי מול יעד ה-30% באתרי הנישה', source: srcTag('google', 'Google Ads Transparency Center'), max: cov.target, items: [{ label: 'יעד (30%)', value: cov.target, group: 'reference' }, { label: 'נבדקו', value: cov.checked, display: `${cov.checked} (${cov.checkedPct}%)` }, { label: 'מתועדות בפועל', value: cov.documented, display: `${cov.documented} (~${cov.documentedPct}%)` }] });
  const landing = `<div class="tablewrap"><table class="matrix"><caption>זווית במודעות והצעה בדף הנחיתה ${srcTag('google', 'Google Ads + דפי נחיתה')}</caption><thead><tr><th>אתר</th><th>זווית במודעות</th><th>הצעה / דף נחיתה</th></tr></thead><tbody>${niche.map((b) => `<tr><th scope="row">${bdi(b.name)}</th><td class="txt">${esc(gs[b.id]?.angle ?? 'חסר – טרם נסרק')}</td><td class="txt">${esc(gs[b.id]?.landing ?? 'חסר – טרם נסרק')}</td></tr>`).join('')}</tbody></table></div>`;
  const shipBars = bars({ title: 'סף משלוח חינם באתר (₪)', source: srcTag('google', 'דפי נחיתה'), max: 600, items: scan.google.freeShippingThresholds.map((t) => ({ label: bdi(brandById[t.brand].name), value: t.value, display: '₪' + t.value })), note: 'EcoSupp ו-Mayven: ללא סף מוצג.' });
  const googlePanel = section('google', 'Google – מודעות ושקיפות', `
    <div class="callout warn"><b>כיסוי נמוך:</b> רק ${cov.documented} מודעות מתועדות מתוך יעד של ${cov.target} באתרי הנישה (~${cov.documentedPct}%). המסקנות כיווניות. אין תאריך first-shown ולכן אין משך ריצה.</div>
    <p class="scope">${esc(scan.google.scope)}</p>${legend()}
    <div class="grid2">${gTotals}${fmtStack}</div>
    <div class="grid2">${covBar}${shipBars}</div>
    ${covTable}${landing}
    <h3>רמזי אד-טק (מקוד מקור ציבורי)</h3>${notesList(scan.google.adTech)}
    <h3>הערות ומגבלות</h3>${notesList(scan.google.notes)}
    <h3>דוחות לפי מתחרה</h3><div class="links">${allBrands.map((b) => brandDoc(D.perBrand[b.id], 'google', b.name)).join('')}</div>`,
    { docs: fullDoc(D.comparative.google) + link(D.folders.google, 'תיקיית Google') });

  // ----- Organic -----
  const os = scan.organic.brandStats;
  const fbItems = [...niche, ...ref].filter((b) => os[b.id]?.fbFollowers).sort((a, b) => os[b.id].fbFollowers - os[a.id].fbFollowers).map((b) => ({ label: bdi(b.name), value: os[b.id].fbFollowers, group: b.group }));
  const ytItems = [...niche, ...ref].filter((b) => os[b.id]?.ytSubs).sort((a, b) => os[b.id].ytSubs - os[a.id].ytSubs).map((b) => ({ label: bdi(b.name), value: os[b.id].ytSubs, group: b.group }));
  const recItems = [...niche, ...ref].filter((b) => os[b.id]?.fbRecPct != null).sort((a, b) => os[b.id].fbRecPct - os[a.id].fbRecPct).map((b) => ({ label: bdi(b.name), value: os[b.id].fbRecPct, display: `${os[b.id].fbRecPct}% (${num(os[b.id].fbReviews)})`, group: b.group }));
  const igItems = [...niche, ...ref].filter((b) => os[b.id]?.igFollowers).sort((a, b) => os[b.id].igFollowers - os[a.id].igFollowers).map((b) => ({ label: bdi(b.name), value: os[b.id].igFollowers, group: b.group }));
  const organicPanel = section('organic', 'נראות אורגנית', `
    <div class="grid2"><div class="callout info"><b>אינסטגרם – נותח.</b> ${igProfiles} פרופילים נאספו ב-12.10.2026 בדפדפן מחובר (קריאה בלבד; ל-Woof אין פרופיל). ${igPosts} פוסטי אינסטגרם בגלריית <a href="#creatives">הקריאייטיבים</a>. סטוריז ו-Highlights לא נפתחו.</div>
    <div class="callout warn"><b>מדגם פייסבוק קטן:</b> ${fbPosts} פוסטי פייסבוק עם תאריך בגלריה; חסרים permalink וצפיות לחלק מהם – לא מדד ביצועים.</div></div>
    <p class="scope">${esc(scan.organic.scope)}</p>${legend()}
    <div class="grid2">${bars({ title: 'עוקבי פייסבוק', source: srcTag('organic', 'פייסבוק'), items: fbItems, note: 'Fill It: הדף אינו זמין · Smiley, Woof: לא נמצא דף רשמי.' })}
    ${bars({ title: 'עוקבי אינסטגרם', source: srcTag('organic', 'אינסטגרם · 12.10.2026'), items: igItems, note: 'Woof: אין פרופיל אינסטגרם.' })}</div>
    <div class="grid2">${bars({ title: 'אחוז המלצות בדף פייסבוק (ומספר ביקורות)', source: srcTag('organic', 'פייסבוק'), max: 100, items: recItems })}</div>
    <div class="grid2">${bars({ title: 'מנויי YouTube', source: srcTag('organic', 'YouTube'), items: ytItems, note: 'נותחו 5 ערוצים; למותגים אחרים לא נמצא ערוץ / לא נותח.' })}
    <figure class="chart"><figcaption><b>קצב פרסום – GOOM (פיד אינסטגרם מוטמע)</b>${srcTag('organic', 'פיד IG מוטמע באתר')}</figcaption><p class="big-stat"><b dir="ltr">~5.5</b> פוסטים בחודש · חציון 22 לייקים · נותחו 30 מתוך 100 פוסטים</p></figure></div>
    <h3>מה בלט</h3>${notesList(scan.organic.highlights)}
    <h3>הערות ומגבלות</h3>${notesList(scan.organic.notes)}
    <h3>דוחות לפי מתחרה</h3><div class="links">${allBrands.map((b) => brandDoc(D.perBrand[b.id], 'organic', b.name)).join('')}</div>`,
    { docs: fullDoc(D.comparative.organic) + fullDoc(D.extra.organicBlockers.id, D.extra.organicBlockers.label) + link(D.folders.organic, 'תיקיית נראות אורגנית') });

  // ----- Competitors -----
  const cards = allBrands.map((b) => {
    const c = scan.brandCards[b.id];
    const docs = D.perBrand[b.id] || {};
    return `<article class="card" data-group="${b.group}"><header><div><h3>${bdi(b.name)} <small>${esc(b.heName)}</small></h3><a class="domain" dir="ltr" href="https://${esc(b.domain)}/" target="_blank" rel="noopener noreferrer">${esc(b.domain)}</a></div>${groupBadge(b.group)}</header>
      <p class="cat">${esc(b.category)}</p>
      <ul class="nums">${c.numbers.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
      <dl><dt>הצעות</dt><dd>${esc(c.offers)}</dd><dt>הוקים</dt><dd>${esc(c.hooks)}</dd><dt>יוצרים</dt><dd>${esc(c.creators)}</dd><dt class="risk">סיכונים</dt><dd class="risk">${esc(c.risks)}</dd></dl>
      <p class="take-line"><b>בשורה התחתונה:</b> ${esc(c.takeaway)}</p>
      ${creatives.items.some((i) => i.brand === b.id) ? `<button type="button" class="fbtn cr-go" data-go-brand="${esc(b.id)}">🖼 הקריאייטיבים של ${bdi(b.name)} (${creatives.items.filter((i) => i.brand === b.id).length})</button>` : ''}
      <div class="links sm">${['meta', 'tiktok', 'google', 'organic'].map((p) => brandDoc(docs, p, PLATFORM_LABEL[p])).join('')}</div></article>`;
  }).join('');
  const compPanel = section('competitors', 'מתחרים', `
    <div class="filters" role="group" aria-label="סינון"><button class="fbtn on" data-filter="all">הכל (${allBrands.length})</button><button class="fbtn" data-filter="niche">נישה (${allBrands.filter((b) => b.group === 'niche').length})</button><button class="fbtn" data-filter="reference">רפרנס (${allBrands.filter((b) => b.group === 'reference').length})</button></div>
    <div class="cards" id="cards">${cards}</div>
    <p class="fine">מספרים בכרטיסים לקוחים מהדוחות; מקור כל נתון מצוין לפי פלטפורמה (Meta / Google / TikTok / פייסבוק). נישה = משקל גבוה; רפרנס = השראה לטרנדים בלבד.</p>`);

  // ----- Seasonality -----
  const S = scan.seasonality;
  const eventCards = CommerceEvents.renderCards(commerceEvents, CommerceEvents.israelToday(new Date()));
  const obsRows = S.observed.map((o) => `<tr class="grp-${o.group}" data-group="${o.group}"><th scope="row">${bdi(brandById[o.brand].name)} ${groupBadge(o.group)}</th><td>${esc(o.event)}</td><td class="txt">${esc(o.text)}</td><td>${chip(o.platform)}</td></tr>`).join('');
  const seasonPanel = section('trends', 'מגמות ועונתיות', `
    <p class="fine">האירועים ב-120 הימים הקרובים, לפי התאריך בישראל. אירוע שעבר נעלם לבד, בלי בנייה מחדש.</p>
    <div class="ev-cards" data-event-cards>${eventCards}</div>
    <h3>תוכנית עונתית מומלצת</h3>
    <ol class="timeline">${S.plan.map((p) => `<li><b>${esc(p.when)}</b><span>${esc(p.what)}</span></li>`).join('')}</ol>
    <h3>מבצעים עונתיים שנצפו אצל מתחרים</h3>
    <div class="filters" role="group"><button class="fbtn on" data-tfilter="all">הכל</button><button class="fbtn" data-tfilter="niche">נישה</button><button class="fbtn" data-tfilter="reference">רפרנס</button></div>
    <div class="tablewrap"><table class="matrix" id="obs"><thead><tr><th>מותג</th><th>אירוע</th><th>מה נצפה</th><th>מקור</th></tr></thead><tbody>${obsRows}</tbody></table></div>
    <p class="fine">${esc(S.note)} בלאק פריידיי: אף מותג לא פרסם עדיין (במדגם).</p>
    <h3>מגמות שוק</h3>${notesList(S.trends)}`,
    { docs: fullDoc(D.comparative.meta, 'Meta – מגמות') + fullDoc(D.comparative.google, 'Google – מגמות') });

  // ----- Regulatory (subsection of actions; #regulatory still lands here) -----
  const R = scan.regulatory;
  const regRows = R.observed.map((o) => `<tr><th scope="row">${bdi(brandById[o.brand].name)} ${groupBadge(brandById[o.brand].group)}</th><td class="txt">${esc(o.claim)}</td><td><span class="tag lv">${esc(o.level)}</span></td><td>${chip(o.platform)}</td></tr>`).join('');
  const regBlock = `<div class="risk-block" id="regulatory">
    <div class="panel-head"><h3><span class="tag risk-tag">סיכון</span> סיכונים רגולטוריים – טענות בריאות</h3><div class="panel-docs">${fullDoc(D.comparative.tiktok, 'TikTok – סיכונים') + fullDoc(D.comparative.meta, 'Meta') + fullDoc(D.comparative.google, 'Google')}</div></div>
    <div class="callout warn">${esc(R.intro)}</div>
    <div class="tablewrap"><table class="matrix"><caption>טענות שנצפו אצל מתחרים – לא להעתיק</caption><thead><tr><th>מתחרה</th><th>טענה / פרקטיקה</th><th>רמת סיכון</th><th>מקור</th></tr></thead><tbody>${regRows}</tbody></table></div>
    <h3>כללי עבודה בטוחים יותר לחנות של אייל</h3>${notesList(R.guidelines)}
  </div>`;

  // ----- Actions -----
  const actRows = scan.actionsFull.map((a) => `<tr data-pr="${esc(a.priority)}"><th scope="row" dir="ltr">${esc(a.id)}</th><td class="txt"><b>${esc(a.title)}</b><br><small>על בסיס: ${esc(a.basis)}</small></td><td><span class="tag pr-${esc(a.priority)}">${esc(a.priority)}</span></td><td>${esc(a.effort)}</td><td>${esc(a.when)}</td><td>${chip(a.platform)}</td></tr>`).join('');
  const actionsPanel = section('actions', 'המלצות ליישום', `
    <p class="scope">רשימת פעולות לחנות של אייל (תוסף תזונה נישתי, Shopify). עדיפות מבוססת על הדוחות; <b>הערכת המאמץ היא שלנו</b> (לא מהדוחות). ספי תקציב ו-KPI ייקבעו לפי מחיר המוצר והמרווח (לא ידועים).</p>
    <div class="filters" role="group"><button class="fbtn on" data-pfilter="all">הכל</button><button class="fbtn" data-pfilter="גבוהה">עדיפות גבוהה</button><button class="fbtn" data-pfilter="בינונית">בינונית</button><button class="fbtn" data-pfilter="נמוכה">נמוכה</button></div>
    <div class="tablewrap"><table class="matrix" id="acts"><thead><tr><th>#</th><th>פעולה</th><th>עדיפות</th><th>מאמץ</th><th>מתי</th><th>פלטפורמה</th></tr></thead><tbody>${actRows}</tbody></table></div>
    <p class="fine">⚠ כל טענת בריאות במודעה צריכה בדיקה רגולטורית – ראו <a href="#regulatory">״סיכונים רגולטוריים״</a>.</p>
    ${regBlock}`,
    { docs: fullDoc(D.comparative.meta, 'Meta – המלצות') + fullDoc(D.comparative.tiktok, 'TikTok – המלצות') + fullDoc(D.comparative.google, 'Google – המלצות') });

  // ----- Limitations -----
  const stClass = (s) => (s === 'בהמשך' ? 'soon' : s.includes('~20') || s.includes('חלקי') || s.includes('אורגני בלבד') ? 'part' : 'info');
  const limCards = scan.limitations.map((l) => `<article class="lim"><header><h3>${l.platform === 'instagram' ? 'Instagram' : esc(PLATFORM_LABEL[l.platform] || l.platform)}</h3><span class="status st-${stClass(l.status)}">${esc(l.status)}</span></header><dl><dt>מה נותח</dt><dd>${esc(l.analysed)}</dd><dt>מה לא / מגבלות</dt><dd>${esc(l.missing)}</dd></dl></article>`).join('');
  const limPanel = section('limits', 'מגבלות וכיסוי', `
    <p class="scope">הלוח מציג רק מספרים שמופיעים בדוחות. כשנתון לא נמצא – הוא לא מוצג. קהל משוער, זווית וטון הם הסקה. אין נתוני תקציב.</p>
    <div class="lim-grid">${limCards}</div>
    <h3>הוספת סריקה שבועית</h3>
    <p>הנתונים נמצאים בקובץ אחד: <code dir="ltr">data/data.json</code>. כדי להוסיף שבוע, מוסיפים אובייקט חדש בסוף המערך <code dir="ltr">scans</code> (מעתיקים את האחרון ומעדכנים). הלוח יציג את הסריקה האחרונה, יסמן שינויים (Δ) לעומת הקודמת, וישמור ארכיון.</p>
    ${scans.length > 1 ? `<p>סריקות זמינות: ${scans.map((s) => `<a href="${s.id === scans[scans.length - 1].id ? '/' : `/archive/${s.id}/`}">${esc(s.date)}</a>`).join(' · ')}</p>` : '<p class="fine">כרגע קיימת סריקה אחת (סריקת בסיס ' + esc(scan.date) + ', ומאז ' + esc(SD.label) + ').</p>'}`);

  // Importance order. First item is the default tab. regulatory lives inside actions; limits is opened from the header/footer (#limits), not the nav.
  // Known ids are re-sorted so a later edit that appends or reshuffles this list keeps the order. New ids stay at the end.
  const TAB_ORDER = ['top10', 'creatives', 'overview', 'trends', 'competitors', 'meta', 'tiktok', 'google', 'organic', 'actions', 'mailers'];
  const HIDDEN_NAV = new Set(['regulatory', 'limits']);
  const HOT = new Set(['top10', 'creatives']);
  const tabs = [['top10', 'Top 10 השבוע'], ['creatives', 'קריאייטיבים חזקים'], ['overview', 'סקירה כללית'], ['trends', 'מגמות ועונתיות'], ['competitors', 'מתחרים'], ['meta', 'Meta'], ['tiktok', 'TikTok'], ['google', 'Google'], ['organic', 'נראות אורגנית'], ['actions', 'המלצות ליישום'], ['mailers', 'מיילרים']]
    .filter(([id]) => !HIDDEN_NAV.has(id))
    .sort((a, b) => (TAB_ORDER.indexOf(a[0]) < 0 ? 1000 : TAB_ORDER.indexOf(a[0])) - (TAB_ORDER.indexOf(b[0]) < 0 ? 1000 : TAB_ORDER.indexOf(b[0])));
  const panelById = { top10: top10Panel, creatives: creativesPanel, overview, trends: seasonPanel, competitors: compPanel, meta: metaPanel, tiktok: tiktokPanel, google: googlePanel, organic: organicPanel, actions: actionsPanel, mailers: mailersPanel };
  const nav = `<nav class="tabs" aria-label="סעיפים"><div class="tabs-in" role="tablist">${tabs.map(([id, t]) => `<a href="#${id}" role="tab" data-go="${id}" class="${id === 'top10' ? 'on ' : ''}${HOT.has(id) ? 'hot' : ''}">${t}</a>`).join('')}</div></nav>`;

  return labelMatrixTables(`<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="light">
<title>${esc(data.site.title)} · ${esc(UPDATED)}</title>
<meta name="description" content="דשבורד מנהלים בעברית: ניתוח מתחרים בנישת תוספי התזונה – Meta, TikTok, Google, נראות אורגנית.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;600;700;800&display=swap">
<link rel="stylesheet" href="/style.css">
<script>document.documentElement.classList.add('js')</script>
</head>
<body>
${header}
<main>
${nav}
<div class="panels">
${tabs.map(([id]) => panelById[id] || '').join('\n')}
${limPanel}
</div>
${CR.lightbox}
</main>
<footer class="foot"><p>${esc(SD.label)} · עודכן לאחרונה: ${esc(UPDATED)} · נבנה ${esc(BUILT)} (שעון ישראל) · סריקת בסיס: ${esc(scan.date)} · מקורות ציבוריים, קריאה בלבד · ללא מעקב וללא עוגיות · מבוסס על דוחות Google Drive (ראו ״למסמך המלא״ בכל סעיף).</p><p><a href="#limits">מגבלות וכיסוי</a></p></footer>
<script type="application/json" id="commerce-events">${JSON.stringify(commerceEvents).replace(/</g, '\\u003c')}</script>
<script src="/events.js" defer></script>
<script src="/mailer-sort.js" defer></script>
<script src="/app.js" defer></script>
</body></html>`);
}

// Phone tables become stacked cards. data-label repeats the column name above each cell.
function labelMatrixTables(html) {
  return html.replace(/<table class="matrix"([^>]*)>([\s\S]*?)<\/table>/g, (full, attrs, inner) => {
    const head = inner.match(/<thead>[\s\S]*?<\/thead>/);
    if (!head) return full;
    const labels = [...head[0].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((m) =>
      m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    const labeled = inner.replace(/<tbody>([\s\S]*?)<\/tbody>/g, (all, rows) => {
      const next = rows.replace(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g, (tr, trAttr, cells) => {
        let i = 0;
        const patched = cells.replace(/<(th|td)\b([^>]*)>/g, (tag, name, at) => {
          const label = labels[i++] || '';
          if (!label || /\bdata-label=/.test(at)) return tag;
          return `<${name}${at} data-label="${esc(label)}">`;
        });
        return `<tr${trAttr}>${patched}</tr>`;
      });
      return `<tbody>${next}</tbody>`;
    });
    return `<table class="matrix"${attrs}>${labeled}</table>`;
  });
}

// ---------- write pages ----------
const scans = data.scans;
const latest = scans[scans.length - 1];
const prevOf = (i) => (i > 0 ? scans[i - 1] : null);
writeFileSync(join(dist, 'index.html'), render(latest, prevOf(scans.length - 1), { isLatest: true, scans }));
scans.slice(0, -1).forEach((s, i) => {
  const dir = join(dist, 'archive', s.id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), render(s, prevOf(i), { isLatest: false, scans }));
});
// external links: new tab + normalized Meta Ad Library URLs, on every generated page (specs, insights, dashboard)
{
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith('.html') ? [join(d, e.name)] : []);
  let L = 0, F = 0;
  for (const p of walk(dist)) { const src = readFileSync(p, 'utf8'); const r = fixLinks(src); if (r.html !== src) { writeFileSync(p, r.html); L += r.links; F += r.fb; } }
  console.log(`external links fixed in dist: ${L} (Meta library URLs normalized: ${F})`);
}
console.log(`built ${scans.length} scan page(s) → dist/`);
{ // link + wording checks on the built output
  const { checkDriveLinks } = await import('./check-drive-links.mjs');
  const r = checkDriveLinks(dist);
  for (const u of r.unknown) console.warn(`! drive: ${u.id} not in data/drive-names.json (${u.files[0]})`);
  if (r.outdated.length) { for (const o of r.outdated) console.error(`✗ drive: link to outdated file "${o.name}" (${o.id}) in ${o.files.join(', ')}`); console.error('build failed: links to [גרסה…] files – point them to the current version'); process.exit(1); }
  console.log(`drive links OK: ${r.total} files, none outdated`);
  const { runDriveCardCheck } = await import('./check-drive-cards.mjs');
  const cards = runDriveCardCheck(root, []);
  if (!cards.ok) { console.error('build failed: a Drive-linked card is missing from data/creatives.json'); process.exit(1); }
  const { checkPending } = await import('./check-pending.mjs');
  for (const w of checkPending()) console.warn('! pending: ' + w);
  const { driveGaps } = await import('./sync-drive.mjs'); // cached listing only – no Drive access at build time
  const g = driveGaps();
  if (g.error) console.warn('! drive sync: ' + g.error);
  else if (g.gaps.length) { for (const x of g.gaps) console.warn(`! drive sync: ${x.kind} analysis not on dashboard: ${x.name} (${x.id})`); console.warn(`! drive sync: ${g.gaps.length} gap(s) vs listing cached ${g.fetchedAt} – run: node scripts/sync-drive.mjs --kind all`); }
  else console.log(`drive sync OK: every analysis in the cached Drive listing (${g.fetchedAt}) is on the dashboard`);
}
