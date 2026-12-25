/**
 * Conteúdo da página inicial do DevGears que não vem dos posts:
 * trilhas, vídeos, newsletter e links do autor.
 */

export type Trilha = {
  /** Âncora em /trilhas/ e slug da tag que agrupa os artigos da trilha. */
  slug: string;
  title: string;
  description: string;
};

/**
 * Para colocar um artigo numa trilha, use o campo `trail` no frontmatter
 * (por exemplo, `trail: ia-com-dotnet`) ou o slug da trilha nas tags.
 */
export const trilhas: Trilha[] = [
  {
    slug: "ia-com-dotnet",
    title: "Engenharia de IA com .NET",
    description:
      "Integrações com Microsoft.Extensions.AI, Semantic Kernel e agentes voltados para APIs e sistemas corporativos.",
  },
  {
    slug: "ia-com-python",
    title: "Pipelines de IA com Python",
    description:
      "Arquitetura de RAG, orquestração de LLMs e avaliação de modelos — do protótipo à API em produção.",
  },
  {
    slug: "como-funciona",
    title: "Fundamentos e Arquitetura",
    description:
      "Análise técnica de mecanismos essenciais: de inferência e atenção em LLMs a gerenciamento de memória e runtimes.",
  },
  {
    slug: "linux",
    title: "Linux, Containers e Workflow",
    description:
      "Produtividade no terminal, Docker, automação e ambientes de desenvolvimento reproduzíveis.",
  },
];

export type Video = {
  title: string;
  /** Id do vídeo no YouTube (o trecho depois de `v=` no link). */
  youtubeId: string;
  /** Duração exibida no card, por exemplo "24 min". */
  duration?: string;
};

/** A seção de vídeos só aparece na home quando esta lista tiver itens. */
export const videos: Video[] = [];

/** Link do canal, usado no "Ver o canal" da seção de vídeos. */
export const youtubeChannelUrl = "";

/**
 * Newsletter. Enquanto `formAction` estiver vazio, a faixa da home convida a
 * acompanhar pelo RSS e pelas redes. Com o endereço do formulário do serviço
 * escolhido (Buttondown, Substack, etc.), ela mostra o campo de e-mail.
 */
export const newsletter = {
  formAction: "",
  emailFieldName: "email",
  /** Ex.: "semanal" ou "quinzenal". Aparece no texto da faixa. */
  frequency: "",
};

export const author = {
  name: "Thiago Reis",
  /** Caminho de uma foto em public/, por exemplo "/images/thiago.jpg". */
  photo: "",
  bio: "Desenvolvedor de software focado em engenharia de IA aplicada, ecossistema .NET/Python e infraestrutura Linux. No DevGears, documento arquiteturas, experimentos e lições aprendidas colocando sistemas e modelos em produção.",
  stack: [
    "C# / .NET",
    "Python",
    "IA Aplicada",
    "Linux",
    "Docker",
    "SQL Server",
    "React",
  ],
};

/** Links de perfil mostrados no hero e no rodapé. */
export const profileLinks = [
  { name: "GitHub", url: "https://github.com/thiagoreis" },
  { name: "X", url: "https://x.com/thiagoreisdev" },
  { name: "dev.to", url: "https://dev.to/thiagoreis" },
  { name: "Medium", url: "https://medium.com/@thiagoreisdev" },
];
