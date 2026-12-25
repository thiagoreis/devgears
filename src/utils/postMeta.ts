import type { CollectionEntry } from "astro:content";
import { trilhas, type Trilha } from "@/data/devgears";
import { slugifyStr } from "@/utils/slugify";

const WORDS_PER_MINUTE = 200;

const trilhaBySlug = new Map(trilhas.map(trilha => [trilha.slug, trilha]));

const trailAliases: Record<string, string> = {
  dotnet: "ia-com-dotnet",
  "engenharia-de-ia-com-dotnet": "ia-com-dotnet",
  python: "ia-com-python",
  "pipelines-de-ia-com-python": "ia-com-python",
  fundamentos: "como-funciona",
  "fundamentos-e-arquitetura": "como-funciona",
  "linux-containers-e-workflow": "linux",
};

const trailOnlySlugs = new Set([
  "ia-com-dotnet",
  "ia-com-python",
  "como-funciona",
]);

function resolveTrailSlug(raw?: string): string | undefined {
  if (!raw) return undefined;
  const normalized = slugifyStr(raw);
  if (trilhaBySlug.has(normalized)) return normalized;
  return trailAliases[normalized];
}

export function getPostTrail(
  post: CollectionEntry<"posts">
): Trilha | undefined {
  const explicitSlug = resolveTrailSlug(post.data.trail);
  if (explicitSlug) return trilhaBySlug.get(explicitSlug);

  for (const tag of post.data.tags) {
    const slug = resolveTrailSlug(tag);
    if (slug) return trilhaBySlug.get(slug);
  }

  return undefined;
}

export function postBelongsToTrail(
  post: CollectionEntry<"posts">,
  trailSlug: string
): boolean {
  const postTrail = getPostTrail(post);
  if (postTrail?.slug === trailSlug) return true;
  return post.data.tags.some(tag => slugifyStr(tag) === trailSlug);
}

export function getStackTags(post: CollectionEntry<"posts">): string[] {
  const hasTrail = Boolean(getPostTrail(post));
  const cleaned = post.data.tags.filter(tag => slugifyStr(tag) !== "others");

  if (!hasTrail) return cleaned;

  const withoutTrailSlugs = cleaned.filter(
    tag => !trailOnlySlugs.has(slugifyStr(tag))
  );
  return withoutTrailSlugs.length > 0 ? withoutTrailSlugs : cleaned;
}

export function getReadingTime(post: CollectionEntry<"posts">): string {
  const explicit = post.data.readingTime;

  if (typeof explicit === "number" && Number.isFinite(explicit)) {
    return `${Math.max(1, Math.round(explicit))} min de leitura`;
  }

  if (typeof explicit === "string" && explicit.trim().length > 0) {
    const trimmed = explicit.trim();
    if (/^\d+$/.test(trimmed)) {
      return `${Math.max(1, Number(trimmed))} min de leitura`;
    }
    if (/leitura/i.test(trimmed)) {
      return trimmed;
    }
    return `${trimmed} de leitura`;
  }

  const body = post.body ?? "";
  const plainText = body
    .replace(/```[\s\S]*?```/g, match =>
      match.replace(/```[^\n]*/g, " ").replace(/```/g, " ")
    )
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~|-]/g, " ")
    .trim();

  const wordCount = plainText ? plainText.split(/\s+/).length : 0;
  const minutes = Math.max(1, Math.ceil(wordCount / WORDS_PER_MINUTE));
  return `${minutes} min de leitura`;
}
