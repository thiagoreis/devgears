import { defineCollection } from "astro:content";
import { z } from "astro/zod";
import { glob } from "astro/loaders";
import config from "@/config";

export const BLOG_PATH = "src/content/posts";

// Aceita datas escritas pelo Pages CMS, que podem chegar como texto entre
// aspas ou como campo vazio, além das datas YAML sem aspas.
const dateField = z.coerce.date();
const optionalDateField = z.preprocess(
  value => (value === "" || value === null ? undefined : value),
  z.coerce.date().optional()
);
const optionalStringField = z.preprocess(
  value => (value === "" || value === null ? undefined : value),
  z.string().optional()
);
const levelField = z.preprocess(
  value => (value === "" || value === null ? undefined : value),
  z.enum(["Iniciante", "Intermediário", "Avançado"]).optional()
);
const readingTimeField = z.preprocess(
  value => (value === "" || value === null ? undefined : value),
  z.union([z.string(), z.number()]).optional()
);

const posts = defineCollection({
  loader: glob({ pattern: "**/[^_]*.{md,mdx}", base: `./${BLOG_PATH}` }),
  schema: ({ image }) =>
    z.preprocess(
      raw => {
        if (
          raw &&
          typeof raw === "object" &&
          !("pubDatetime" in raw) &&
          "date" in raw
        ) {
          return {
            ...raw,
            pubDatetime: (raw as Record<string, unknown>).date,
          };
        }
        return raw;
      },
      z.object({
        author: z.string().default(config.site.author),
        pubDatetime: dateField,
        date: optionalDateField,
        modDatetime: optionalDateField,
        title: z.string(),
        featured: z.boolean().optional(),
        draft: z.boolean().optional(),
        trail: optionalStringField,
        level: levelField,
        readingTime: readingTimeField,
        tags: z.array(z.string()).default([]),
        // Caminho público (ex.: /images/posts/capa.png, como o Pages CMS grava)
        // vira texto; caminho relativo ao post continua passando pelo image().
        ogImage: z.preprocess(
          value => (value === "" || value === null ? undefined : value),
          z.string().startsWith("/").or(image()).or(z.string()).optional()
        ),
        description: z.string(),
        canonicalURL: z.string().optional(),
        hideEditPost: z.boolean().optional(),
        hideToc: z.boolean().optional(),
        // An empty value means "not set", so the site timezone applies.
        timezone: z
          .string()
          .optional()
          .transform(tz => tz || undefined),
      })
    ),
});

const pages = defineCollection({
  loader: glob({ pattern: "**/[^_]*.{md,mdx}", base: "./src/content/pages" }),
  schema: z.object({
    title: z.string(),
    description: z.string().optional(),
    ogImage: z.string().optional(),
    canonicalURL: z.string().optional(),
  }),
});

export const collections = { posts, pages };
