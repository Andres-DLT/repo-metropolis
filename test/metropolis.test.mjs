import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseRepoInput, detectLanguage, extractImports, fetchGitHubRepo, RepoError } from '../src/github.js';
import { squarifyTreemap, buildCityPlan, evaluateBuildingAtCommit } from '../src/layout.js';
import { I18N, createTranslator, format } from '../src/i18n.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('parseRepoInput acepta slug owner/repo y URLs de GitHub con o sin protocolo', () => {
  assert.deepEqual(parseRepoInput('Andres-DLT/micro-gpt-cristal'), {
    owner: 'Andres-DLT',
    repo: 'micro-gpt-cristal',
  });
  assert.deepEqual(parseRepoInput('https://github.com/Andres-DLT/repo-metropolis.git/'), {
    owner: 'Andres-DLT',
    repo: 'repo-metropolis',
  });
  assert.deepEqual(parseRepoInput('https://github.com/pallets/flask/tree/main/src'), {
    owner: 'pallets',
    repo: 'flask',
  });
  assert.deepEqual(parseRepoInput('github.com/preactjs/preact'), {
    owner: 'preactjs',
    repo: 'preact',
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

test('fetchGitHubRepo opera sin token y maneja 403/429/404 con RepoError tipado', async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. Carga pública sin token (sin cabecera Authorization)
    const seenAuth = [];
    globalThis.fetch = async (url, opts = {}) => {
      seenAuth.push(opts?.headers?.Authorization || null);
      if (String(url).includes('/repos/demo/pkg/git/trees/')) {
        return new Response(
          JSON.stringify({
            tree: [
              { type: 'blob', path: 'src/index.js', size: 800 },
              { type: 'blob', path: 'src/util.js', size: 500 },
            ],
          }),
          { status: 200 }
        );
      }
      if (String(url).includes('/repos/demo/pkg/commits')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (String(url).includes('/repos/demo/pkg')) {
        return new Response(JSON.stringify({ default_branch: 'main', html_url: 'https://github.com/demo/pkg' }), {
          status: 200,
        });
      }
      return new Response("import './util.js';\nconsole.log(1);\n", { status: 200 });
    };

    const snap = await fetchGitHubRepo('demo/pkg');
    assert.equal(snap.id, 'demo/pkg');
    assert.equal(snap.files.length, 2);
    assert.equal(snap.bridges.length, 1);
    assert.equal(snap.commits[0].messageKey, 'commitCurrentState');
    assert.ok(seenAuth.every((a) => a === null), 'Sin token no debe enviarse cabecera Authorization');

    // 2. Rate limit 403 sin token -> errRate con timestamp de reinicio
    globalThis.fetch = async () =>
      new Response('rate limit', { status: 403, headers: { 'x-ratelimit-reset': '1766620800' } });
    await assert.rejects(
      () => fetchGitHubRepo('demo/pkg'),
      (err) => err instanceof RepoError && err.code === 'errRate' && err.vars.reset instanceof Date
    );

    // 3. Rate limit 429 con token -> errRateToken
    globalThis.fetch = async () => new Response('too many', { status: 429 });
    await assert.rejects(
      () => fetchGitHubRepo('demo/pkg', { token: 'ghp_test' }),
      (err) => err instanceof RepoError && err.code === 'errRateToken' && err.vars.hasToken === true
    );

    // 4. 404 -> errNotFound
    globalThis.fetch = async () => new Response('not found', { status: 404 });
    await assert.rejects(
      () => fetchGitHubRepo('demo/missing'),
      (err) => err instanceof RepoError && err.code === 'errNotFound' && err.vars.slug === 'demo/missing'
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Paridad 100% ES/EN: claves, interpolación, atributos DOM y cero fugas de español en EN', async () => {
  const esKeys = Object.keys(I18N.es).sort();
  const enKeys = Object.keys(I18N.en).sort();
  assert.deepEqual(esKeys, enKeys, 'Las claves i18n en ES y EN deben coincidir exactamente');

  // Interpolación y traductor
  assert.equal(format('Step {n} of {total}', { n: 2, total: 3 }), 'Step 2 of 3');
  const tr = createTranslator('en');
  assert.equal(tr.t('inspDistrict'), 'District');
  assert.equal(tr.t('rootDistrict'), 'root');
  tr.setLang('es');
  assert.equal(tr.t('inspDistrict'), 'Distrito');
  assert.equal(tr.t('rootDistrict'), 'raíz');

  // Ningún texto en I18N.en debe contener acentos españoles ni términos de UI sin traducir
  const spanishLeakRe = /[áéíóúñÁÉÍÓÚÑ¿¡]|\b(Distrito|Lenguaje|Importa|Importado|Puentes|Estable|Aislado|Cargando|Siguiente|Saltar|Construir|Estado actual|raíz|Copiar enlace|archivos|Repositorio|Laboratorio|Guiado|Noche|Día)\b/;
  for (const [key, val] of Object.entries(I18N.en)) {
    assert.ok(typeof val === 'string' && val.length > 0, `Clave EN vacía: ${key}`);
    assert.ok(!spanishLeakRe.test(val), `Posible texto en español dentro de I18N.en.${key}: "${val}"`);
  }

  const html = await fs.readFile(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = await fs.readFile(path.join(ROOT, 'src/app.js'), 'utf8');
  const githubJs = await fs.readFile(path.join(ROOT, 'src/github.js'), 'utf8');

  // Todos los data-i18n, data-i18n-aria y data-i18n-placeholder deben existir en ES y EN
  for (const attr of ['data-i18n', 'data-i18n-aria', 'data-i18n-placeholder']) {
    const re = new RegExp(`${attr}="([^"]+)"`, 'g');
    for (const [, key] of html.matchAll(re)) {
      assert.ok(key in I18N.es && key in I18N.en, `Clave ${attr} faltante en ES/EN: ${key}`);
    }
  }

  // Ningún elemento con aria-label o placeholder en index.html debe carecer de data-i18n-*
  for (const [tag] of html.matchAll(/<[^>]+(?:aria-label|placeholder)="[^"]+"[^>]*>/g)) {
    if (tag.includes('aria-label=')) {
      assert.ok(tag.includes('data-i18n-aria='), `Elemento con aria-label sin data-i18n-aria: ${tag}`);
    }
    if (tag.includes('placeholder=')) {
      assert.ok(tag.includes('data-i18n-placeholder='), `Elemento con placeholder sin data-i18n-placeholder: ${tag}`);
    }
  }

  // Todas las claves dinámicas invocadas en src/app.js y src/github.js deben existir en ES y EN
  for (const [, key] of appJs.matchAll(/(?:\bi18n\.t|\bt)\('([a-zA-Z0-9_]+)'/g)) {
    assert.ok(key in I18N.es && key in I18N.en, `Clave t('${key}') en src/app.js faltante en ES/EN`);
  }
  for (const [, key] of githubJs.matchAll(/(?:RepoError|onProgress)\('([a-zA-Z0-9_]+)'/g)) {
    assert.ok(key in I18N.es && key in I18N.en, `Clave '${key}' en src/github.js faltante en ES/EN`);
  }
});

test('Auditoría DOM, OG/Twitter, portafolio, tour, cargador público sin token y CSS móvil/a11y', async () => {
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

  const html = await fs.readFile(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = await fs.readFile(path.join(ROOT, 'src/app.js'), 'utf8');
  const css = await fs.readFile(path.join(ROOT, 'css/styles.css'), 'utf8');

  // Integridad de IDs y drawers de ayuda
  const htmlIds = new Set(Array.from(html.matchAll(/\bid="([^"]+)"/g), (m) => m[1]));
  for (const [, refId] of appJs.matchAll(/\bid\('([^']+)'\)/g)) {
    assert.ok(htmlIds.has(refId), `ID faltante en index.html: ${refId}`);
  }
  for (const [, helpId] of html.matchAll(/data-help="([^"]+)"/g)) {
    assert.ok(htmlIds.has(helpId), `Drawer de ayuda faltante en index.html: ${helpId}`);
  }

  // Meta tags OG & Twitter + archivo assets/og.png válido de 1200x630
  const ogUrl = 'https://andres-dlt.github.io/repo-metropolis/assets/og.png';
  assert.ok(html.includes(`property="og:image" content="${ogUrl}"`), 'og:image debe apuntar a assets/og.png');
  assert.ok(html.includes(`name="twitter:image" content="${ogUrl}"`), 'twitter:image debe apuntar a assets/og.png');
  assert.ok(html.includes('property="og:title"'), 'Falta og:title');
  assert.ok(html.includes('name="twitter:card" content="summary_large_image"'), 'Falta twitter:card');

  const pngBuf = await fs.readFile(path.join(ROOT, 'assets/og.png'));
  assert.deepEqual([...pngBuf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'assets/og.png debe ser PNG válido');
  const pngWidth = pngBuf.readUInt32BE(16);
  const pngHeight = pngBuf.readUInt32BE(20);
  assert.equal(pngWidth, 1200, 'og.png debe tener ancho 1200px');
  assert.equal(pngHeight, 630, 'og.png debe tener alto 630px');

  // Enlace al portafolio principal + 6 demos en .portfolio-strip
  const stripMatch = html.match(/<nav class="portfolio-strip"[\s\S]*?<\/nav>/);
  assert.ok(stripMatch, 'Falta nav.portfolio-strip');
  const strip = stripMatch[0];
  assert.ok(strip.includes('href="https://andres-dlt.github.io/"'), 'Falta enlace al inicio del portafolio');
  assert.ok(strip.includes('data-i18n="pfHome"'), 'El enlace al portafolio debe estar traducido con pfHome');
  const demoCount = (strip.match(/<a\s+href="https:\/\/andres-dlt\.github\.io\/[^"]+\/"/g) || []).length;
  assert.equal(demoCount, 6, 'Deben estar los 6 enlaces a demos junto al inicio del portafolio');

  // Tour de bienvenida con clave repo_metropolis_tour_v1 y 3 pasos
  assert.ok(appJs.includes("'repo_metropolis_tour_v1'"), 'El tour debe persistir en repo_metropolis_tour_v1');
  assert.ok(htmlIds.has('tour') && htmlIds.has('tour-next') && htmlIds.has('tour-skip'), 'Faltan controles del tour');

  // Cargador de repo público disponible en modo Guiado (sin lab-only) y token oculto en Lab (lab-only)
  assert.ok(/<form id="repo-form" class="repo-loader"/.test(html), 'repo-form debe estar visible en Guiado y Lab');
  assert.ok(/<label class="field-token lab-only">/.test(html), 'El campo de token debe estar solo en modo Lab');
  assert.ok((html.match(/class="repo-chip/g) || []).length >= 4, 'Debe incluir chips de ejemplos rápidos');

  // Cero dependencias externas de CDN para scripts (mantener vendor/three.min.js local)
  assert.ok(html.includes('<script src="vendor/three.min.js"></script>'), 'Debe usar vendor/three.min.js local');
  assert.ok(!/cdn\.jsdelivr|unpkg\.com|cdnjs\.cloudflare/.test(html), 'No debe añadir CDNs externos');

  // Reglas CSS de accesibilidad, responsive y reduced-motion
  assert.ok(css.includes(':focus-visible'), 'css/styles.css debe incluir anillos :focus-visible');
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'), 'Falta @media (prefers-reduced-motion: reduce)');
  assert.ok(css.includes('@media (max-width: 768px)'), 'Falta breakpoint <= 768px');
  assert.ok(css.includes('@media (max-width: 480px)'), 'Falta breakpoint <= 480px');
  assert.ok(css.includes('.skip-link'), 'Falta estilo para .skip-link');
  assert.ok(css.includes('.tour-overlay'), 'Falta estilo para .tour-overlay');
  assert.ok(css.includes('overflow-x: clip'), 'Falta protección overflow-x contra desbordamiento horizontal');
});
