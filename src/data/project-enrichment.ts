import type { ProjectEntry } from './project-gallery';

export interface GitHubRepoMeta {
  description: string | null;
  topics: string[];
  language: string | null;
  homepage: string | null;
}

export interface EnrichedWorkProject {
  slug: string;
  title: string;
  shortTitle: string;
  category: string;
  year: string;
  status: string;
  summary: string;
  problem: string;
  role: string;
  stack: string[];
  features: string[];
  coverImage: string;
  screenshotFallbackUrl: string | null;
  accent: string;
  githubRepo: string | null;
  liveUrl: string | null;
  repoUrl: string | null;
  externalUrl: string | null;
  caseStudyUrl: string;
}

const repoCache = new Map<string, GitHubRepoMeta | null>();

/**
 * Extracts "owner/repo" from an explicit githubRepo string or a full GitHub repo URL.
 */
function resolveRepoSlug(githubRepo?: string, repoUrl?: string): string | null {
  if (githubRepo && /^[^/\s]+\/[^/\s]+$/.test(githubRepo.trim())) {
    return githubRepo.trim();
  }
  if (repoUrl) {
    const match = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+)/i.exec(repoUrl.trim());
    if (match) return `${match[1]}/${match[2].replace(/\.git$/, '')}`;
  }
  return null;
}

/**
 * Build-time cached GitHub REST API fetcher with timeout and rate-limit fallback.
 */
async function fetchGitHubRepo(ownerRepo: string): Promise<GitHubRepoMeta | null> {
  if (repoCache.has(ownerRepo)) {
    return repoCache.get(ownerRepo) ?? null;
  }

  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'bayu-mutawakkil-portfolio-build',
    };
    const token = import.meta.env.GITHUB_TOKEN;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(`https://api.github.com/repos/${ownerRepo}`, {
      headers,
      signal: AbortSignal.timeout(3500),
    });

    if (!res.ok) {
      repoCache.set(ownerRepo, null);
      return null;
    }

    const json = (await res.json()) as {
      description?: string | null;
      topics?: string[];
      language?: string | null;
      homepage?: string | null;
    };

    const meta: GitHubRepoMeta = {
      description: json.description?.trim() || null,
      topics: Array.isArray(json.topics) ? json.topics.filter(Boolean) : [],
      language: json.language?.trim() || null,
      homepage: json.homepage?.trim() || null,
    };
    repoCache.set(ownerRepo, meta);
    return meta;
  } catch {
    repoCache.set(ownerRepo, null);
    return null;
  }
}

/**
 * Builds a Microlink screenshot endpoint URL for a live site as a secondary
 * cover/plate source when local assets are absent.
 */
function buildMicrolinkScreenshotUrl(liveUrl: string | null): string | null {
  if (!liveUrl) return null;
  return `https://api.microlink.io/?url=${encodeURIComponent(liveUrl)}&screenshot=true&meta=false&embed=screenshot.url`;
}

/**
 * Enriches ordered project entries at build time with GitHub repo metadata
 * while always preserving local static data as fallback.
 */
export async function enrichWorkProjects(entries: ProjectEntry[]): Promise<EnrichedWorkProject[]> {
  return Promise.all(
    entries.map(async (entry) => {
      const data = entry.data;
      const githubRepo = resolveRepoSlug(data.githubRepo, data.repoUrl);
      const gh = githubRepo ? await fetchGitHubRepo(githubRepo) : null;

      const localStack = data.stack ?? [];
      const ghStack = [
        ...(gh?.language ? [gh.language] : []),
        ...(gh?.topics ?? []),
      ];
      const seen = new Set(localStack.map((s) => s.toLowerCase()));
      const mergedStack = [...localStack];
      for (const item of ghStack) {
        const key = item.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          mergedStack.push(item);
        }
      }

      const liveUrl = data.liveUrl ?? data.demoUrl ?? gh?.homepage ?? null;
      const repoUrl = data.repoUrl ?? (githubRepo ? `https://github.com/${githubRepo}` : data.externalUrl ?? null);

      return {
        slug: entry.id,
        title: data.title,
        shortTitle: data.shortTitle ?? data.title,
        category: data.shortCategory ?? data.category,
        year: data.year,
        status: data.status,
        summary: data.summary || gh?.description || '',
        problem: data.problem ?? data.summary ?? gh?.description ?? '',
        role: data.role ?? 'Design & Engineering',
        stack: mergedStack.slice(0, 8),
        features: data.features ?? [],
        coverImage: data.coverImage ?? `/images/projects/${entry.id}.webp`,
        screenshotFallbackUrl: buildMicrolinkScreenshotUrl(liveUrl),
        accent: data.accent,
        githubRepo,
        liveUrl,
        repoUrl,
        externalUrl: data.externalUrl ?? null,
        caseStudyUrl: `/projects/${entry.id}`,
      };
    }),
  );
}
