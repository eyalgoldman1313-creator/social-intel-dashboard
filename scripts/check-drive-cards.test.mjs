import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  allowDropFromArgv, checkDriveCards, nextBaseline, readBaseline, runDriveCardCheck,
} from './check-drive-cards.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = join(root, 'scripts/check-drive-cards.mjs');
const DROPPED = 'tiktok-goom-065ae965';
const spec = 'https://drive.google.com/file/d/1U4buUSILyNDpO8Qelr-OgkFiIMEAbiTi/view';

function fixture(cards, baseline) {
  const dir = mkdtempSync(join(tmpdir(), 'drive-cards-'));
  mkdirSync(join(dir, 'data'), { recursive: true });
  const links = {};
  for (const card of cards) if (card.link) links[card.id] = { spec: card.link };
  writeFileSync(join(dir, 'data/creatives.json'), JSON.stringify({ items: cards.map(({ id, source = 'tiktok' }) => ({ id, source })) }) + '\n');
  writeFileSync(join(dir, 'data/drive-links.json'), JSON.stringify(links) + '\n');
  if (baseline) writeFileSync(join(dir, 'data/drive-linked-cards.json'), JSON.stringify({ ids: baseline }, null, 1) + '\n');
  return dir;
}

test('allow-drop accepts a repeated flag and a comma-separated list', () => {
  assert.deepEqual([...allowDropFromArgv(['--allow-drop', 'a,b', '--allow-drop=c', '--update-baseline'])].sort(), ['a', 'b', 'c']);
});

test('the guard fails when tiktok-goom-065ae965 is missing and passes with --allow-drop', () => {
  const dir = fixture([{ id: 'tiktok-other', link: spec }], [DROPPED, 'tiktok-other']);
  try {
    const missing = runDriveCardCheck(dir, []);
    assert.equal(missing.ok, false);
    assert.deepEqual(missing.missing, [DROPPED]);
    const allowed = runDriveCardCheck(dir, ['--allow-drop', DROPPED]);
    assert.equal(allowed.ok, true);
    assert.deepEqual(allowed.missing, []);
    const cli = spawnSync(process.execPath, [script, '--root', dir], { encoding: 'utf8' });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, new RegExp(DROPPED));
    const ok = spawnSync(process.execPath, [script, '--root', dir, `--allow-drop=${DROPPED}`], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--update-baseline only adds, and --allow-drop is what removes an id', () => {
  const dir = fixture([
    { id: 'tiktok-other', link: spec },
    { id: 'tiktok-new', link: spec },
  ], [DROPPED, 'tiktok-other']);
  try {
    const addedOnly = runDriveCardCheck(dir, ['--update-baseline']);
    assert.deepEqual(addedOnly.added, ['tiktok-new']);
    assert.deepEqual(addedOnly.dropped, []);
    assert.equal(addedOnly.ok, false);
    assert.deepEqual(addedOnly.missing, [DROPPED]);
    const written = readBaseline(readFileSync(join(dir, 'data/drive-linked-cards.json'), 'utf8'));
    assert.deepEqual(written, [DROPPED, 'tiktok-new', 'tiktok-other']);
    const dropped = nextBaseline(written, ['tiktok-other', 'tiktok-new'], new Set([DROPPED]));
    assert.deepEqual(dropped.dropped, [DROPPED]);
    assert.deepEqual(dropped.ids, ['tiktok-new', 'tiktok-other']);
    const applied = runDriveCardCheck(dir, ['--update-baseline', '--allow-drop', DROPPED]);
    assert.deepEqual(applied.dropped, [DROPPED]);
    assert.equal(applied.ok, true);
    assert.deepEqual(readBaseline(readFileSync(join(dir, 'data/drive-linked-cards.json'), 'utf8')), ['tiktok-new', 'tiktok-other']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checkDriveCards ignores an allowed id and reports every other missing id', () => {
  const result = checkDriveCards({
    baselineIds: [DROPPED, 'tiktok-goom-d178017e', 'meta-1'],
    creativeIds: new Set(['meta-1']),
    allowDrop: new Set([DROPPED]),
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.missing, ['tiktok-goom-d178017e']);
});

test('the committed baseline lists tiktok-goom-065ae965 and matches creatives.json', () => {
  const text = readFileSync(join(root, 'data/drive-linked-cards.json'), 'utf8');
  const ids = readBaseline(text);
  assert.ok(ids.includes(DROPPED));
  const result = runDriveCardCheck(root, []);
  assert.equal(result.ok, true);
  assert.equal(result.baselineIds.length, ids.length);
  assert.ok(result.baselineIds.length > 0);
});
