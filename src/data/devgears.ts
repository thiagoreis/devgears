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
 * Para colocar um artigo numa trilha, use o slug da trilha como tag do post
 * (por exemplo, `tags: [ia-com-dotnet]`).
 */
export const trilhas: Trilha[] = [
  {
    slug: "ia-com-dotnet",
    title: "IA com .NET",
    description:
      "Microsoft.Extensions.AI, Semantic Kernel e agentes no ecossistema que você já usa no trabalho.",
  },
  {
    slug: "ia-com-python",
    title: "IA com Python",
    description:
      "LLMs, RAG e avaliação com as bibliotecas que o mercado usa, do notebook à API.",
  },
  {
    slug: "como-funciona",
    title: "Entendendo como funciona",
    description:
      "Conceitos por dentro, de como um LLM escolhe a próxima palavra ao que o garbage collector faz.",
  },
  {
    slug: "linux",
    title: "Linux para quem desenvolve",
    description:
      "Terminal, containers e o ambiente de trabalho montado sem mistério.",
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
  bio: "Desenvolvedor sênior há mais de dez anos. Comecei administrando servidores Linux, fui para o desenvolvimento com C#, .NET, React e Azure e hoje estudo e aplico engenharia de IA. O DevGears é onde eu organizo e compartilho esse caminho.",
  stack: ["Linux", "C# / .NET", "React", "Azure", "Python", "IA"],
};

/** Links de perfil mostrados no hero e no rodapé. */
export const profileLinks = [
  { name: "GitHub", url: "https://github.com/thiagoreis" },
  { name: "X", url: "https://x.com/thiagoreisdev" },
  { name: "dev.to", url: "https://dev.to/thiagoreis" },
  { name: "Medium", url: "https://medium.com/@thiagoreisdev" },
];
