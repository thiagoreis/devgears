---
title: "Por dentro da janela de contexto: o que realmente acontece quando você envia um prompt para um LLM"
description: "Tokenização, custo quadrático da atenção, KV Cache, o fenômeno Lost in the Middle e como projetar o orçamento de contexto em arquiteturas RAG."
pubDatetime: 2026-12-24T10:00:00-03:00
trail: como-funciona
level: Avançado
tags:
  - llm
  - rag
  - arquitetura
  - fundamentos
draft: false
---

É comum tratar a janela de contexto de um LLM como se fosse um buffer de memória RAM: se o modelo anuncia 128 mil tokens, basta concatenar o histórico inteiro da conversa, despejar trinta documentos do banco vetorial e esperar que o modelo encontre a resposta certa.

Na prática, quem coloca sistemas com LLMs em produção descobre rápido que **capacidade nominal de contexto não é o mesmo que capacidade efetiva de raciocínio**. À medida que o prompt cresce, a latência dispara, o consumo de VRAM aumenta de forma visível e o modelo passa a ignorar informações que estavam literalmente no meio do texto enviado.

Para tomar boas decisões de arquitetura em RAG e agentes, vale abrir o capô e acompanhar o que acontece desde o momento em que sua string entra na API até o último token gerado.

## 1. Tokenização: o modelo nunca vê caracteres nem palavras

Antes de qualquer multiplicação de matrizes, o texto passa por um tokenizador (geralmente uma variante de **BPE — Byte Pair Encoding**). Ele quebra a entrada em subpalavras frequentes no vocabulário de treino e mapeia cada pedaço para um inteiro.

Um detalhe frequentemente ignorado por quem desenvolve em português: a maioria dos vocabulários de modelos modernos ainda é fortemente concentrada em inglês e código-fonte. Isso gera uma diferença concreta de eficiência:

- Em inglês, uma média prática fica perto de **1 token ≈ 4 caracteres** (cerca de 0,75 palavra).
- Em português, palavras acentuadas e flexões verbais costumam ser quebradas em mais pedaços, aproximando-se de **1 token ≈ 2,5 a 3 caracteres**.

Na prática, um mesmo documento técnico traduzido para o português pode consumir **25% a 40% mais tokens** que a versão em inglês. Isso impacta diretamente três coisas ao mesmo tempo: custo por requisição, tempo até o primeiro token (_TTFT — Time to First Token_) e quantos trechos cabem no seu orçamento de RAG.

> [!TIP]
> Nunca estime janela de contexto dividindo `string.Length / 4` em textos em português ou JSON denso. Meça com o tokenizador real do modelo alvo (como `tiktoken` para famílias OpenAI) ou monitore `prompt_tokens` retornado pela própria API nos logs.

## 2. Prefill vs. Decode: onde o custo realmente mora

Uma chamada para um LLM não é um bloco uniforme de computação. Ela acontece em duas fases distintas com gargalos de hardware completamente diferentes:

1. **Prefill (processamento do prompt):** o modelo processa todos os `n` tokens da entrada em paralelo para calcular as representações internas e preencher o **KV Cache** (_Key-Value Cache_). É uma etapa **compute-bound** (limitada por FLOPs da GPU).
2. **Decode (geração da resposta):** o modelo gera **um token por vez**, de forma autoregressiva. A cada novo token, lê todos os pesos do modelo e o KV Cache acumulado. É uma etapa **memory-bandwidth-bound** (limitada pela largura de banda de memória da GPU).

### Por que o prefill sofre com o custo quadrático da atenção

No mecanismo de _self-attention_, cada token da sequência precisa calcular sua afinidade (produto escalar entre vetor de _Query_ e vetores de _Key_) com todos os tokens anteriores. Para uma sequência de tamanho `n`, a matriz de atenção tem dimensão proporcional a `n × n`, ou seja, complexidade **`O(n²)`**.

Otimizações como **FlashAttention** eliminam a necessidade de materializar essa matriz gigante na VRAM (mantendo os blocos em SRAM rápida da GPU), o que viabilizou janelas de 100k+ tokens sem estourar memória por causa da matriz de atenção. Ainda assim, a quantidade de operações aritméticas no _prefill_ continua crescendo quadraticamente com `n`.

Traduzindo para latência em produção: dobrar o tamanho do prompt não dobra o _Time to First Token_ em janelas longas — ele pode triplicar ou quadruplicar se você não estiver aproveitando **Prompt Caching** (reaproveitamento do KV Cache de prefixos idênticos entre requisições).

### E o KV Cache na VRAM

Durante o _decode_, para não recalcular todas as camadas dos tokens anteriores a cada nova palavra gerada, o runtime mantém em memória os tensores **K** (_Key_) e **V** (_Value_) de cada camada de atenção para cada token do contexto.

O tamanho do KV Cache cresce **linearmente** com o número de tokens na janela e com a concorrência (quantidade de requisições simultâneas). Em servidores locais (Ollama, vLLM), aumentar `num_ctx` de `4096` para `32768` pode facilmente multiplicar por 8 a memória reservada para o contexto — empurrando camadas do modelo da VRAM para a RAM do sistema e derrubando a velocidade de geração de 60 tokens/s para 4 tokens/s.

## 3. O fenômeno "Lost in the Middle"

Mesmo quando o hardware aguenta e o orçamento paga a conta, encher a janela de contexto degrada a qualidade da resposta.

O estudo _"Lost in the Middle: How Language Models Use Long Contexts"_ (Liu et al.) demonstrou um padrão consistente em múltiplos modelos: a taxa de acerto em tarefas de recuperação de informação segue uma **curva em U**.

```text
Precisão
  ▲
  │ ██                                        ██
  │ ███                                      ███
  │ ████                                    ████
  │ █████                                  █████
  │ ███████                              ███████
  │ █████████████                  █████████████
  └──────────────────────────────────────────────► Posição no prompt
    Início do contexto    Meio      Fim do contexto
    (alta atenção)    (zona cega)   (recência)
```

Os modelos prestam muito mais atenção ao que aparece:

- **No início do contexto** (onde normalmente ficam as instruções de sistema e os primeiros documentos — efeito conhecido como _attention sink_ / primazia).
- **No final do contexto** (imediatamente antes da pergunta do usuário — efeito de recência).

Informações críticas enterradas no meio de 15 ou 20 chunks de RAG têm probabilidade significativamente menor de serem utilizadas corretamente — e quando múltiplos trechos trazem dados parecidos ou ligeiramente desatualizados, o ruído contamina a geração e aumenta a taxa de alucinação.

## 4. Boas práticas de engenharia de contexto em RAG

Entender esses mecanismos muda a forma como desenhamos pipelines de recuperação e agentes:

### Trate a janela como orçamento, não como depósito

Defina um **budget explícito de tokens** por seção do prompt em vez de concatenar texto sem limite:

| Seção do prompt               | Estratégia recomendada                                        |
| :---------------------------- | :------------------------------------------------------------ |
| **Instruções de sistema**     | Estável e fixa no início (maximiza _Prompt Caching_)          |
| **Definições de ferramentas** | Apenas as tools relevantes para a intenção atual              |
| **Chunks de RAG**             | Poucos trechos de alta precisão após reranking (ex.: top 4–6) |
| **Histórico de conversa**     | Janela deslizante + resumo estruturado de turnos antigos      |
| **Pergunta atual**            | Sempre no final do prompt                                     |

### Prefira reranking a aumentar `top_k`

Um erro clássico quando o RAG não encontra a resposta é subir `top_k` de 5 para 25 na busca vetorial. Isso traz mais ruído, encarece o prefill e empurra os trechos úteis para a zona cega do meio.

A abordagem mais robusta é buscar um conjunto mais amplo (por exemplo, 20 a 30 candidatos combinando busca vetorial + BM25), aplicar um **reranker** (_cross-encoder_) para reordenar pela relevância real com a pergunta e enviar ao LLM apenas os **4 a 6 melhores trechos**.

### Posicione o contexto de forma intencional

Quando precisar enviar vários documentos ordenados por relevância, evite simplesmente empilhá-los do mais relevante ao menos relevante se a lista for longa:

- Coloque o documento mais relevante no início ou no fim do bloco de contexto (próximo à pergunta do usuário).
- Identifique cada trecho com metadados claros (origem, data, título) para o modelo conseguir citar e desambiguar versões.
- Remova lixo estrutural antes de indexar (menus de HTML, rodapés repetidos, headers de PDF) — cada token inútil dilui a atenção.

### Projete prefixos amigáveis a Prompt Caching

Tanto provedores em nuvem quanto runtimes locais (como llama.cpp / Ollama e vLLM) reaproveitam o KV Cache quando o **prefixo exato** do prompt não muda entre chamadas.

Se você coloca um timestamp (`"Hoje é 25/12/2026 14:32:10"`) ou um ID aleatório na primeira linha do `system prompt`, você invalida o cache em **100% das requisições**. Mantenha o bloco estático (regras, schema, exemplos _few-shot_) no topo e empurre tudo o que varia por requisição para o final.

## Conclusão

A janela de contexto não é um detalhe cosmético na ficha técnica do modelo — ela define a física de custo, latência e precisão do seu sistema. Quando você controla tokenização, respeita o custo do prefill e do KV Cache, e entrega menos contexto com mais sinal (no lugar certo do prompt), o mesmo modelo responde mais rápido, custa menos e erra menos em produção.
