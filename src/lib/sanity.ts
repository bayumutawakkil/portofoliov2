import { sanityClient } from 'sanity:client';
import { createImageUrlBuilder, type SanityImageSource } from '@sanity/image-url';
import { defineQuery } from 'groq';
import {
  capabilities as fallbackCapabilities,
  experience as fallbackExperience,
  profile as fallbackProfile,
  type Capability,
} from '../data/site';

const builder = createImageUrlBuilder(sanityClient);

/**
 * Generates an optimized Sanity CDN image URL from an image field or asset reference.
 */
export function urlFor(source: SanityImageSource) {
  return builder.image(source);
}

/**
 * Validates that a URL uses a safe scheme before rendering it in an href attribute.
 */
export function safeHref(url?: string | null): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
      return trimmed;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export interface SanitySocialLink {
  network?: string;
  label?: string;
  url?: string;
}

export interface SanitySiteSettings {
  displayName?: string;
  givenName?: string;
  familyName?: string;
  role?: string;
  organization?: string;
  mark?: string;
  brandLabel?: string;
  portrait?: SanityImageSource;
  email?: string;
  location?: string;
  availability?: 'open' | 'limited' | 'unavailable';
  availabilityLabel?: string;
  siteUrl?: string;
  seo?: {
    title?: string;
    description?: string;
  };
  socialLinks?: SanitySocialLink[];
}

export interface SanityProject {
  _id: string;
  title: string;
  slug: string;
  sites?: string[];
  featured?: boolean;
  sortOrder?: number;
  outcome?: string;
  summary: string;
  description?: string;
  role?: string;
  timeline?: string;
  stack?: string[];
  techStack?: string[];
  cover?: SanityImageSource;
  image?: SanityImageSource & { alt?: string };
  problem?: string;
  solution?: string;
  process?: string[];
  impact?: string;
  githubUrl?: string;
  liveUrl?: string;
}

export interface SanityCreativeHome {
  greeting?: string;
  heroHeadline?: string;
  heroRole?: string;
  heroIntro?: string;
  scrollHint?: string;
  workIntro?: {
    heading?: string;
    body?: string;
  };
  featuredProjects?: SanityProject[];
  seo?: {
    title?: string;
    description?: string;
  };
}

export interface SanityExperience {
  _id: string;
  title: string;
  organization: string;
  period: string;
  kind?: string;
  sortOrder?: number;
  description: string;
  achievements?: string[];
}

export interface SanitySkillCategory {
  _id: string;
  title: string;
  sortOrder?: number;
  skills?: Array<{
    name?: string;
    level?: string;
    highlight?: boolean;
  }>;
}

const SITE_SETTINGS_QUERY = defineQuery(`*[_type == "siteSettings"][0]{
  displayName,
  givenName,
  familyName,
  role,
  organization,
  mark,
  brandLabel,
  portrait,
  email,
  location,
  availability,
  availabilityLabel,
  siteUrl,
  seo{title, description},
  socialLinks[]{network, label, url}
}`);

const CREATIVE_HOME_QUERY = defineQuery(`*[_type == "creativeHome"][0]{
  greeting,
  heroHeadline,
  heroRole,
  heroIntro,
  scrollHint,
  workIntro{heading, body},
  seo{title, description},
  featuredProjects[]->{
    _id,
    title,
    "slug": slug.current,
    sites,
    featured,
    sortOrder,
    outcome,
    summary,
    description,
    role,
    timeline,
    stack,
    techStack,
    cover,
    image,
    problem,
    solution,
    process,
    impact,
    githubUrl,
    liveUrl
  }
}`);

const CREATIVE_PROJECTS_QUERY = defineQuery(`*[_type == "project" && "creative" in sites && defined(slug.current)] | order(coalesce(sortOrder, 99) asc, _createdAt desc){
  _id,
  title,
  "slug": slug.current,
  sites,
  featured,
  sortOrder,
  outcome,
  summary,
  description,
  role,
  timeline,
  stack,
  techStack,
  cover,
  image,
  problem,
  solution,
  process,
  impact,
  githubUrl,
  liveUrl
}`);

const EXPERIENCE_QUERY = defineQuery(`*[_type == "experience"] | order(coalesce(sortOrder, 99) asc, _createdAt desc){
  _id,
  title,
  organization,
  period,
  kind,
  sortOrder,
  description,
  achievements
}`);

const SKILL_CATEGORIES_QUERY = defineQuery(`*[_type == "skillCategory" && "creative" in sites] | order(coalesce(sortOrder, 99) asc){
  _id,
  title,
  sortOrder,
  skills[]{name, level, highlight}
}`);

async function safeFetch<T>(query: string): Promise<T | null> {
  try {
    return await sanityClient.fetch<T>(query);
  } catch (err) {
    console.warn('[sanity] Fetch failed, using local fallback:', err instanceof Error ? err.message : err);
    return null;
  }
}

export interface ExperienceItem {
  period: string;
  title: string;
  organization: string;
  detail: string;
}

export interface PortfolioProfile {
  name: string;
  role: string;
  location: string;
  email: string;
  phone: string;
  whatsapp: string;
  github: string;
  linkedin: string;
  instagram: string;
  website: string;
  cvUrl: string;
  availability: string;
}

/**
 * Fetches creative portfolio projects from Sanity.
 * Prefers `creativeHome.featuredProjects` when populated, otherwise all projects marked for `creative`.
 */
export async function getSanityCreativeProjects(): Promise<SanityProject[]> {
  const home = await safeFetch<SanityCreativeHome>(CREATIVE_HOME_QUERY);
  const featured = home?.featuredProjects?.filter((p) => Boolean(p?.slug));
  if (featured && featured.length > 0) {
    return featured;
  }
  const all = await safeFetch<SanityProject[]>(CREATIVE_PROJECTS_QUERY);
  return (all ?? []).filter((p) => Boolean(p?.slug));
}

/**
 * Fetches site settings, creative home copy, capabilities, and experience from Sanity
 * with seamless fallback to local static data when Sanity documents are not yet published.
 */
export async function getPortfolioSiteData(): Promise<{
  profile: PortfolioProfile;
  capabilities: Capability[];
  experience: ExperienceItem[];
  creativeHome: SanityCreativeHome | null;
  siteSettings: SanitySiteSettings | null;
}> {
  const [siteSettings, creativeHome, sanityExperience, sanitySkills] = await Promise.all([
    safeFetch<SanitySiteSettings>(SITE_SETTINGS_QUERY),
    safeFetch<SanityCreativeHome>(CREATIVE_HOME_QUERY),
    safeFetch<SanityExperience[]>(EXPERIENCE_QUERY),
    safeFetch<SanitySkillCategory[]>(SKILL_CATEGORIES_QUERY),
  ]);

  const socialMap = new Map<string, string>();
  for (const link of siteSettings?.socialLinks ?? []) {
    const validUrl = safeHref(link.url);
    if (link.network && validUrl) {
      socialMap.set(link.network.toLowerCase(), validUrl);
    }
  }

  const profile: PortfolioProfile = {
    name: siteSettings?.displayName || fallbackProfile.name,
    role: siteSettings?.role || fallbackProfile.role,
    location: siteSettings?.location || fallbackProfile.location,
    email: siteSettings?.email || fallbackProfile.email,
    phone: fallbackProfile.phone,
    whatsapp: fallbackProfile.whatsapp,
    github: socialMap.get('github') || fallbackProfile.github,
    linkedin: socialMap.get('linkedin') || fallbackProfile.linkedin,
    instagram: socialMap.get('instagram') || fallbackProfile.instagram,
    website: safeHref(siteSettings?.siteUrl) || fallbackProfile.website,
    cvUrl: fallbackProfile.cvUrl,
    availability: siteSettings?.availabilityLabel || fallbackProfile.availability,
  };

  const experience: ExperienceItem[] =
    sanityExperience && sanityExperience.length > 0
      ? sanityExperience.map((item) => ({
          period: item.period,
          title: item.title,
          organization: item.organization,
          detail: item.description,
        }))
      : [...fallbackExperience];

  const capabilities: Capability[] =
    sanitySkills && sanitySkills.length > 0
      ? sanitySkills.slice(0, 4).map((cat, index) => {
          const skillNames = (cat.skills ?? [])
            .map((s) => s.name?.trim())
            .filter((name): name is string => Boolean(name));
          return {
            id: String(index + 1).padStart(2, '0'),
            title: cat.title,
            desc:
              skillNames.length > 0
                ? `Core tools and practices: ${skillNames.join(', ')}.`
                : fallbackCapabilities[index]?.desc ?? '',
            tags: skillNames.slice(0, 3).join(' / ') || fallbackCapabilities[index]?.tags || '',
          };
        })
      : [...fallbackCapabilities];

  return {
    profile,
    capabilities,
    experience,
    creativeHome,
    siteSettings,
  };
}
