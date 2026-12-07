// Guard: every card id in data/drive-linked-cards.json must still exist in data/creatives.json.
// A weekly import that drops a Drive-linked card (spec/script) fails here instead of silently
// shrinking the set. npm test and npm run build both run this check.
//
//   node scripts/check-drive-cards.mjs
//   node scripts/check-drive-cards.mjs --allow-drop=tiktok-goom-065ae965
//   node scripts/check-drive-cards.mjs --allow-drop=id1,id2 --allow-drop=id3
//   node scripts/check-drive-cards.mjs --update-baseline
//   node scripts/check-drive-cards.mjs --allow-drop=tiktok-goom-065ae965 --update-baseline
//
// Adding cards: --update-baseline unions in ids that currently have a Drive link
// (data/drive-links.json or spec_url/script_url) and are still in creatives.json.
// It never removes an id on its own.
// Removing a card on purpose is the only shrink path: pass --allow-drop=<id> together
// with --update-baseline. Without --update-baseline, --allow-drop only exempts this run.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasDriveLinks } from './import-creatives.mjs';
import { loadDriveLinks } from './creatives.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const BASELINE_NOTE = 'Card ids with a Drive spec or script. npm test and npm run build fail if any id is missing from data/creatives.json. Add cards: node scripts/check-drive-cards.mjs --update-baseline (adds only). Drop an id: node scripts/check-drive-cards.mjs --allow-drop=<id> --update-baseline.';

export function allowDropFromArgv(argv) {
  const ids = new Set();
  const add = (raw) => { for (const id of String(raw || '').split(',')) if (id.trim()) ids.add(id.trim()); };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--allow-drop') add(argv[i + 1] && !String(argv[i + 1]).startsWith('--') ? argv[++i] : '');
    else if (a.startsWith('--allow-drop=')) add(a.slice('--allow-drop='.length));
  }
  return ids;
}

export function readBaseline(text) {
  const data = JSON.parse(String(text || '').replace(/^\uFEFF/, '') || '{}');
  const ids = Array.isArray(data) ? data : data.ids;
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !id)) throw new Error('drive-linked-cards: expected { ids: ["card-id", ...] }');
  return ids;
}

export function baselineDocument(ids) {
  return { note: BASELINE_NOTE, ids: [...new Set(ids)].sort() };
}

export function linkedCardIds(items, driveLinks) {
  const ids = [];
  const seen = new Set();
  for (const it of items || []) {
    if (!it || !it.id || seen.has(it.id) || !hasDriveLinks(it, driveLinks)) continue;
    seen.add(it.id);
    ids.push(it.id);
  }
  return ids.sort();
}

// missing = baseline ids absent from creatives and not listed in allowDrop.
export function checkDriveCards({ baselineIds, creativeIds, allowDrop = new Set() } = {}) {
  const present = creativeIds instanceof Set ? creativeIds : new Set(creativeIds || []);
  const allow = allowDrop instanceof Set ? allowDrop : new Set(allowDrop || []);
  const missing = [];
  for (const id of baselineIds || []) if (!present.has(id) && !allow.has(id)) missing.push(id);
  return { missing, ok: missing.length === 0 };
}

// Adds current linked ids. Removes an id only when it is in allowDrop.
export function nextBaseline(baselineIds, currentLinkedIds, allowDrop = new Set()) {
  const allow = allowDrop instanceof Set ? allowDrop : new Set(allowDrop || []);
  const next = new Set(baselineIds || []);
  const added = [];
  for (const id of currentLinkedIds || []) {
    if (!id || allow.has(id) || next.has(id)) continue;
    next.add(id);
    added.push(id);
  }
  const dropped = [];
  for (const id of allow) if (next.delete(id)) dropped.push(id);
  return { ids: [...next].sort(), added: added.sort(), dropped: dropped.sort() };
}

export function loadDriveCardState(dir) {
  const creatives = JSON.parse(readFileSync(join(dir, 'data/creatives.json'), 'utf8'));
  const items = Array.isArray(creatives.items) ? creatives.items : [];
  const driveLinks = loadDriveLinks(dir);
  const basePath = join(dir, 'data/drive-linked-cards.json');
  const baselineIds = existsSync(basePath) ? readBaseline(readFileSync(basePath, 'utf8')) : [];
  return { items, driveLinks, baselineIds, basePath, creativeIds: new Set(items.map((i) => i && i.id).filter(Boolean)) };
}

export function runDriveCardCheck(dir, argv) {
  const allowDrop = allowDropFromArgv(argv);
  const update = argv.includes('--update-baseline');
  const state = loadDriveCardState(dir);
  let baselineIds = state.baselineIds;
  let added = [];
  let dropped = [];
  if (update) {
    const current = linkedCardIds(state.items, state.driveLinks);
    const next = nextBaseline(baselineIds, current, allowDrop);
    added = next.added;
    dropped = next.dropped;
    baselineIds = next.ids;
    writeFileSync(state.basePath, JSON.stringify(baselineDocument(baselineIds), null, 1) + '\n');
    if (added.length) console.log(`drive cards baseline added ${added.length}: ${added.join(', ')}`);
    if (dropped.length) console.log(`drive cards baseline dropped ${dropped.length}: ${dropped.join(', ')}`);
    if (!added.length && !dropped.length) console.log('drive cards baseline already up to date');
  }
  const result = checkDriveCards({ baselineIds, creativeIds: state.creativeIds, allowDrop });
  if (!result.ok) {
    console.error(`drive cards: ${result.missing.length} baseline id(s) missing from data/creatives.json:`);
    for (const id of result.missing) console.error(`  - ${id}`);
    console.error('Refusing to shrink the baseline. Restore the card, or drop it on purpose: node scripts/check-drive-cards.mjs --allow-drop=<id> --update-baseline');
  } else console.log(`drive cards OK: ${baselineIds.length} baseline id(s) present in creatives.json`);
  return { ...result, baselineIds, added, dropped };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const rootArg = argv.indexOf('--root');
  const dir = rootArg >= 0 && argv[rootArg + 1] ? resolve(argv[rootArg + 1]) : root;
  const result = runDriveCardCheck(dir, argv);
  if (!result.ok) process.exit(1);
}
