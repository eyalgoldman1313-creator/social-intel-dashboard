// Recover missing creative images from the PUBLIC ad libraries and store them in the repo (never hotlink).
//   node scripts/fetch-ad-images.mjs [--source meta|google] [--limit N] [--ids id1,id2 | --ids-file F]
//                                    [--batch N] [--include-blank] [--concurrency N]
//                                    [--scroll N] [--storage-state FILE]
// Meta: group missing cards by brand and open
//   facebook.com/ads/library/?view_all_page_id=<page id>  (most recent, active and all).
//   Sniff network bodies for "ad_archive_id":"<id>" plus original_image_url /
//   video_preview_image_url (video ads prefer the preview frame). Every wanted id for
//   that brand is matched in one pass. Page ids live in data/meta-page-ids.json.
//   ?id=<library id> is only a fallback: Facebook now loads the advertiser feed there
//   and the id appears as deeplinkAdID, so that URL alone reports "snapshot has no media url".
//   An anonymous session stops around 30 cards per load. A logged-in Playwright
//   storageState (META_STORAGE_STATE or --storage-state) can paginate further.
//   Never commit that file.
// Google: adstransparency.google.com creative page – screenshots the rendered creative.
// Writes public/creatives/<source>/<slug>.webp and updates data/creatives.json + data/top10.json.
// Progress is saved every --batch items (default 25) with atomic writes, and on SIGINT/SIGTERM, so an
// interrupted run keeps what it recovered; re-running skips items that already have a usable image.
// A local image under 1KB or ≤ 40px tall is treated as missing (same as no image). --include-blank is
// accepted and is the default. A blank file in the download cache is deleted and never reused.
// A recovered image is display-only: it does not change Top 10 rank (days, then variants).
// Needs Playwright locally (npm i --no-save playwright && npx playwright install chromium); not used at build time.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  ANON_CARD_CAP, REASON, absorbArchiveBody, browseUrls, bucketByBrand,
  groupMetaByBrand, idFallbackDecision, idLibraryUrl, loadPageMap, storageStateOption,
} from './meta-page-harvest.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { blankReason } = await import(pathToFileURL(join(root, 'scripts/check-images.mjs')).href);
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

export function atomicWriteJson(path, obj) {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(obj, null, 1) + '\n');
  renameSync(tmp, path); // same directory → atomic on POSIX
}

// A file that exists and is under 1KB or ≤ 40px tall. A missing path is not "blank" — the caller
// treats a missing file as a missing image separately.
export function isBlankFile(file) {
  return !!file && existsSync(file) && !!blankReason(file);
}

export function dropBlankCache(file) {
  if (!isBlankFile(file)) return false;
  rmSync(file, { force: true });
  return true;
}

// Local repo path for a card image. Remote URLs are not files. A leading slash is stripped so
// join() does not discard publicDir (POSIX join('/pub', '/creatives/a.webp') === '/creatives/a.webp').
export function localImageFile(publicDir, image) {
  if (!image || /^https?:/i.test(image) || /^\/\//.test(image)) return null;
  const rel = String(image).replace(/^\/+/, '');
  if (!rel || rel.split('/').includes('..')) return null;
  return join(publicDir, rel);
}

// True when the card should be fetched: no image, a remote URL is left alone, a missing local
// file is missing, and a blank local file is missing too (unless includeBlank is turned off).
export function imageNeedsFetch(it, publicDir, { includeBlank = true } = {}) {
  if (!it || !it.image) return true;
  if (/^https?:/i.test(it.image) || /^\/\//.test(it.image)) return false;
  const file = localImageFile(publicDir, it.image);
  if (!file || !existsSync(file)) return true;
  return includeBlank && isBlankFile(file);
}

export function selectTodo(items, { only = null, ids = null, includeBlank = true, limit = Infinity, publicDir = join(root, 'public') } = {}) {
  const want = ids ? new Set(ids) : null;
  const capped = Number.isFinite(limit) ? limit : Infinity;
  return (items || [])
    .filter((i) => i && i.library_id && ['meta', 'google'].includes(i.source) && (!only || i.source === only) && (!want || want.has(i.id)))
    .filter((i) => imageNeedsFetch(i, publicDir, { includeBlank }))
    .sort((a, b) => (b.days_active ?? -1) - (a.days_active ?? -1))
    .slice(0, capped);
}

function optOf(argv, name) {
  const i = argv.indexOf(name);
  if (i < 0) return null;
  const v = argv[i + 1];
  if (v == null || String(v).startsWith('--')) return null;
  return v;
}
function numOpt(argv, name, fallback, min) {
  const raw = optOf(argv, name);
  if (raw == null) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(min, n) : fallback;
}
// --include-blank is accepted. Blanks are already included: a blank image is a missing image.
export function cliOptions(argv) {
  return {
    only: optOf(argv, '--source'),
    limit: numOpt(argv, '--limit', Infinity, 0),
    batch: numOpt(argv, '--batch', 25, 1),
    concurrency: numOpt(argv, '--concurrency', 4, 1),
    scroll: numOpt(argv, '--scroll', 60, 1),
    includeBlank: true,
    ids: optOf(argv, '--ids') ? optOf(argv, '--ids').split(',').map((s) => s.trim()).filter(Boolean) : null,
  };
}
export function idsFromFile(argv, read = readFileSync) {
  const inline = optOf(argv, '--ids');
  if (inline) return inline.split(',').map((s) => s.trim()).filter(Boolean);
  const file = optOf(argv, '--ids-file');
  if (!file) return null;
  return read(file, 'utf8').split(/\s+/).filter(Boolean);
}

// Copy recovered images into every stored Top 10 week (display only, no re-rank).
// `touched` limits the walk to this run. A touched card whose image was rejected is cleared
// so a deleted blank is not left behind in the snapshot.
export function syncTop10(t, items, { touched = null } = {}) {
  const byId = new Map((items || []).map((i) => [i.id, i]));
  for (const w of Object.values(t?.weeks || {})) {
    for (const arr of [w.items, w.niche, ...(w.strips || []).map((s) => s.items)]) {
      for (const x of arr || []) {
        if (touched && !touched.has(x.id)) continue;
        const s = byId.get(x.id);
        if (!s) continue;
        if (s.image && x.image !== s.image) {
          x.image = s.image;
          x.imageMissing = false;
          delete x.imageMissingReason;
          if (x.format === 'unknown') x.format = s.format;
        } else if (touched && !s.image && s.imageMissing && x.image) {
          x.image = null;
          x.imageMissing = true;
          delete x.imageMissingReason;
        }
      }
    }
  }
  return t;
}

export function mergeMissingTsv(prevText, { items, attempted, fails }) {
  const still = new Set((items || []).filter((i) => !i.image).map((i) => i.id));
  const done = attempted || new Set();
  const keep = String(prevText || '').split('\n').slice(1).filter((l) => l && !done.has(l.split('\t')[0]) && still.has(l.split('\t')[0]));
  const rows = [...keep, ...(fails || [])];
  return 'id\tlibrary_url\treason\n' + rows.join('\n') + (rows.length ? '\n' : '');
}

// What to do with a compressed file. Blank output is not stored.
export function assignRecovered(it, { rel, fmt = null, blank = '', compressStatus = 0 } = {}) {
  if (compressStatus !== 0) return { ok: false, reason: 'invalid' };
  if (blank) {
    if (it.image === rel) { it.image = null; it.imageMissing = true; delete it.image_source; delete it.imageMissingReason; }
    return { ok: false, reason: 'blank' };
  }
  it.image = rel;
  it.imageMissing = false;
  delete it.imageMissingReason;
  it.image_source = it.source === 'meta' ? 'meta-ad-library' : 'google-ads-transparency';
  if (fmt && (!it.format || it.format === 'unknown')) it.format = fmt;
  return { ok: true };
}

async function main() {
  const args = process.argv.slice(2);
  const opt = cliOptions(args);
  const ids = idsFromFile(args);
  const statePath = storageStateOption(args, process.env);
  const CACHE = join(root, '.cache/ad-images');
  mkdirSync(CACHE, { recursive: true });
  const publicDir = join(root, 'public');
  const cpath = join(root, 'data/creatives.json');
  const tpath = join(root, 'data/top10.json');
  const tsv = join(root, 'data/missing-images.tsv');
  const data = JSON.parse(readFileSync(cpath, 'utf8'));
  const todo = selectTodo(data.items, { only: opt.only, ids, includeBlank: opt.includeBlank, limit: opt.limit, publicDir });
  console.log(`to fetch: ${todo.length}`);
  if (!todo.length) return;

  let pageMap = {};
  try { pageMap = loadPageMap(JSON.parse(readFileSync(join(root, 'data/meta-page-ids.json'), 'utf8'))); }
  catch (e) { console.warn(`meta page ids: ${String(e.message).slice(0, 160)}`); }

  let chromium;
  try { ({ chromium } = await import('playwright')); }
  catch { console.error('playwright not installed – see header'); process.exit(2); }

  let storageState = null;
  if (statePath) {
    if (existsSync(statePath)) {
      storageState = statePath;
      console.log('Meta: using logged-in storage state (Playwright reads it locally; this script does not copy or commit it)');
    } else console.warn(`Meta: storage state not found; continuing anonymous (~${ANON_CARD_CAP} cards per page)`);
  } else if (!opt.only || opt.only === 'meta') {
    console.log(`Meta: anonymous session, about ${ANON_CARD_CAP} cards per page. Set META_STORAGE_STATE or --storage-state <file> to paginate further.`);
  }

  const b = await chromium.launch();
  const ctx = await b.newContext({
    locale: 'en-US', viewport: { width: 1280, height: 1400 }, deviceScaleFactor: 1.5,
    ...(storageState ? { storageState } : {}),
  });

  let fixed = 0;
  let pending = 0;
  const fails = [];
  const attempted = new Set();
  const stillNeeds = (it) => imageNeedsFetch(it, publicDir, { includeBlank: opt.includeBlank });
  const save = () => {
    atomicWriteJson(cpath, data);
    if (existsSync(tpath)) atomicWriteJson(tpath, syncTop10(JSON.parse(readFileSync(tpath, 'utf8')), data.items, { touched: attempted }));
    const text = mergeMissingTsv(existsSync(tsv) ? readFileSync(tsv, 'utf8') : '', { items: data.items, attempted, fails });
    const tmp = `${tsv}.tmp-${process.pid}`;
    writeFileSync(tmp, text);
    renameSync(tmp, tsv);
    pending = 0;
    console.log(`saved: ${fixed} fixed, ${fails.length} failed, ${attempted.size}/${todo.length} done`);
  };
  let stopping = false;
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.once(sig, () => {
      stopping = true;
      console.log(`${sig}: saving progress…`);
      save();
    });
  }

  const apply = (it, r) => {
    attempted.add(it.id);
    if (!r?.file) { fails.push(`${it.id}\t${it.library_url || ''}\t${r?.err || 'no file'}`); return false; }
    const rel = `creatives/${it.source}/${slug(it.library_id)}.webp`;
    const out = join(publicDir, rel);
    mkdirSync(dirname(out), { recursive: true });
    const c = spawnSync('python3', [join(root, 'scripts/img_compress.py'), r.file, out, '900', '150']);
    const blank = c.status === 0 ? blankReason(out) : '';
    const decision = assignRecovered(it, { rel, fmt: r.fmt, blank, compressStatus: c.status });
    if (!decision.ok && decision.reason === 'invalid') {
      fails.push(`${it.id}\t${it.library_url || ''}\tdownload was not a valid image (deleted from cache, rerun)`);
      rmSync(r.file, { force: true });
      return false;
    }
    if (!decision.ok) {
      fails.push(`${it.id}\t${it.library_url || ''}\tblank image (${blank}) – not stored`);
      rmSync(r.file, { force: true });
      rmSync(out, { force: true });
      return false;
    }
    fixed++;
    return true;
  };
  const tick = () => { if (++pending >= opt.batch) save(); };

  async function downloadMeta(it, mediaUrl) {
    const out = join(CACHE, `meta-${it.library_id}.jpg`);
    if (dropBlankCache(out)) { /* blank cache is not a hit */ }
    if (existsSync(out)) return { file: out };
    try {
      const r = await ctx.request.get(mediaUrl, { timeout: 30000 });
      if (!r.ok()) return { err: `download ${r.status()}` };
      writeFileSync(out, await r.body());
      if (dropBlankCache(out)) return { err: 'blank image (download under 1KB or ≤ 40px tall)' };
      return { file: out };
    } catch (e) { return { err: String(e.message).slice(0, 120) }; }
  }

  async function harvestGroup(group) {
    const cards = group.items.filter((it) => it && it.library_id && stillNeeds(it));
    if (!cards.length || stopping) return;
    const want = new Set(cards.map((it) => String(it.library_id)));
    const byLid = new Map(cards.map((it) => [String(it.library_id), it]));
    const found = new Map();
    const drained = new Set();
    let archiveBodies = 0;
    console.log(`\n=== ${group.brand || '(no brand)'} pages ${(group.pageIds || []).join(',') || '—'} : want ${want.size} ===`);

    const drain = async () => {
      for (const [id, hit] of [...found]) {
        if (stopping) return;
        const it = byLid.get(id);
        if (!it || drained.has(id) || !stillNeeds(it)) continue;
        drained.add(id);
        const got = await downloadMeta(it, hit.url);
        apply(it, { ...got, fmt: hit.fmt || null });
        tick();
      }
    };

    const p = await ctx.newPage();
    p.on('response', async (r) => {
      try {
        const t = await r.text();
        if (t.includes('ad_archive_id')) archiveBodies++;
        absorbArchiveBody(t, want, found);
      } catch { /* body already consumed, or not text */ }
    });
    try {
      for (const pageId of group.pageIds || []) {
        if (found.size >= want.size || stopping) break;
        for (const url of browseUrls(pageId)) {
          if (found.size >= want.size || stopping) break;
          try {
            await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await p.waitForTimeout(3500);
            let stable = 0;
            let last = found.size;
            for (let i = 0; i < opt.scroll && found.size < want.size && stable < 6 && !stopping; i++) {
              await p.mouse.wheel(0, 8000);
              await p.waitForTimeout(800);
              if (found.size === last) stable++;
              else { stable = 0; last = found.size; }
            }
            const status = /[?&]active_status=active(?:&|$)/.test(url) ? 'active' : 'all';
            console.log(`  ${url.includes('relevancy_monthly_grouped') ? 'recent' : 'default'} ${status}: found ${found.size}/${want.size}`);
          } catch (e) { console.warn(`  browse failed: ${String(e.message).slice(0, 120)}`); }
        }
      }
      if (!storageState && found.size < want.size && (group.pageIds || []).length) {
        console.log(`  anonymous cap ~${ANON_CARD_CAP} cards per load; remaining ids need a logged-in storage state or were not in this page`);
      }
      await drain();

      let misses = 0;
      for (const it of cards) {
        if (stopping || !stillNeeds(it)) continue;
        const id = String(it.library_id);
        if (found.has(id)) { await drain(); continue; }
        if (!(group.pageIds || []).length && misses === 0) console.log(`  no page id for ${group.brand}; ?id= fallback only`);
        if (idFallbackDecision(misses) !== 'try') {
          attempted.add(it.id);
          fails.push(`${it.id}\t${it.library_url || ''}\t${(group.pageIds || []).length ? REASON.notInBrowse : REASON.noPage}`);
          tick();
          continue;
        }
        const before = archiveBodies;
        try {
          await p.goto(idLibraryUrl(id), { waitUntil: 'domcontentloaded', timeout: 60000 });
          for (let k = 0; k < 12 && !found.has(id) && !stopping; k++) await p.waitForTimeout(1000);
        } catch (e) {
          misses++;
          attempted.add(it.id);
          fails.push(`${it.id}\t${it.library_url || ''}\t${String(e.message).slice(0, 120)}`);
          tick();
          continue;
        }
        if (found.has(id)) { misses = 0; await drain(); continue; }
        misses++;
        attempted.add(it.id);
        fails.push(`${it.id}\t${it.library_url || ''}\t${archiveBodies > before ? REASON.noMedia : REASON.noSnapshot}`);
        tick();
      }
      await drain();
    } finally { await p.close().catch(() => {}); }
    save();
  }

  async function google(it) {
    const out = join(CACHE, `google-${it.library_id}.png`);
    if (dropBlankCache(out)) { /* blank cache is not a hit */ }
    if (existsSync(out)) return { file: out };
    if (!it.library_url) return { err: 'no library_url' };
    const p = await ctx.newPage();
    try {
      await p.goto(it.library_url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await p.waitForFunction(() => [...document.querySelectorAll('creative')].some((e) => { const r = e.getBoundingClientRect(); return r.width > 60 && r.height > 40; }), null, { timeout: 25000 }).catch(() => {});
      await p.waitForTimeout(2500);
      const clip = await p.evaluate(() => {
        for (const e of document.querySelectorAll('creative .creative-container, creative')) {
          const r = e.getBoundingClientRect();
          if (r.width > 60 && r.height > 40 && r.x > 0 && r.x + r.width < 1280) return { x: r.x, y: r.y, width: r.width, height: r.height };
        }
        return null;
      });
      if (!clip) return { err: 'no visible creative (removed / region-limited?)' };
      await p.screenshot({ path: out, clip });
      if (dropBlankCache(out)) return { err: 'blank image (screenshot under 1KB or ≤ 40px tall)' };
      return { file: out };
    } catch (e) { return { err: String(e.message).slice(0, 120) }; }
    finally { await p.close(); }
  }

  try {
    const metaTodo = todo.filter((i) => i.source === 'meta');
    const googleTodo = todo.filter((i) => i.source === 'google');
    if (metaTodo.length) {
      const { groups, unmapped } = groupMetaByBrand(metaTodo, pageMap);
      for (const group of [...groups, ...bucketByBrand(unmapped)]) {
        if (stopping) break;
        await harvestGroup(group);
      }
    }
    const q = [...googleTodo];
    await Promise.all(Array.from({ length: opt.concurrency }, async () => {
      while (q.length && !stopping) {
        const it = q.shift();
        if (!it) break;
        apply(it, await google(it));
        tick();
      }
    }));
  } finally {
    await b.close().catch(() => {});
    save();
  }
  console.log(`fixed ${fixed}, still missing ${fails.length} of this run (data/missing-images.tsv)${stopping ? ' – interrupted, re-run to continue' : ''}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
