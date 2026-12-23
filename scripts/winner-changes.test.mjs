import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseWinnerChange, renderWinnerCard, renderWinnerChangesPanel, groupWinnerChanges,
  extractAdIds, splitSentences, detectSignals, isPlatformMacro, missingTokens, visibleText, fmtILDate,
} from './winner-changes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(readFileSync(join(root, 'data/data.json'), 'utf8'));
const entries = data.winnerChanges || [];
const lib = (id) => `https://www.facebook.com/ads/library/?id=${id}`;

test('repo has weekly winner-change bullets to parse', () => {
  assert.ok(entries.length >= 80);
  assert.ok(entries.every((e) => e.date && e.brand && typeof e.text === 'string' && e.text.length));
});

test('real 21.12.2026 Mycolivia entry keeps Top 10, hook, ids and q= caveat', () => {
  const entry = entries.find((e) => e.date === '2026-12-21' && e.brand === 'Mycolivia');
  assert.ok(entry);
  const parsed = parseWinnerChange(entry);
  assert.equal(parsed.kind, 'brand');
  assert.equal(parsed.fallback, false);
  assert.ok(parsed.ids.includes('1446078710401700'));
  assert.ok(parsed.ids.includes('1927825494522210'));
  assert.ok(parsed.signals.some((s) => s.id === 'paused-probable'));
  assert.ok(parsed.tech.some((s) => /q=<id>|No ads match/.test(s)));
  assert.ok(parsed.rows[0].sentences[0].includes('Top 10'));
  const html = renderWinnerCard(entry, { lib });
  assert.deepEqual(missingTokens(entry.text, html), []);
  assert.match(html, /מה עושה את פטריות המרפא לקסם בריאותי/);
  assert.match(html, /dir="ltr"/);
  assert.match(html, /facebook.com\/ads\/library/);
});

test('platform macro summaries are classified apart from brand cards', () => {
  const meta = entries.find((e) => e.date === '2026-12-21' && e.brand === 'Meta');
  const google = entries.find((e) => e.date === '2026-12-21' && e.brand === 'Google');
  const tiktok = entries.find((e) => e.date === '2026-12-21' && e.brand === 'TikTok');
  const brand = entries.find((e) => e.date === '2026-12-21' && e.brand === 'GOOM');
  assert.equal(isPlatformMacro(meta), true);
  assert.equal(isPlatformMacro(google), true);
  assert.equal(isPlatformMacro(tiktok), true);
  assert.equal(isPlatformMacro(brand), false);
  const html = renderWinnerChangesPanel(entries, { lib });
  assert.match(html, /סיכומי פלטפורמה/);
  assert.match(html, /שינויים לפי מותג/);
  assert.match(html, /id="winners"|wc-feed/);
});

test('every source token, id, date, brand and caveat survives rendering', () => {
  const html = renderWinnerChangesPanel(entries, { lib });
  const vis = visibleText(html);
  for (const entry of entries) {
    const miss = missingTokens(entry.text, html);
    assert.deepEqual(miss, [], `${entry.date} ${entry.brand} lost: ${miss.slice(0, 8).join(' | ')}`);
    assert.ok(vis.includes(entry.brand), `missing brand ${entry.brand}`);
    assert.ok(vis.includes(fmtILDate(entry.date)), `missing date ${entry.date}`);
    if (entry.id) assert.ok(vis.includes(String(entry.id)), `missing entry id ${entry.id}`);
    for (const id of extractAdIds(entry.text)) {
      assert.ok(vis.includes(id), `missing ad id ${id} in ${entry.brand} ${entry.date}`);
    }
    if (/q=<id>/.test(entry.text)) assert.ok(vis.includes('q=<id>'));
    if (/No ads match/.test(entry.text)) assert.ok(vis.includes('No ads match'));
    if (/HTTP 500/.test(entry.text)) assert.ok(vis.includes('HTTP 500'));
  }
});

test('weeks are grouped newest first and older weeks start collapsed', () => {
  const groups = groupWinnerChanges(entries);
  assert.ok(groups.length >= 3);
  for (let i = 1; i < groups.length; i++) assert.ok(groups[i - 1].date >= groups[i].date);
  const html = renderWinnerChangesPanel(entries, { lib });
  const boxes = [...html.matchAll(/<details class="wc-week-box"([^>]*)>/g)];
  assert.equal(boxes.length, groups.length);
  assert.match(boxes[0][1], /\bopen\b/);
  assert.match(boxes[1][1], /\bopen\b/);
  assert.doesNotMatch(boxes[boxes.length - 1][1], /\bopen\b/);
});

test('unexpected future bullet formats fall back to a full-text card', () => {
  const weird = {
    date: '2026-12-28',
    brand: 'FutureBrand',
    platform: 'meta',
    id: '123456789012345',
    text: 'פורמט עתידי בלי נקודות ובלי מבנה מוכר עם מזהה 123456789012345',
  };
  const parsed = parseWinnerChange(weird);
  assert.equal(parsed.fallback, true);
  const html = renderWinnerCard(weird, { lib });
  assert.match(html, /wc-fallback/);
  assert.deepEqual(missingTokens(weird.text, html), []);
  assert.ok(visibleText(html).includes('123456789012345'));
  assert.ok(visibleText(html).includes('FutureBrand'));
});

test('splitSentences does not break dotted dates or drop trailing text', () => {
  const text = 'התחלה 12.03.2026, 284 ימים. חיפוש q=<id> החזיר No ads match. סוף בלי נקודה';
  const parts = splitSentences(text);
  assert.equal(parts.length, 3);
  assert.equal(parts.join(' '), text);
});

test('brand names such as Craftly are not treated as Google ad ids', () => {
  assert.deepEqual(extractAdIds('12 מנצחות סומנו הופסקו: Craftly 6, Wonders Teva 4'), []);
  assert.ok(extractAdIds('By Harmony CR041770 ו-EcoSupp CR12687546336862535681').includes('CR041770'));
});

test('platform headers do not repeat the platform name or the week date', () => {
  const meta = entries.find((e) => e.date === '2026-12-21' && e.brand === 'Meta');
  const html = renderWinnerCard(meta, { lib, showDate: false });
  assert.match(html, /<span class="chip plat-meta">Meta<\/span>/);
  assert.doesNotMatch(html, /<h3 class="wc-brand"><bdi>Meta<\/bdi><\/h3>/);
  assert.doesNotMatch(html, /class="wc-date"/);
  const brand = renderWinnerCard(entries.find((e) => e.date === '2026-12-21' && e.brand === 'Mycolivia'), { lib, showDate: false });
  assert.match(brand, /<h3 class="wc-brand"><bdi>Mycolivia<\/bdi><\/h3>/);
  assert.doesNotMatch(brand, /class="wc-date"/);
});

test('each sub-row label appears once and header ids stay out of the card chrome', () => {
  const google = entries.find((e) => e.date === '2026-12-21' && e.brand === 'Google');
  const parsed = parseWinnerChange(google);
  const labels = parsed.rows.map((r) => r.label);
  assert.equal(new Set(labels).size, labels.length);
  const html = renderWinnerCard(google, { lib });
  const header = html.match(/<header class="wc-head">[\s\S]*?<\/header>/)[0];
  assert.doesNotMatch(header, /CR12687546336862535681/);
  assert.match(html, /wc-ids/);
  assert.ok(visibleText(html).includes('CR12687546336862535681'));
});

test('verification sentences move into the scan disclosure and stay recoverable', () => {
  const meta = entries.find((e) => e.date === '2026-12-21' && e.brand === 'Meta');
  const parsed = parseWinnerChange(meta);
  assert.ok(parsed.tech.some((s) => /q=<id>/.test(s) && /No ads match/.test(s)));
  assert.equal(parsed.rows.some((r) => r.sentences.some((s) => /No ads match/.test(s))), false);
  const html = renderWinnerCard(meta, { lib });
  const main = html.match(/<div class="wc-rows">[\s\S]*?<\/div>\s*<div class="wc-ids"|<div class="wc-rows">[\s\S]*?<\/div>\s*<details/)[0];
  assert.doesNotMatch(main, /No ads match/);
  assert.match(html, /הערות אימות וסריקה/);
  assert.match(html, /הטקסט המלא/);
  assert.deepEqual(missingTokens(meta.text, html), []);
});

test('signals are extracted only when the source text actually contains them', () => {
  assert.deepEqual(detectSignals('אין כאן שום סימן מוכר').map((s) => s.id), []);
  const goom = entries.find((e) => e.date === '2026-12-21' && e.brand === 'GOOM');
  const ids = detectSignals(goom.text).map((s) => s.id);
  assert.ok(ids.includes('unchanged'));
  assert.equal(ids.includes('brainy'), false);
});
