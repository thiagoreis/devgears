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

const posts = defineCollection({
  loader: glob({ pattern: "**/[^_]*.{md,mdx}", base: `./${BLOG_PATH}` }),
  schema: ({ image }) =>
    z.object({
      author: z.string().default(config.site.author),
      pubDatetime: dateField,
      modDatetime: optionalDateField,
      title: z.string(),
      featured: z.boolean().optional(),
      draft: z.boolean().optional(),
      tags: z.array(z.string()).default(["others"]),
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
    }),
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
