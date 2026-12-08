import { getCollection } from 'astro:content';
import { getSanityCreativeProjects, safeHref, urlFor, type SanityProject } from '../lib/sanity';

export type ProjectAccent = 'blue' | 'cyan' | 'violet';

export interface PortfolioProjectData {
  order: number;
  title: string;
  shortTitle?: string;
  category: string;
  shortCategory?: string;
  year: string;
  status: string;
  accent: ProjectAccent;
  stack: string[];
  externalUrl?: string;
  repoUrl?: string;
  demoUrl?: string;
  githubRepo?: string;
  liveUrl?: string;
  summary: string;
  role?: string;
  problem?: string;
  decision?: string;
  outcome?: string;
  coverAlt?: string;
  coverImage?: string;
  features?: string[];
}

export interface ProjectEntry {
  id: string;
  data: PortfolioProjectData;
}

const ACCENTS: ProjectAccent[] = ['blue', 'cyan', 'violet'];

function mapSanityProject(project: SanityProject, index: number): ProjectEntry {
  const imageSource = project.cover ?? project.image;
  const coverImage = imageSource
    ? urlFor(imageSource).width(1200).auto('format').quality(85).url()
    : undefined;

  const stack =
    project.stack && project.stack.length > 0
      ? project.stack
      : project.techStack ?? [];

  const githubUrl = safeHref(project.githubUrl);
  const liveUrl = safeHref(project.liveUrl);

  return {
    id: project.slug,
    data: {
      order: project.sortOrder ?? index + 1,
      title: project.title,
      shortTitle: project.title,
      category: project.role || 'CASE STUDY',
      shortCategory: project.role || 'CASE STUDY',
      year: project.timeline || String(new Date().getFullYear()),
      status: project.featured ? 'FEATURED' : 'CASE STUDY',
      accent: ACCENTS[index % ACCENTS.length],
      stack,
      repoUrl: githubUrl,
      liveUrl,
      externalUrl: liveUrl ?? githubUrl,
      summary: project.summary || project.description || '',
      role: project.role,
      problem: project.problem,
      outcome: project.outcome ?? project.impact,
      coverImage,
      coverAlt: project.image?.alt ?? project.title,
      features: project.process && project.process.length > 0 ? project.process : undefined,
    },
  };
}

/**
 * Fetches ordered projects from Sanity first, falling back to local
 * src/content/projects/*.md when Sanity has no published creative projects yet.
 */
export async function getOrderedProjects(): Promise<ProjectEntry[]> {
  const sanityProjects = await getSanityCreativeProjects();
  if (sanityProjects.length > 0) {
    return sanityProjects
      .map(mapSanityProject)
      .sort((a, b) => a.data.order - b.data.order);
  }

  const entries = await getCollection('projects');
  return entries
    .map((entry) => ({
      id: entry.id,
      data: {
        ...entry.data,
        cover: undefined,
      } as PortfolioProjectData,
    }))
    .sort((a, b) => a.data.order - b.data.order);
}
