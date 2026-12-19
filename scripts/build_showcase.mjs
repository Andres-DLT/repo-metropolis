/**
 * Genera data/showcase.json con instantáneas reales de 3 repositorios de Andres-DLT
 * (micro-gpt-cristal, carreteras-neuronales y fundamenta-rag) mediante `gh api`.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { detectLanguage, shouldIncludeFile, extractImports } from '../src/github.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.resolve(__dirname, '../data/showcase.json');

const SHOWCASE_REPOS = [
  'Andres-DLT/micro-gpt-cristal',
  'Andres-DLT/carreteras-neuronales',
  'Andres-DLT/fundamenta-rag',
];

function ghJson(endpoint) {
  const out = execFileSync('gh', ['api', endpoint], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  return JSON.parse(out);
}

function ghRaw(endpoint) {
  return execFileSync('gh', ['api', '-H', 'Accept: application/vnd.github.raw', endpoint], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
}

function snapshotRepo(slug) {
  const [owner, repo] = slug.split('/');
  const meta = ghJson(`repos/${slug}`);
  const branch = meta.default_branch || 'main';
  const tree = ghJson(`repos/${slug}/git/trees/${branch}?recursive=1`);

  const files = (tree.tree || [])
    .filter((item) => item.type === 'blob' && shouldIncludeFile(item.path, item.size))
    .slice(0, 180)
    .map((f) => ({
      path: f.path,
      size: f.size,
      loc: Math.max(8, Math.round(f.size / 34)),
      lang: detectLanguage(f.path),
      churn: 1,
      birthCommit: 0,
    }));

  const knownPaths = new Set(files.map((f) => f.path));

  // Commits reales (hasta 20 cronológicos)
  const commitsRaw = ghJson(`repos/${slug}/commits?sha=${branch}&per_page=20`);
  const chrono = [...commitsRaw].reverse();
  const commits = [];
  const fileChurn = new Map();
  const fileBirth = new Map();

  for (let i = 0; i < chrono.length; i++) {
    const c = chrono[i];
    let touched = [];
    try {
      const detail = ghJson(`repos/${slug}/commits/${c.sha}`);
      touched = (detail.files || [])
        .map((cf) => cf.filename)
        .filter((p) => knownPaths.has(p));
      for (const p of touched) {
        fileChurn.set(p, (fileChurn.get(p) || 0) + 1);
        if (!fileBirth.has(p)) fileBirth.set(p, i);
      }
    } catch {
      touched = [];
    }
    commits.push({
      sha: c.sha.slice(0, 7),
      date: (c.commit?.author?.date || '').slice(0, 10),
      author: c.commit?.author?.name || owner,
      message: (c.commit?.message || '').split('\n')[0].slice(0, 88),
      files: touched,
    });
  }

  // Extraer puentes reales de imports sobre los archivos fuente
  const bridges = [];
  const codeFiles = files.filter((f) => ['js', 'ts', 'py', 'html'].includes(f.lang) && f.size < 140000);
  for (const cf of codeFiles.slice(0, 45)) {
    try {
      const text = ghRaw(`repos/${slug}/contents/${cf.path}?ref=${branch}`);
      cf.loc = Math.max(1, text.split('\n').length);
      for (const to of extractImports(cf.path, text, knownPaths)) {
        bridges.push({ from: cf.path, to });
      }
    } catch {
      // Continuar
    }
  }

  for (const f of files) {
    f.churn = fileChurn.get(f.path) || 1;
    f.birthCommit = fileBirth.has(f.path) ? fileBirth.get(f.path) : 0;
  }

  console.log(
    `[${slug}] ${files.length} edificios · ${bridges.length} puentes · ${commits.length} commits`
  );

  return {
    id: slug,
    owner,
    repo,
    branch,
    description: meta.description || '',
    stars: meta.stargazers_count || 0,
    url: meta.html_url,
    files,
    bridges,
    commits,
  };
}

const repos = {};
for (const slug of SHOWCASE_REPOS) {
  repos[slug] = snapshotRepo(slug);
}

await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
const out = JSON.stringify({ generatedAt: new Date().toISOString(), repos });
await fs.writeFile(OUT_FILE, out, 'utf8');
console.log(`Guardado ${OUT_FILE} (${(out.length / 1024).toFixed(1)} KB)`);
