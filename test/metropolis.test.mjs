import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseRepoInput, detectLanguage, extractImports } from '../src/github.js';
import { squarifyTreemap, buildCityPlan, evaluateBuildingAtCommit } from '../src/layout.js';
import { I18N } from '../src/i18n.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('parseRepoInput acepta slug owner/repo y URL completa de GitHub', () => {
  assert.deepEqual(parseRepoInput('Andres-DLT/micro-gpt-cristal'), {
    owner: 'Andres-DLT',
    repo: 'micro-gpt-cristal',
  });
  assert.deepEqual(parseRepoInput('https://github.com/Andres-DLT/repo-metropolis.git/'), {
    owner: 'Andres-DLT',
    repo: 'repo-metropolis',
  });
  assert.equal(parseRepoInput('no-valido'), null);
});

test('extractImports detecta dependencias reales de JS, Python y HTML', () => {
  const known = new Set([
    'index.html',
    'css/styles.css',
    'src/app.js',
    'src/utils/math.js',
    'pkg/core.py',
    'pkg/helper.py',
  ]);

  const jsDeps = extractImports('src/app.js', "import { x } from './utils/math.js';\nimport 'external';", known);
  assert.deepEqual(jsDeps, ['src/utils/math.js']);

  const pyDeps = extractImports('pkg/core.py', 'from .helper import run\nimport os\n', known);
  assert.deepEqual(pyDeps, ['pkg/helper.py']);

  const htmlDeps = extractImports('index.html', '<link href="css/styles.css"><script src="src/app.js"></script>', known);
  assert.deepEqual(htmlDeps, ['css/styles.css', 'src/app.js']);

  assert.equal(detectLanguage('main.tsx'), 'ts');
  assert.equal(detectLanguage('engine.py'), 'py');
});

test('squarifyTreemap y buildCityPlan generan distritos y edificios sin solapamiento', () => {
  const rect = { x: 0, z: 0, w: 60, d: 40 };
  const items = [100, 60, 40, 25, 15, 10].map((w, i) => ({ weight: w, data: i }));
  const cells = squarifyTreemap(items, rect);
  assert.equal(cells.length, items.length);

  // Suma de áreas exacta
  const totalArea = cells.reduce((s, c) => s + c.w * c.d, 0);
  assert.ok(Math.abs(totalArea - rect.w * rect.d) < 1e-6);

  // Sin solapamiento entre pares
  for (let i = 0; i < cells.length; i++) {
    for (let j = i + 1; j < cells.length; j++) {
      const a = cells[i];
      const b = cells[j];
      const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const overlapZ = Math.min(a.z + a.d, b.z + b.d) - Math.max(a.z, b.z);
      assert.ok(overlapX <= 1e-6 || overlapZ <= 1e-6, `Solapamiento entre celdas ${i} y ${j}`);
    }
  }

  const fakeSnap = {
    files: [
      { path: 'src/a.js', size: 3000, loc: 90, lang: 'js', churn: 4, birthCommit: 0 },
      { path: 'src/b.js', size: 6000, loc: 180, lang: 'js', churn: 2, birthCommit: 1 },
      { path: 'test/a.test.js', size: 1500, loc: 45, lang: 'js', churn: 1, birthCommit: 1 },
    ],
    bridges: [{ from: 'src/a.js', to: 'src/b.js' }],
    commits: [
      { sha: 'aaa1111', files: ['src/a.js'] },
      { sha: 'bbb2222', files: ['src/a.js', 'src/b.js', 'test/a.test.js'] },
    ],
  };

  const plan = buildCityPlan(fakeSnap);
  assert.equal(plan.districts.length, 2);
  assert.equal(plan.buildings.length, 3);
  assert.equal(plan.bridges.length, 1);

  const bBefore = evaluateBuildingAtCommit(plan.buildingByPath.get('src/b.js'), fakeSnap.commits, 0);
  assert.equal(bBefore.visible, false);
  const bAtBirth = evaluateBuildingAtCommit(plan.buildingByPath.get('src/b.js'), fakeSnap.commits, 1);
  assert.equal(bAtBirth.visible, true);
  assert.equal(bAtBirth.touchedNow, true);
});

test('data/showcase.json y auditoría DOM/i18n son completamente consistentes', async () => {
  const showcase = JSON.parse(await fs.readFile(path.join(ROOT, 'data/showcase.json'), 'utf8'));
  const slugs = Object.keys(showcase.repos);
  assert.equal(slugs.length, 3);
  for (const slug of slugs) {
    const r = showcase.repos[slug];
    assert.ok(r.files.length >= 10, `${slug}: muy pocos archivos`);
    assert.ok(r.commits.length >= 1, `${slug}: sin commits`);
    const plan = buildCityPlan(r);
    assert.ok(plan.buildings.length >= 10);
  }

  // Paridad exacta de claves ES y EN
  const esKeys = Object.keys(I18N.es).sort();
  const enKeys = Object.keys(I18N.en).sort();
  assert.deepEqual(esKeys, enKeys, 'Las claves i18n en ES y EN deben coincidir exactamente');

  const html = await fs.readFile(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = await fs.readFile(path.join(ROOT, 'src/app.js'), 'utf8');
  const htmlIds = new Set(Array.from(html.matchAll(/\bid="([^"]+)"/g), (m) => m[1]));
  for (const [, refId] of appJs.matchAll(/\bid\('([^']+)'\)/g)) {
    assert.ok(htmlIds.has(refId), `ID faltante en index.html: ${refId}`);
  }
  for (const [, helpId] of html.matchAll(/data-help="([^"]+)"/g)) {
    assert.ok(htmlIds.has(helpId), `Drawer de ayuda faltante en index.html: ${helpId}`);
  }
  for (const [, key] of html.matchAll(/data-i18n="([^"]+)"/g)) {
    assert.ok(key in I18N.es && key in I18N.en, `Clave i18n faltante: ${key}`);
  }
});
