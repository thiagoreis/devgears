---
title: "Construindo um pipeline de RAG em Python do zero à API com FastAPI e avaliação automatizada"
description: "Chunking com metadados, embeddings locais com Ollama, busca vetorial, saída estruturada com Pydantic, API assíncrona em FastAPI e métricas reais de avaliação."
pubDatetime: 2026-12-25T14:30:00-03:00
trail: ia-com-python
level: Intermediário
tags:
  - python
  - rag
  - fastapi
  - avaliacao
  - ollama
draft: false
---

Quando alguém decide construir o primeiro sistema de RAG (_Retrieval-Augmented Generation_) em Python, o reflexo mais comum é instalar um framework pesado de orquestração e colar um exemplo de 15 linhas que "faz tudo". Funciona na demonstração — até o dia em que a API responde errado em produção e você não consegue responder à pergunta mais básica de engenharia: **o erro foi na recuperação dos trechos ou na geração da resposta pelo modelo?**

RAG, por baixo do capô, não tem mistério. É um pipeline de dados com quatro etapas bem definidas: **ingestão/chunking**, **recuperação**, **geração com contrato estruturado** e **avaliação**.

Neste artigo, vamos montar um pipeline completo em Python puro — sem abstrações opacas — conectado ao [laboratório local com Docker e Ollama](/posts/laboratorio-local-ia-docker-ollama-linux/), exposto via **FastAPI** com saída tipada em **Pydantic** e acompanhado de um script enxuto de avaliação (`recall@k` e fidelidade de citações).

## Estrutura e dependências

Mantemos o conjunto de dependências mínimo e previsível:

```bash
python -m venv .venv
source .venv/bin/activate
pip install fastapi uvicorn httpx pydantic numpy
```

Vamos organizar o projeto separando responsabilidades em quatro módulos pequenos:

```text
rag-api/
├── chunking.py    # quebra de documentos preservando metadados
├── retriever.py   # embeddings via Ollama e busca por similaridade de cosseno
├── generator.py   # chamada ao LLM com contrato Pydantic
├── api.py         # endpoint FastAPI + metadados de observabilidade
└── evaluate.py    # benchmark automatizado com dataset de referência
```

> [!NOTE]
> Os exemplos abaixo assumem o Ollama rodando em `http://127.0.0.1:11434` com os modelos `nomic-embed-text` (embeddings) e `qwen2.5:7b` (geração). Como usamos o endpoint compatível com OpenAI (`/v1/chat/completions`), trocar para um provedor em nuvem exige apenas mudar URL, chave e nome do modelo.

## 1. Chunking com metadados e rastreabilidade

O erro mais caro em RAG acontece antes mesmo da primeira consulta: fatiar documentos em blocos cegos de N caracteres perdendo o título da seção, o nome do arquivo ou cortando tabelas e comandos ao meio.

Cada chunk precisa carregar metadados suficientes para **citação verificável** e **depuração**:

```python
from dataclasses import dataclass
import re


@dataclass(frozen=True)
class Chunk:
    chunk_id: str
    source: str
    section: str
    text: str


def split_markdown_sections(
    markdown: str,
    source: str,
    max_words: int = 180,
    overlap_words: int = 35,
) -> list[Chunk]:
    """Divide um documento Markdown por cabeçalhos H2/H3 e aplica janela deslizante."""
    sections = re.split(r"(?m)^(?=##+ )", markdown.strip())
    chunks: list[Chunk] = []
    counter = 0

    for block in sections:
        lines = block.strip().splitlines()
        if not lines:
            continue

        heading = lines[0].lstrip("# ").strip() if lines[0].startswith("#") else "Introdução"
        body = "\n".join(lines[1:] if lines[0].startswith("#") else lines).strip()
        words = body.split()

        if not words:
            continue

        step = max(1, max_words - overlap_words)
        for start in range(0, len(words), step):
            window = words[start : start + max_words]
            if len(window) < 20 and start > 0:
                break

            counter += 1
            chunks.append(
                Chunk(
                    chunk_id=f"{source}#{counter}",
                    source=source,
                    section=heading,
                    text=f"[{source} · {heading}]\n" + " ".join(window),
                )
            )

    return chunks
```

Repare no detalhe de prefixar `[source · section]` no próprio texto do chunk: isso ajuda tanto o modelo de embeddings (que preserva o contexto semântico da seção) quanto o LLM na hora de citar de onde veio a informação.

## 2. Embeddings e recuperação com limiar de confiança

Em protótipos e bases pequenas ou médias (até dezenas de milhares de chunks), um índice em memória com `numpy` usando vetores normalizados já entrega busca em poucos milissegundos e deixa a matemática completamente transparente.

```python
import httpx
import numpy as np
from dataclasses import dataclass
from chunking import Chunk

OLLAMA_URL = "http://127.0.0.1:11434"
EMBED_MODEL = "nomic-embed-text"


@dataclass(frozen=True)
class RetrievedChunk:
    chunk: Chunk
    score: float


class VectorRetriever:
    def __init__(self, chunks: list[Chunk], embeddings: np.ndarray) -> None:
        self._chunks = chunks
        # Normalização L2: produto escalar passa a equivaler à similaridade de cosseno
        norms = np.linalg.norm(embeddings, axis=1, keepdims=True)
        self._matrix = embeddings / np.clip(norms, 1e-12, None)

    @classmethod
    async def from_chunks(cls, chunks: list[Chunk]) -> "VectorRetriever":
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(
                f"{OLLAMA_URL}/api/embed",
                json={
                    "model": EMBED_MODEL,
                    "input": [c.text for c in chunks],
                },
            )
            resp.raise_for_status()
            vectors = np.array(resp.json()["embeddings"], dtype=np.float32)

        return cls(chunks, vectors)

    async def search(
        self,
        query: str,
        top_k: int = 4,
        min_score: float = 0.45,
    ) -> list[RetrievedChunk]:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                f"{OLLAMA_URL}/api/embed",
                json={"model": EMBED_MODEL, "input": query},
            )
            resp.raise_for_status()
            q_vec = np.array(resp.json()["embeddings"][0], dtype=np.float32)

        q_norm = q_vec / max(float(np.linalg.norm(q_vec)), 1e-12)
        scores = self._matrix @ q_norm
        top_indices = np.argsort(scores)[::-1][:top_k]

        return [
            RetrievedChunk(chunk=self._chunks[i], score=float(scores[i]))
            for i in top_indices
            if float(scores[i]) >= min_score
        ]
```

O parâmetro `min_score` é uma proteção essencial de produção. Sem ele, qualquer pergunta fora do domínio da sua base ainda traz `top_k` trechos irrelevantes — e incentiva o LLM a inventar uma resposta forçando conexões que não existem.

## 3. Geração com saída estruturada em `Pydantic`

Como discutimos em [Por dentro da janela de contexto](/posts/por-dentro-da-janela-de-contexto-llm/), menos contexto com mais sinal produz respostas mais precisas e baratas. Além disso, em uma API real, queremos um contrato explícito dizendo **se há evidência suficiente** e **quais `chunk_id` sustentam a resposta**:

```python
import httpx
from pydantic import BaseModel, Field
from retriever import RetrievedChunk

OLLAMA_OPENAI_URL = "http://127.0.0.1:11434/v1/chat/completions"
CHAT_MODEL = "qwen2.5:7b"


class RagAnswer(BaseModel):
    answer: str = Field(description="Resposta objetiva em português baseada apenas no contexto.")
    citations: list[str] = Field(
        default_factory=list,
        description="Lista de chunk_id efetivamente usados na resposta.",
    )
    grounded: bool = Field(
        description="True se o contexto fornecido foi suficiente para responder; False caso contrário."
    )


SYSTEM_PROMPT = """
Você é um assistente técnico. Responda usando EXCLUSIVAMENTE os trechos fornecidos em <contexto>.
Regras:
1. Se o contexto não contiver informação suficiente, defina grounded=false e diga claramente o que faltou.
2. Nunca invente comandos, parâmetros ou métricas ausentes do contexto.
3. Preencha citations apenas com os chunk_id realmente utilizados.
""".strip()


async def generate_answer(
    question: str,
    retrieved: list[RetrievedChunk],
) -> RagAnswer:
    if not retrieved:
        return RagAnswer(
            answer="Não encontrei trechos relevantes na base para responder a essa pergunta com segurança.",
            citations=[],
            grounded=False,
        )

    context_blocks = "\n\n".join(
        f"<trecho id=\"{item.chunk.chunk_id}\" score=\"{item.score:.2f}\">\n"
        f"{item.chunk.text}\n"
        f"</trecho>"
        for item in retrieved
    )

    payload = {
        "model": CHAT_MODEL,
        "temperature": 0.1,
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": "rag_answer",
                "strict": True,
                "schema": RagAnswer.model_json_schema(),
            },
        },
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {
                "role": "user",
                "content": f"<contexto>\n{context_blocks}\n</contexto>\n\nPergunta: {question}",
            },
        ],
    }

    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(OLLAMA_OPENAI_URL, json=payload)
        resp.raise_for_status()
        content = resp.json()["choices"][0]["message"]["content"]

    parsed = RagAnswer.model_validate_json(content)

    # Sanitiza citações para garantir que o modelo não inventou um chunk_id inexistente
    valid_ids = {item.chunk.chunk_id for item in retrieved}
    parsed.citations = [cid for cid in parsed.citations if cid in valid_ids]
    return parsed
```

Note a validação final de `citations` contra `valid_ids`: é uma verificação determinística de 2 linhas em Python que elimina citações fabricadas antes que cheguem ao cliente da API.

## 4. Expondo o pipeline em uma API FastAPI

Com recuperação e geração isoladas, a camada HTTP em `FastAPI` fica enxuta e observável — devolvendo não só a resposta, mas também os scores recuperados e a latência de cada fase:

```python
from contextlib import asynccontextmanager
from pathlib import Path
import time
from fastapi import FastAPI
from pydantic import BaseModel, Field

from chunking import split_markdown_sections
from retriever import VectorRetriever
from generator import RagAnswer, generate_answer

state: dict[str, VectorRetriever] = {}


@asynccontextmanager
async def lifespan(_: FastAPI):
    docs_dir = Path("docs")
    chunks = []
    for md_file in sorted(docs_dir.glob("*.md")):
        chunks.extend(
            split_markdown_sections(md_file.read_text(encoding="utf-8"), source=md_file.name)
        )
    state["retriever"] = await VectorRetriever.from_chunks(chunks)
    yield
    state.clear()


app = FastAPI(title="DevGears RAG API", lifespan=lifespan)


class AskRequest(BaseModel):
    question: str = Field(min_length=5, max_length=500)
    top_k: int = Field(default=4, ge=1, le=10)


class AskResponse(BaseModel):
    result: RagAnswer
    retrieved_ids: list[str]
    retrieval_ms: int
    generation_ms: int


@app.post("/v1/ask", response_model=AskResponse)
async def ask(req: AskRequest) -> AskResponse:
    retriever = state["retriever"]

    t0 = time.perf_counter()
    retrieved = await retriever.search(req.question, top_k=req.top_k)
    t1 = time.perf_counter()
    answer = await generate_answer(req.question, retrieved)
    t2 = time.perf_counter()

    return AskResponse(
        result=answer,
        retrieved_ids=[r.chunk.chunk_id for r in retrieved],
        retrieval_ms=round((t1 - t0) * 1000),
        generation_ms=round((t2 - t1) * 1000),
    )
```

Para subir a API localmente:

```bash
uvicorn api:app --host 127.0.0.1 --port 8000 --reload
```

## 5. Avaliação automatizada: o que separa protótipo de engenharia

Sem avaliação repetível, qualquer ajuste no pipeline — trocar `max_words`, mudar o modelo de embeddings ou reescrever o prompt — vira "achismo" testado em três perguntas manuais.

Comece com um arquivo `eval_dataset.jsonl` contendo de 20 a 50 perguntas reais (incluindo perguntas que **não** têm resposta na base para testar abstenção):

```json
{"question": "Qual porta o container do Ollama expõe no host?", "expected_source": "ollama-docker.md", "should_answer": true}
{"question": "Como configurar replicação multi-região no CockroachDB?", "expected_source": null, "should_answer": false}
```

Um script curto de avaliação mede **separadamente** o desempenho do retriever e do gerador:

```python
import asyncio
import json
from pathlib import Path
from chunking import split_markdown_sections
from retriever import VectorRetriever
from generator import generate_answer


async def run_eval() -> None:
    chunks = []
    for md_file in sorted(Path("docs").glob("*.md")):
        chunks.extend(
            split_markdown_sections(md_file.read_text(encoding="utf-8"), source=md_file.name)
        )

    retriever = await VectorRetriever.from_chunks(chunks)
    cases = [
        json.loads(line)
        for line in Path("eval_dataset.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]

    retrieval_hits = 0
    answerable_total = 0
    abstention_hits = 0
    unanswerable_total = 0

    for case in cases:
        retrieved = await retriever.search(case["question"], top_k=4)
        answer = await generate_answer(case["question"], retrieved)
        sources = {r.chunk.source for r in retrieved}

        if case["should_answer"]:
            answerable_total += 1
            if case["expected_source"] in sources:
                retrieval_hits += 1
        else:
            unanswerable_total += 1
            if not answer.grounded:
                abstention_hits += 1

    recall_at_4 = retrieval_hits / max(1, answerable_total)
    abstention_acc = abstention_hits / max(1, unanswerable_total)

    print(f"Retrieval Recall@4:      {recall_at_4:.1%} ({retrieval_hits}/{answerable_total})")
    print(f"Abstention Accuracy:     {abstention_acc:.1%} ({abstention_hits}/{unanswerable_total})")


if __name__ == "__main__":
    asyncio.run(run_eval())
```

Com essas duas métricas no terminal, o diagnóstico fica imediato:

- **`Recall@4` baixo:** o problema está no **chunking**, no **modelo de embeddings** ou na **estratégia de busca** (trocar o LLM não vai resolver).
- **`Recall@4` alto, mas respostas ruins ou baixa taxa de abstenção:** o problema está no **prompt**, no **limiar `min_score`** ou na **capacidade do modelo gerador**.

> [!TIP]
> Execute `python evaluate.py` sempre que alterar chunking, embeddings ou prompt — e trate quedas nas métricas como regressão real antes de subir uma nova versão da API.

## Como evoluir este pipeline para produção

A vantagem de começar com módulos pequenos e desacoplados é que você troca cada peça conforme a escala exige, sem reescrever o sistema inteiro:

1. **Persistência vetorial:** substitua a matriz `numpy` do `VectorRetriever` por **PostgreSQL + `pgvector`** ou **Qdrant** mantendo exatamente a mesma assinatura `async def search(...)`.
2. **Busca híbrida + reranking:** combine busca lexical (BM25 / full-text search) com busca vetorial para capturar siglas, códigos de erro e nomes exatos de classes, e aplique um _cross-encoder_ nos top 20 candidatos.
3. **Observabilidade contínua:** registre `retrieval_ms`, `generation_ms`, `retrieved_ids`, `grounded` e feedback do usuário para alimentar novos casos difíceis no `eval_dataset.jsonl`.
