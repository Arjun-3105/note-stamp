/**
 * GitHub repository reading for practical assessments.
 *
 * - Resolves the repo's real default branch and pins the commit SHA, so the
 *   evidence is reproducible ("graded at commit abc123").
 * - Picks the files most relevant to the assignment instead of the first N
 *   in tree order, skipping lockfiles, build output, vendored and binary files.
 * - Runs deterministic text checks for checkpoints before any LLM sees code.
 */

export type RepoFile = { path: string; content: string };

export interface RepoRef {
  owner: string;
  repo: string;
}

export interface RepoSnapshot extends RepoRef {
  defaultBranch: string;
  commitSha: string;
  isPrivate: boolean;
  allPaths: string[];
  files: RepoFile[];
  skippedForBudget: number;
}

export class GitHubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'GitHubError';
  }
}

const REPO_URL = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/;

export function parseRepoUrl(url: string): RepoRef {
  const m = url.trim().match(REPO_URL);
  if (!m || m[2] === '.' || m[2] === '..') throw new GitHubError('Use a repository URL like https://github.com/owner/repo', 400);
  return { owner: m[1], repo: m[2] };
}

const CODE_EXTS = [
  '.html', '.css', '.scss', '.js', '.mjs', '.cjs', '.ts', '.jsx', '.tsx', '.vue', '.svelte',
  '.c', '.cpp', '.cc', '.cxx', '.h', '.hpp', '.hxx',
  '.rs', '.go', '.java', '.kt', '.swift', '.cs', '.scala',
  '.py', '.rb', '.php', '.lua', '.sh', '.bash', '.r', '.jl',
  '.sql', '.json', '.yaml', '.yml', '.toml', '.md',
];
const SKIP_PATH = /(^|\/)(node_modules|vendor|dist|build|out|\.next|\.nuxt|coverage|target|__pycache__|\.venv|venv|\.git|bower_components)(\/|$)/i;
const SKIP_FILE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|composer\.lock|Cargo\.lock|poetry\.lock|Gemfile\.lock|go\.sum)$|\.min\.(js|css)$|\.map$/i;
const MAX_FILE_BYTES = 200_000;
const PER_FILE_CHARS = 9_000;
export const TOTAL_CODE_CHARS = 40_000;

function ghHeaders(token?: string): HeadersInit {
  return {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'LearnLoop-Assessor',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function gh<T>(path: string, token?: string): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, { headers: ghHeaders(token), signal: AbortSignal.timeout(15_000) });
  if (res.status === 401) throw new GitHubError('Your GitHub connection expired. Connect GitHub again.', 401);
  if (res.status === 404) throw new GitHubError('Repository not found. If it is private, connect GitHub first.', 404);
  if (res.status === 403 || res.status === 429) throw new GitHubError('GitHub rate limit reached. Connect GitHub or try again later.', 429);
  if (!res.ok) throw new GitHubError(`GitHub returned ${res.status}`, 502);
  return res.json() as Promise<T>;
}

/**
 * Proves the repository is the learner's own work for this assessment:
 *   1. the GitHub token belongs to a user with push (or admin) access, and
 *   2. that user authored at least one commit on the default branch since `since`.
 * Without this, anyone could submit a strong public repository they did not write.
 */
export async function verifyRepoAuthorship(
  ref: RepoRef,
  token: string,
  since: string
): Promise<{ login: string; defaultBranch: string }> {
  const user = await gh<{ login: string }>('/user', token);
  const repo = await gh<{ default_branch: string; permissions?: { admin?: boolean; push?: boolean } }>(
    `/repos/${ref.owner}/${ref.repo}`,
    token
  );
  if (!repo.permissions?.push && !repo.permissions?.admin) {
    throw new GitHubError(`@${user.login} does not have push access to ${ref.owner}/${ref.repo}. Submit a repository you own or collaborate on.`, 403);
  }
  const branch = repo.default_branch || 'main';
  const params = new URLSearchParams({ sha: branch, author: user.login, since, per_page: '1' });
  const commits = await gh<unknown[]>(`/repos/${ref.owner}/${ref.repo}/commits?${params}`, token);
  if (!Array.isArray(commits) || commits.length === 0) {
    throw new GitHubError(
      `No commits by @${user.login} on ${branch} since this quiz started. Push your work for this assignment, then verify again.`,
      422
    );
  }
  return { login: user.login, defaultBranch: branch };
}

/** Words from the assignment that hint which files matter. */
export function relevanceTerms(texts: string[]): string[] {
  const stop = new Set(['the', 'and', 'with', 'that', 'this', 'from', 'should', 'must', 'using', 'use', 'file', 'code', 'present', 'implement', 'create', 'function', 'call']);
  const terms = new Set<string>();
  for (const t of texts) {
    for (const w of t.toLowerCase().match(/[a-z_][a-z0-9_]{2,}/g) ?? []) if (!stop.has(w)) terms.add(w);
  }
  return [...terms].slice(0, 60);
}

export function rankPaths(paths: Array<{ path: string; size?: number }>, terms: string[]): Array<{ path: string; size?: number }> {
  const score = (p: string) => {
    const lower = p.toLowerCase();
    let s = 0;
    if (/(^|\/)(src|app|lib|pages|components|server|api)\//.test(lower)) s += 3;
    if (/(^|\/)(readme\.md)$/.test(lower)) s += 2;
    if (/(test|spec|__tests__|fixtures?|mocks?)\b/.test(lower)) s -= 2;
    if (/\.(json|ya?ml|toml|md)$/.test(lower)) s -= 1;
    if (/(config|\.config\.)/.test(lower)) s -= 1;
    for (const t of terms) if (lower.includes(t)) s += 2;
    s -= lower.split('/').length * 0.2;
    return s;
  };
  return [...paths].sort((a, b) => score(b.path) - score(a.path));
}

export function selectCandidatePaths(
  tree: Array<{ path: string; type: string; size?: number; sha: string }>
): Array<{ path: string; size?: number; sha: string }> {
  return tree.filter(
    f =>
      f.type === 'blob' &&
      !SKIP_PATH.test(f.path) &&
      !SKIP_FILE.test(f.path) &&
      (f.size ?? 0) <= MAX_FILE_BYTES &&
      CODE_EXTS.some(ext => f.path.toLowerCase().endsWith(ext))
  );
}

export async function fetchRepoSnapshot(
  ref: RepoRef,
  terms: string[],
  token?: string,
  onFile?: (path: string, size: number) => void
): Promise<RepoSnapshot> {
  const meta = await gh<{ default_branch: string; private: boolean }>(`/repos/${ref.owner}/${ref.repo}`, token);
  const branch = meta.default_branch || 'main';
  const commit = await gh<{ sha: string }>(`/repos/${ref.owner}/${ref.repo}/commits/${encodeURIComponent(branch)}`, token);
  const tree = await gh<{ tree: Array<{ path: string; type: string; size?: number; sha: string }>; truncated?: boolean }>(
    `/repos/${ref.owner}/${ref.repo}/git/trees/${commit.sha}?recursive=1`,
    token
  );

  const candidates = rankPaths(selectCandidatePaths(tree.tree ?? []), terms) as Array<{ path: string; size?: number; sha: string }>;
  const files: RepoFile[] = [];
  let used = 0;
  let skipped = 0;
  for (let i = 0; i < candidates.length && used < TOTAL_CODE_CHARS; i += 6) {
    const batch = candidates.slice(i, i + 6);
    const contents = await Promise.all(
      batch.map(async f => {
        try {
          const blob = await gh<{ content: string; encoding: string }>(`/repos/${ref.owner}/${ref.repo}/git/blobs/${f.sha}`, token);
          const text = Buffer.from(blob.content, blob.encoding === 'base64' ? 'base64' : 'utf-8').toString('utf-8');
          if (text.includes('\u0000')) return null; // binary
          return { path: f.path, content: text };
        } catch {
          return null;
        }
      })
    );
    for (const file of contents) {
      if (!file) continue;
      if (used >= TOTAL_CODE_CHARS) {
        skipped += 1;
        continue;
      }
      const content = file.content.length > PER_FILE_CHARS ? `${file.content.slice(0, PER_FILE_CHARS)}\n… [truncated]` : file.content;
      used += content.length;
      files.push({ path: file.path, content });
      onFile?.(file.path, file.content.length);
    }
  }
  skipped += Math.max(0, candidates.length - files.length - skipped);

  return {
    ...ref,
    defaultBranch: branch,
    commitSha: commit.sha,
    isPrivate: Boolean(meta.private),
    allPaths: (tree.tree ?? []).map(f => f.path),
    files,
    skippedForBudget: skipped,
  };
}

/* ─── Deterministic checkpoint checks ─────────────────────────────────── */

export interface DeterministicCheck {
  checkpoint: string;
  status: 'found' | 'missing' | 'not_checkable';
  tokens: string[];
  foundIn: string[];
}

/** Code-like tokens in a checkpoint: `quoted`, call() forms, Identifiers, <Tags>, imports. */
export function extractCheckTokens(checkpoint: string): string[] {
  const tokens = new Set<string>();
  for (const m of checkpoint.matchAll(/`([^`]{2,60})`/g)) tokens.add(m[1].trim());
  for (const m of checkpoint.matchAll(/\b([A-Za-z_$][\w$.]{1,40})\(\)/g)) tokens.add(`${m[1]}(`);
  for (const m of checkpoint.matchAll(/<([A-Za-z][\w.]{1,30})\s*\/?>/g)) tokens.add(`<${m[1]}`);
  for (const m of checkpoint.matchAll(/\b(use[A-Z]\w{2,30}|[a-z]+[A-Z]\w{2,30}|#include\s*<\w+>|std::\w+)\b/g)) tokens.add(m[1]);
  return [...tokens].filter(t => t.length >= 3).slice(0, 4);
}

export function runDeterministicChecks(checkpoints: string[], files: RepoFile[]): DeterministicCheck[] {
  return checkpoints.map(checkpoint => {
    const tokens = extractCheckTokens(checkpoint);
    if (tokens.length === 0) return { checkpoint, status: 'not_checkable', tokens, foundIn: [] };
    const foundIn = files
      .filter(f => tokens.some(t => f.content.includes(t)))
      .map(f => f.path)
      .slice(0, 5);
    return { checkpoint, status: foundIn.length ? 'found' : 'missing', tokens, foundIn };
  });
}

/** Wrap untrusted student files so the grader treats them as data. */
export function renderUntrustedFiles(files: RepoFile[], boundary: string): string {
  return files
    .map(f => `<<<FILE ${boundary} path="${f.path.replace(/"/g, "'")}">>>\n${f.content.split(boundary).join('[redacted]')}\n<<<END FILE ${boundary}>>>`)
    .join('\n\n');
}
