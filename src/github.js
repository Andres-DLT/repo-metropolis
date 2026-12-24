/**
 * Cliente ligero de GitHub REST API + detector de lenguajes + extractor de
 * puentes de dependencia (ES imports, CommonJS require, Python import/from, HTML).
 */

export const LANGUAGES = {
  js: { id: 'js', label: 'JavaScript', color: '#D49A2A', darkColor: '#E5B24C', roof: 'stepped' },
  ts: { id: 'ts', label: 'TypeScript', color: '#2B6CB0', darkColor: '#5C98DC', roof: 'spire' },
  py: { id: 'py', label: 'Python', color: '#1B7A6E', darkColor: '#49B3A9', roof: 'pavilion' },
  css: { id: 'css', label: 'CSS / Style', color: '#C2451F', darkColor: '#E06D49', roof: 'flat' },
  html: { id: 'html', label: 'HTML / UI', color: '#B85C38', darkColor: '#DC7F59', roof: 'skylight' },
  sys: { id: 'sys', label: 'Rust / Go / C', color: '#5A4A42', darkColor: '#9C8A7E', roof: 'spire' },
  data: { id: 'data', label: 'JSON / Config', color: '#6E685C', darkColor: '#9E9689', roof: 'flat' },
  docs: { id: 'docs', label: 'Markdown / Docs', color: '#4B6584', darkColor: '#7B98B8', roof: 'flat' },
  other: { id: 'other', label: 'Other', color: '#8C8477', darkColor: '#ABA395', roof: 'flat' },
};

const IGNORED_PREFIXES = [
  'node_modules/',
  '.git/',
  'dist/',
  'build/',
  '_site/',
  '.next/',
  '__pycache__/',
  'vendor/',
];

const IGNORED_EXT = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'woff', 'woff2', 'ttf', 'eot',
  'mp3', 'mp4', 'wav', 'zip', 'tar', 'gz', 'pdf', 'lock', 'bin', 'wasm',
]);

export function detectLanguage(filePath) {
  const name = filePath.split('/').pop().toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop() : '';
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs' || ext === 'jsx') return 'js';
  if (ext === 'ts' || ext === 'tsx') return 'ts';
  if (ext === 'py') return 'py';
  if (ext === 'css' || ext === 'scss' || ext === 'less') return 'css';
  if (ext === 'html' || ext === 'htm' || ext === 'svg') return 'html';
  if (['rs', 'go', 'c', 'h', 'cpp', 'hpp', 'java', 'kt', 'swift'].includes(ext)) return 'sys';
  if (['json', 'yml', 'yaml', 'toml', 'ini', 'env', 'xml', 'csv'].includes(ext)) return 'data';
  if (['md', 'txt', 'rst', 'mdx'].includes(ext) || name === 'license') return 'docs';
  return 'other';
}

export function shouldIncludeFile(filePath, size = 0) {
  if (!filePath || size === 0) return false;
  for (const pref of IGNORED_PREFIXES) {
    if (filePath.startsWith(pref) || filePath.includes(`/${pref}`)) return false;
  }
  const base = filePath.split('/').pop().toLowerCase();
  if (base === 'package-lock.json' || base === 'yarn.lock' || base === 'pnpm-lock.yaml') return false;
  const ext = base.includes('.') ? base.split('.').pop() : '';
  if (IGNORED_EXT.has(ext)) return false;
  return true;
}

/**
 * Normaliza una entrada del usuario (`owner/repo` o URL de GitHub) a `{ owner, repo }`.
 */
export function parseRepoInput(raw) {
  const cleaned = String(raw || '').trim().replace(/\/+$/, '');
  const urlMatch = cleaned.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s?#]+)/i);
  if (urlMatch) return { owner: urlMatch[1], repo: urlMatch[2].replace(/\.git$/i, '') };
  const slugMatch = cleaned.replace(/\.git$/i, '').match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (slugMatch) return { owner: slugMatch[1], repo: slugMatch[2] };
  return null;
}

function resolveRelativePath(fromFile, spec, knownSet) {
  const fromDir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '';
  const parts = fromDir ? fromDir.split('/') : [];
  const specParts = spec.replace(/^\.\//, '').split('/');

  if (spec.startsWith('/')) {
    parts.length = 0;
    specParts.shift();
  } else if (spec.startsWith('..') || spec.startsWith('.')) {
    for (const seg of spec.split('/')) {
      if (seg === '.' || seg === '') continue;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    }
    const base = parts.join('/');
    return matchKnownFile(base, knownSet);
  }

  const candidate = [...parts, ...specParts].join('/');
  return matchKnownFile(candidate, knownSet) || matchKnownFile(spec.replace(/^\//, ''), knownSet);
}

function matchKnownFile(candidate, knownSet) {
  if (!candidate) return null;
  if (knownSet.has(candidate)) return candidate;
  for (const ext of ['.js', '.mjs', '.ts', '.tsx', '.jsx', '.py', '.css', '.json']) {
    if (knownSet.has(candidate + ext)) return candidate + ext;
  }
  for (const idx of ['/index.js', '/index.ts', '/__init__.py']) {
    if (knownSet.has(candidate + idx)) return candidate + idx;
  }
  return null;
}

/**
 * Extrae dependencias internas reales (puentes entre edificios) de un archivo fuente.
 * @param {string} filePath
 * @param {string} content
 * @param {Set<string>} knownPaths
 * @returns {string[]} Lista ordenada de rutas destino existentes en el repositorio
 */
export function extractImports(filePath, content, knownPaths) {
  if (!content) return [];
  const found = new Set();
  const lang = detectLanguage(filePath);

  if (lang === 'js' || lang === 'ts') {
    const patterns = [
      /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g,
      /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
      /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    ];
    for (const re of patterns) {
      let m;
      while ((m = re.exec(content)) !== null) {
        const spec = m[1];
        if (!spec.startsWith('.') && !spec.startsWith('/')) continue;
        const target = resolveRelativePath(filePath, spec, knownPaths);
        if (target && target !== filePath) found.add(target);
      }
    }
  } else if (lang === 'py') {
    const fromRe = /^\s*from\s+(\.*[\w.]*)\s+import\s+([\w,\s*]+)/gm;
    let m;
    while ((m = fromRe.exec(content)) !== null) {
      const mod = m[1];
      const dots = mod.match(/^\.+/)?.[0]?.length || 0;
      const rest = mod.slice(dots).replaceAll('.', '/');
      if (dots > 0) {
        const prefix = '../'.repeat(Math.max(0, dots - 1)) + (dots === 1 ? './' : '');
        const t = resolveRelativePath(filePath, prefix + rest, knownPaths);
        if (t && t !== filePath) found.add(t);
      } else {
        const t = matchKnownFile(rest, knownPaths);
        if (t && t !== filePath) found.add(t);
      }
    }
    const impRe = /^\s*import\s+([\w.]+)/gm;
    while ((m = impRe.exec(content)) !== null) {
      const t = matchKnownFile(m[1].replaceAll('.', '/'), knownPaths);
      if (t && t !== filePath) found.add(t);
    }
  } else if (lang === 'html') {
    const refRe = /(?:src|href)=["']([^"'#?]+)["']/g;
    let m;
    while ((m = refRe.exec(content)) !== null) {
      const spec = m[1];
      if (/^https?:\/\//i.test(spec)) continue;
      const target = resolveRelativePath(filePath, spec, knownPaths);
      if (target && target !== filePath) found.add(target);
    }
  }

  return Array.from(found).sort();
}

/**
 * Carga en vivo un repositorio público desde la API REST de GitHub.
 */
export class RepoError extends Error {
  constructor(code, vars = {}) {
    super(code);
    this.code = code;
    this.vars = vars;
  }
}

export async function fetchGitHubRepo(input, { token = '', onProgress = () => {} } = {}) {
  const parsed = parseRepoInput(input);
  if (!parsed) throw new RepoError('errFormat');
  const { owner, repo } = parsed;

  const headers = { Accept: 'application/vnd.github+json' };
  if (token && token.trim()) headers.Authorization = `Bearer ${token.trim()}`;

  const getJson = async (url) => {
    const res = await fetch(url, { headers });
    if (!res.ok) {
      if (res.status === 403 || res.status === 429) {
        const reset = Number(res.headers.get('x-ratelimit-reset')) || 0;
        const hasToken = Boolean(token && token.trim());
        throw new RepoError(hasToken ? 'errRateToken' : 'errRate', {
          reset: reset ? new Date(reset * 1000) : null,
          hasToken,
        });
      }
      if (res.status === 404) throw new RepoError('errNotFound', { slug: `${owner}/${repo}` });
      throw new RepoError('errHttp', { status: res.status });
    }
    return res.json();
  };

  onProgress('progMeta', { slug: `${owner}/${repo}` });
  const meta = await getJson(`https://api.github.com/repos/${owner}/${repo}`);
  const branch = meta.default_branch || 'main';

  onProgress('progTree', { branch });
  const treeResp = await getJson(
    `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`
  );

  const rawFiles = (treeResp.tree || [])
    .filter((item) => item.type === 'blob' && shouldIncludeFile(item.path, item.size))
    .slice(0, 260);

  if (!rawFiles.length) throw new RepoError('errEmpty');

  const files = rawFiles.map((f) => ({
    path: f.path,
    size: f.size,
    loc: Math.max(8, Math.round(f.size / 34)),
    lang: detectLanguage(f.path),
    churn: 1,
    birthCommit: 0,
  }));

  const knownPaths = new Set(files.map((f) => f.path));

  // Commits recientes para línea del tiempo y churn
  onProgress('progCommits');
  let commitsRaw = [];
  try {
    commitsRaw = await getJson(
      `https://api.github.com/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=24`
    );
  } catch {
    commitsRaw = [];
  }

  // Enriquecer hasta 6 commits sin token (o 18 con token) respetando cuota de API pública
  const chronological = [...commitsRaw].reverse();
  const detailCount = Math.min(token && token.trim() ? 18 : 6, chronological.length);
  const step = Math.max(1, Math.floor(chronological.length / Math.max(1, detailCount)));
  const commits = [];
  const fileChurn = new Map();
  const fileFirstSeen = new Map();

  for (let idx = 0; idx < chronological.length; idx++) {
    const c = chronological[idx];
    let touched = [];
    if (idx % step === 0 || idx === chronological.length - 1) {
      try {
        const detail = await getJson(`https://api.github.com/repos/${owner}/${repo}/commits/${c.sha}`);
        touched = (detail.files || [])
          .map((cf) => ({ path: cf.filename, status: cf.status, changes: cf.changes || 1 }))
          .filter((cf) => knownPaths.has(cf.path));
        for (const t of touched) {
          fileChurn.set(t.path, (fileChurn.get(t.path) || 0) + 1);
          if (!fileFirstSeen.has(t.path)) fileFirstSeen.set(t.path, idx);
        }
      } catch {
        touched = [];
      }
    }
    commits.push({
      sha: c.sha.slice(0, 7),
      date: (c.commit?.author?.date || '').slice(0, 10),
      author: c.commit?.author?.name || c.author?.login || 'dev',
      message: (c.commit?.message || '').split('\n')[0].slice(0, 90),
      files: touched.map((t) => t.path),
    });
  }

  // Extraer puentes de dependencia reales en los archivos de código principales
  onProgress('progImports');
  const codeFiles = files
    .filter((f) => ['js', 'ts', 'py', 'html'].includes(f.lang) && f.size < 120000)
    .sort((a, b) => b.size - a.size)
    .slice(0, token && token.trim() ? 28 : 14);

  const bridges = [];
  for (const cf of codeFiles) {
    try {
      const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${cf.path}`;
      const res = await fetch(rawUrl);
      if (!res.ok) continue;
      const text = await res.text();
      cf.loc = Math.max(1, text.split('\n').length);
      const deps = extractImports(cf.path, text, knownPaths);
      for (const to of deps) bridges.push({ from: cf.path, to });
    } catch {
      // Omitir si raw no está disponible
    }
  }

  for (const f of files) {
    f.churn = fileChurn.get(f.path) || 1;
    f.birthCommit = fileFirstSeen.has(f.path) ? fileFirstSeen.get(f.path) : 0;
  }

  return {
    id: `${owner}/${repo}`,
    owner,
    repo,
    branch,
    description: meta.description || '',
    stars: meta.stargazers_count || 0,
    url: meta.html_url || `https://github.com/${owner}/${repo}`,
    files,
    bridges,
    commits: commits.length
      ? commits
      : [{ sha: 'HEAD', date: new Date().toISOString().slice(0, 10), author: owner, message: '', messageKey: 'commitCurrentState', files: [] }],
  };
}
