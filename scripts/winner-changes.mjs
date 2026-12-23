// Parse weekly winner-change bullets into scannable cards.
// Source of truth stays data/data.json → winnerChanges. This module never rewrites that file.

export const PLATFORM_LABEL = { meta: 'Meta', tiktok: 'TikTok', google: 'Google' };
export const PLATFORM_MACRO_BRANDS = new Set(['Meta', 'Google', 'TikTok', 'Meta Top 10', 'Google Top 10']);

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function fmtILDate(iso) {
  const s = String(iso || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.split('-').reverse().join('.') : s;
}

export function isPlatformMacro(entry) {
  const brand = String(entry?.brand || '').trim();
  if (PLATFORM_MACRO_BRANDS.has(brand)) return true;
  return /^(Meta|Google|TikTok)(\s+Top\s*10)?$/i.test(brand);
}

export function extractAdIds(text) {
  const src = String(text || '');
  const ids = [];
  const seen = new Set();
  const re = /\b(?:CR\d{4,}|\d{13,20})\b/g;
  let m;
  while ((m = re.exec(src))) {
    if (!seen.has(m[0])) { seen.add(m[0]); ids.push(m[0]); }
  }
  return ids;
}

export function splitSentences(text) {
  const s = String(text || '').trim();
  if (!s) return [];
  const parts = s.split(/(?<=[.!?…])\s+/).map((x) => x.trim()).filter(Boolean);
  return parts.length ? parts : [s];
}

const TECH_RE = /q\s*=\s*<?id>?|q=<id>|\bq=\s|No ads match|HTTP\s*\d{3}|not found|Can't find ad|Pass B|לא אומת|לא אומתו|רשימה שנטענה|נטענה עד הסוף|נטענו עד הסוף|נטענו במלואן|רשימה ממוצה|הרשימה הממוצה|לא מוצתה|לא הוגדרה כממוצה|רשימה חלקית|לא נטענה עד הסוף|לא נטענו עד הסוף/i;

const INSIGHT_RE = /Top\s*10|הוק|פתיח|הצעה|מבצע|Brainy|נכנס|יצא|חזר|חדש|מנצח|הופסק|הופסקה|#\d/i;

export function isTechnicalSentence(sentence) {
  return TECH_RE.test(String(sentence || ''));
}

export function isPureTechnical(sentence) {
  const s = String(sentence || '');
  return isTechnicalSentence(s) && !INSIGHT_RE.test(s);
}

export function detectSignals(text) {
  const t = String(text || '');
  const out = [];
  const add = (id, label, tone) => { if (!out.some((s) => s.id === id)) out.push({ id, label, tone }); };
  if (/ללא שינוי|לא השתנ/.test(t)) add('unchanged', 'ללא שינוי', 'neutral');
  if (/נכנס[הו]? ל-?Top\s*10|נכנסה לראשונה ל-Top\s*10|נכנסו ל-Top\s*10|חזרה ל-?Top\s*10|נכנסה ל-Top\s*10/.test(t)) add('enter-top10', 'כניסה ל-Top 10', 'up');
  if (/יצא[ה]? מה-?Top\s*10|יצאה מה-Top\s*10|ירדה מ-Top\s*10|יצאו \(עדיין פעילות/.test(t)) add('exit-top10', 'יציאה מ-Top 10', 'down');
  if (/חזר[הו]? לפעילות|חזרו לרשימה כפעילות|חזרה לפעילות|חזרו פעילות|חזרה לפעילות/.test(t)) add('reactivated', 'חזרה לפעילות', 'up');
  if (/(הופסק|סומנ[הו] הופסק|סומנו הופסק|סומנה הופסקה)/.test(t) && /סבירות|בסבירות|\(סביר\)|סביר/.test(t)) add('paused-probable', 'הפסקה בסבירות', 'warn');
  else if (/הופסק|הופסקה|הופסקו/.test(t)) add('paused', 'הופסקה', 'down');
  if (/Brainy/.test(t)) add('brainy', 'תחרות ל-Brainy', 'alert');
  if (/הצעה חדשה|הצעות חדשות|הצעה:|מבצע|הנחה|משלוח חינם|1\+1/.test(t)) add('offer', 'הצעה חדשה', 'offer');
  if (/HTTP\s*500|HTTP\s*403|לא נטענה עד הסוף|לא נטענו במלואן|לא נטענו עד הסוף|סריקה חלקית|רשימה חלקית|רשימה לא נטענה/.test(t)) add('partial-scan', 'סריקה חלקית', 'muted');
  if (/חצ[והתה]{1,3}\s*(?:השבוע\s*)?90 יום|חצו 90 יום|חצתה 90 יום|חצתה השבוע 90/.test(t)) add('crossed-90', 'חציית 90 יום', 'up');
  return out;
}

const PRIMARY_INSIGHT_RE = /Top\s*10|#\d|הוק|פתיח|"[^"]{4,}"|״[^״]{4,}״|נכנס|יצא|חזר|הצעה|מבצע|Brainy/;

export function classifySentence(sentence) {
  const s = String(sentence || '');
  if (isTechnicalSentence(s) && !PRIMARY_INSIGHT_RE.test(s)) return 'tech';
  if (/Top\s*10|#\d/.test(s)) return 'top10';
  if (/הוק|פתיח|"[^"]{4,}"|״[^״]{4,}״/.test(s)) return 'hooks';
  if (/הצעה|מבצע|הנחה|משלוח חינם|1\+1|Brainy/.test(s)) return 'offers';
  return 'body';
}

const ROW_LABEL = {
  top10: 'Top 10 ושינוי עיקרי',
  hooks: 'מודעות, הוקים וציטוטים',
  offers: 'הצעות ותחרות',
  body: 'פירוט',
  tech: 'אימות וסריקה',
};

export function parseWinnerChange(entry) {
  const safe = entry && typeof entry === 'object' ? entry : {};
  const text = typeof safe.text === 'string' ? safe.text : '';
  const parsed = {
    date: String(safe.date || ''),
    brand: String(safe.brand || ''),
    platform: String(safe.platform || ''),
    id: safe.id == null || safe.id === '' ? null : String(safe.id),
    text,
    kind: isPlatformMacro(safe) ? 'platform' : 'brand',
    fallback: false,
    sentences: [],
    rows: [],
    tech: [],
    ids: [],
    signals: [],
  };
  try {
    if (!text.trim()) {
      parsed.fallback = true;
      return parsed;
    }
    const sentences = splitSentences(text);
    parsed.sentences = sentences;
    parsed.ids = extractAdIds([parsed.id, text].filter(Boolean).join(' '));
    parsed.signals = detectSignals(text);
    parsed.tech = sentences.filter((s) => classifySentence(s) === 'tech' || isTechnicalSentence(s));
    const grouped = new Map();
    const order = [];
    for (const sentence of sentences) {
      const key = classifySentence(sentence);
      if (key === 'tech') continue;
      if (!grouped.has(key)) { grouped.set(key, []); order.push(key); }
      grouped.get(key).push(sentence);
    }
    const rows = order.map((key) => ({ key, label: ROW_LABEL[key], sentences: grouped.get(key) }));
    const structured = parsed.signals.length > 0 || parsed.tech.length > 0 || rows.some((r) => r.key !== 'body') || sentences.length > 1;
    if (!structured) {
      parsed.fallback = true;
      parsed.rows = [{ key: 'body', label: ROW_LABEL.body, sentences: sentences.length ? sentences : [text] }];
    } else {
      parsed.rows = rows;
    }
    return parsed;
  } catch {
    parsed.fallback = true;
    parsed.sentences = text ? [text] : [];
    parsed.rows = text ? [{ key: 'body', label: ROW_LABEL.body, sentences: [text] }] : [];
    parsed.ids = extractAdIds([parsed.id, text].filter(Boolean).join(' '));
    parsed.signals = [];
    parsed.tech = [];
    return parsed;
  }
}

export function sortWinnerChanges(entries) {
  return (entries || []).slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

export function groupWinnerChanges(entries) {
  const groups = [];
  for (const entry of sortWinnerChanges(entries)) {
    const last = groups[groups.length - 1];
    if (!last || last.date !== entry.date) groups.push({ date: entry.date, items: [entry] });
    else last.items.push(entry);
  }
  return groups;
}

const RICH_RE = /(q\s*=\s*<id>|q=<id>|No ads match|Can't find ad|not found(?: in region)?|HTTP\s*\d{3}|\bCR\d{4,}\b|\b\d{13,20}\b|\b\d{1,2}\.\d{1,2}\.\d{4}\b)/gi;

export function formatRichText(text, { platform, lib } = {}) {
  const src = String(text || '');
  let out = '';
  let last = 0;
  RICH_RE.lastIndex = 0;
  let m;
  while ((m = RICH_RE.exec(src))) {
    out += esc(src.slice(last, m.index));
    const tok = m[0];
    if (/^\d{13,20}$/.test(tok) && platform === 'meta' && typeof lib === 'function') {
      out += `<a class="wc-id" href="${esc(lib(tok))}" target="_blank" rel="noopener noreferrer" dir="ltr">${esc(tok)}</a>`;
    } else if (/^(?:CR\d{4,}|\d{13,20})$/i.test(tok)) {
      out += `<bdi class="wc-id" dir="ltr">${esc(tok)}</bdi>`;
    } else {
      out += `<bdi class="wc-ltr" dir="ltr">${esc(tok)}</bdi>`;
    }
    last = m.index + tok.length;
  }
  out += esc(src.slice(last));
  return out;
}

function idChip(id, platform, lib) {
  if (!id) return '';
  if (platform === 'meta' && /^\d{13,20}$/.test(id) && typeof lib === 'function') {
    return `<a class="wc-id" href="${esc(lib(id))}" target="_blank" rel="noopener noreferrer" dir="ltr">${esc(id)}</a>`;
  }
  return `<bdi class="wc-id" dir="ltr">${esc(id)}</bdi>`;
}

function searchBlob(parsed) {
  return [parsed.date, fmtILDate(parsed.date), parsed.brand, parsed.platform, parsed.id, parsed.text, ...(parsed.ids || [])]
    .filter(Boolean).join(' ');
}

export function renderWinnerCard(entry, { lib, showDate = false } = {}) {
  const parsed = parseWinnerChange(entry);
  const plat = parsed.platform;
  const platLabel = PLATFORM_LABEL[plat] || plat;
  const kind = parsed.kind;
  const brandDiffers = parsed.brand && parsed.brand !== platLabel;
  const signals = parsed.signals.map((s) => `<span class="wc-sig wc-sig-${esc(s.tone)}">${esc(s.label)}</span>`).join('');
  const ids = parsed.ids.map((id) => idChip(id, plat, lib)).join('');
  const rows = parsed.rows.length
    ? parsed.rows.map((row) => `<div class="wc-row"><div class="wc-k">${esc(row.label)}</div><div class="wc-v">${row.sentences.map((s) => `<p>${formatRichText(s, { platform: plat, lib })}</p>`).join('')}</div></div>`).join('')
    : '<p class="wc-fallback-note">עיקר העדכון נמצא בהערות האימות ובטקסט המלא.</p>';
  const tech = parsed.tech.length
    ? `<details class="wc-tech"><summary>הערות אימות וסריקה (${parsed.tech.length})</summary><div class="wc-tech-body">${parsed.tech.map((s) => `<p>${formatRichText(s, { platform: plat, lib })}</p>`).join('')}</div></details>`
    : '';
  const fallbackNote = parsed.fallback ? '<p class="wc-fallback-note">הטקסט מוצג במלואו כי המבנה לא זוהה כפורמט השבועי הרגיל.</p>' : '';
  const full = `<details class="wc-full"><summary>הטקסט המלא</summary><p>${formatRichText(parsed.text, { platform: plat, lib })}</p></details>`;
  return `<article class="wc-card${parsed.fallback ? ' wc-fallback' : ''}" data-date="${esc(parsed.date)}" data-kind="${esc(kind)}" data-brand="${esc(parsed.brand)}" data-platform="${esc(plat)}" data-search="${esc(searchBlob(parsed))}">
    <header class="wc-head">
      <span class="chip plat-${esc(plat)}">${esc(platLabel)}</span>
      ${brandDiffers ? `<h3 class="wc-brand"><bdi>${esc(parsed.brand)}</bdi></h3>` : `<h3 class="wc-brand visually-hidden">${esc(parsed.brand)}</h3>`}
      ${showDate ? `<time class="wc-date" datetime="${esc(parsed.date)}" dir="ltr">${esc(fmtILDate(parsed.date))}</time>` : ''}
    </header>
    ${signals ? `<div class="wc-sigs">${signals}</div>` : ''}
    ${fallbackNote}
    <div class="wc-rows">${rows}</div>
    ${ids ? `<div class="wc-ids" aria-label="מזהי מודעות">${ids}</div>` : ''}
    ${tech}
    ${full}
  </article>`;
}

export function renderWinnerChangesPanel(entries, { lib, section } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const groups = groupWinnerChanges(list);
  const brands = [...new Set(list.filter((e) => !isPlatformMacro(e)).map((e) => e.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'he'));
  const dates = groups.map((g) => g.date);
  const weekOpts = `<option value="" selected>כל השבועות</option>` + dates.map((d) => `<option value="${esc(d)}">${esc(fmtILDate(d))}</option>`).join('');
  const brandOpts = `<option value="all" selected>הכל</option><option value="platform">פלטפורמות</option><option value="brand">מותגים</option>`
    + brands.map((b) => `<option value="brand:${esc(b)}">${esc(b)}</option>`).join('');
  const toolbar = list.length ? `<div class="wc-toolbar" role="region" aria-label="סינון שינויים במנצחות">
    <label class="wc-pair"><span>שבוע</span><select id="wc-week" aria-label="סינון לפי שבוע">${weekOpts}</select></label>
    <label class="wc-pair"><span>תצוגה</span><select id="wc-kind" aria-label="סינון לפי פלטפורמה או מותג">${brandOpts}</select></label>
    <label class="wc-pair wc-search-pair"><span>חיפוש</span><input id="wc-search" type="search" placeholder="חיפוש" aria-label="חיפוש בשינויים במנצחות"></label>
    <button type="button" class="fbtn wc-expand" id="wc-expand" aria-pressed="false">הרחב שבועות</button>
    <p class="wc-count" id="wc-count">${list.length} עדכונים</p>
  </div>
  <p class="media-empty wc-empty" id="wc-empty" hidden role="status">אין עדכונים להצגה לפי הסינון שנבחר.</p>` : '';

  const body = groups.map((g, idx) => {
    const platforms = g.items.filter((e) => isPlatformMacro(e));
    const brandsInWeek = g.items.filter((e) => !isPlatformMacro(e));
    const open = idx < 2 ? ' open' : '';
    return `<section class="wc-week" data-date="${esc(g.date)}">
      <details class="wc-week-box"${open}>
        <summary class="wc-week-sum"><span class="wc-week-date" dir="ltr">${esc(fmtILDate(g.date))}</span><span class="wc-week-n">${g.items.length} עדכונים</span></summary>
        ${platforms.length ? `<h3 class="wc-h">סיכומי פלטפורמה</h3><div class="wc-grid wc-grid-plat">${platforms.map((e) => renderWinnerCard(e, { lib, showDate: false })).join('')}</div>` : ''}
        ${brandsInWeek.length ? `<h3 class="wc-h">שינויים לפי מותג</h3><div class="wc-grid">${brandsInWeek.map((e) => renderWinnerCard(e, { lib, showDate: false })).join('')}</div>` : ''}
      </details>
    </section>`;
  }).join('');

  const inner = list.length
    ? `<p class="scope">עדכוני מנצחות שבועיים לפי תאריך, עם סיכומי פלטפורמה בנפרד מכרטיסי המותגים.</p>${toolbar}<div class="wc-feed" id="wc-feed">${body}</div>`
    : '<p class="fine">אין עדיין שינויים במנצחות.</p>';

  if (typeof section === 'function') return section('winners', 'שינויים במנצחות', inner);
  return inner;
}

export function visibleText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/?(?:p|div|article|header|section|h[1-6]|li|ul|ol|summary|details|br|time)\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function missingTokens(source, html) {
  const vis = visibleText(html);
  const tokens = String(source || '').split(/\s+/).filter(Boolean);
  return tokens.filter((tok) => !vis.includes(tok));
}
