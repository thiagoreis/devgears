---
title: "Montando um laboratório local de IA com Docker e Ollama no Linux"
description: "Um docker-compose.yml reproduzível com volumes persistentes, limites de recursos, binding seguro, testes via curl e diagnóstico no terminal."
pubDatetime: 2026-12-23T10:00:00-03:00
trail: linux
level: Intermediário
tags:
  - linux
  - docker
  - ollama
  - containers
draft: false
---

Rodar modelos _open-weight_ localmente no Linux é uma das melhores formas de desenvolver e depurar aplicações de IA: você testa prompts, saída estruturada, _function calling_ e pipelines de RAG sem depender de internet, sem pagar por cada execução de teste e sem enviar dados internos para fora da sua máquina.

Mas instalar runtimes diretamente no host costuma deixar serviços rodando em segundo plano sem controle de memória, modelos espalhados em diretórios que você esquece depois e diferenças sutis entre a sua máquina e a de outro dev. Colocar o **Ollama dentro de um container Docker** com um `compose.yaml` versionado resolve isso de forma limpa e reproduzível.

Neste guia, vamos montar um laboratório local pronto para uso diário no Linux — com armazenamento persistente, limites explícitos de CPU/RAM, suporte opcional a GPU, testes com `curl` e monitoramento direto no terminal.

## Estrutura do ambiente

Crie um diretório dedicado para o laboratório:

```bash
mkdir -p ~/lab-ia && cd ~/lab-ia
```

Vamos usar um único `compose.yaml` com boas práticas que costumam faltar em exemplos rápidos de internet:

- **Binding restrito a `127.0.0.1`:** evita expor a API do Ollama (que não tem autenticação nativa) na rede local.
- **Volume nomeado persistente:** destruir ou atualizar o container não apaga gigabytes de modelos já baixados.
- **Limites de recursos e ciclo de vida do modelo:** impede que a inferência trave sua estação de trabalho consumindo toda a RAM.

## O `compose.yaml` (CPU por padrão, com suporte a GPU)

```yaml
services:
  ollama:
    image: ollama/ollama:latest
    container_name: devgears-ollama
    restart: unless-stopped
    ports:
      - "127.0.0.1:11434:11434"
    volumes:
      - ollama_data:/root/.ollama
    environment:
      # Mantém apenas 1 modelo carregado por vez na memória
      - OLLAMA_MAX_LOADED_MODELS=1
      # Descarrega o modelo após 10 minutos sem uso
      - OLLAMA_KEEP_ALIVE=10m
      # Número máximo de requisições em paralelo
      - OLLAMA_NUM_PARALLEL=2
    cpus: 6.0
    mem_limit: 12g
    memswap_limit: 12g
    healthcheck:
      test: ["CMD", "ollama", "list"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 15s

volumes:
  ollama_data:
```

Ajuste `cpus` e `mem_limit` de acordo com a sua máquina (deixando folga para o sistema operacional, IDE e navegador).

### Ativando aceleração por GPU NVIDIA

Se você tem GPU NVIDIA com o **NVIDIA Container Toolkit** instalado no Linux, crie um arquivo `compose.gpu.yaml` para estender a configuração sem duplicar o arquivo principal:

```yaml
services:
  ollama:
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: all
              capabilities: [gpu]
```

Para subir apenas com CPU:

```bash
docker compose up -d
```

Para subir com GPU NVIDIA:

```bash
docker compose -f compose.yaml -f compose.gpu.yaml up -d
```

> [!NOTE]
> Para GPUs AMD no Linux (ROCm), basta trocar a imagem para `ollama/ollama:rocm` e mapear os dispositivos `/dev/kfd` e `/dev/dri` no bloco `devices` do serviço.

## Baixando modelos úteis para desenvolvimento

Em vez de baixar o maior modelo disponível, vale começar com dois modelos leves e complementares: um para chat/código/JSON e outro dedicado a embeddings para experimentos de RAG.

```bash
docker exec -it devgears-ollama ollama pull qwen2.5:7b
docker exec -it devgears-ollama ollama pull nomic-embed-text
```

Confira o que está salvo no volume persistente:

```bash
docker exec -it devgears-ollama ollama list
```

## Testando via `curl` no terminal

O Ollama expõe tanto sua API nativa (`/api/chat`, `/api/embeddings`) quanto uma API compatível com o padrão OpenAI (`/v1/chat/completions`), o que permite apontar SDKs em .NET, Python ou Node.js diretamente para `http://127.0.0.1:11434/v1`.

### 1. Teste rápido na API nativa (com métricas de velocidade)

```bash
curl -s http://127.0.0.1:11434/api/chat \
  -H "Content-Type: application/json" \
  -d '{
    "model": "qwen2.5:7b",
    "stream": false,
    "messages": [
      {
        "role": "system",
        "content": "Responda de forma técnica e concisa em português."
      },
      {
        "role": "user",
        "content": "Explique em 3 linhas a diferença entre cgroups e namespaces no Linux."
      }
    ]
  }' | jq '{
    resposta: .message.content,
    tokens_prompt: .prompt_eval_count,
    tokens_gerados: .eval_count,
    tokens_por_segundo: ((.eval_count / (.eval_duration / 1e9)) | round)
  }'
```

O filtro `jq` acima já extrai a taxa real de geração (`tokens_por_segundo`) direto do payload de resposta. Isso serve como benchmark rápido toda vez que você testar uma quantização diferente ou ajustar o tamanho do contexto.

### 2. Teste no endpoint compatível com OpenAI

```bash
curl -s http://127.0.0.1:11434/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "qwen2.5:7b",
    "temperature": 0.1,
    "messages": [
      {"role": "user", "content": "Retorne um JSON com os campos status e runtime."}
    ],
    "response_format": {"type": "json_object"}
  }' | jq -r '.choices[0].message.content'
```

### 3. Gerando embeddings locais para RAG

```bash
curl -s http://127.0.0.1:11434/api/embed \
  -H "Content-Type: application/json" \
  -d '{
    "model": "nomic-embed-text",
    "input": "Docker usa namespaces para isolamento e cgroups para limitar recursos."
  }' | jq '{dimensoes: (.embeddings[0] | length), amostra: .embeddings[0][:5]}'
```

## Diagnóstico e monitoramento no terminal

Quando a inferência ficar lenta ou um modelo falhar ao carregar, três comandos dão quase todo o diagnóstico necessário em segundos.

### Ver se o modelo está rodando na GPU ou na CPU

```bash
docker exec -it devgears-ollama ollama ps
```

A coluna **`PROCESSOR`** mostra a divisão exata (por exemplo, `100% GPU` ou `60% GPU / 40% CPU`). Se parte do modelo vazou para a CPU, a latência cai drasticamente — normalmente o sinal de que a janela de contexto (`num_ctx`) está grande demais para a VRAM disponível ou que vale testar uma quantização menor (como `Q4_K_M`).

### Acompanhar CPU e RAM do container em tempo real

```bash
docker stats devgears-ollama
```

Observe especialmente `MEM USAGE / LIMIT`: se o uso encostar no teto de `12GiB` definido no `compose.yaml`, o OOM killer do kernel vai encerrar o processo de inferência e você verá um código de saída `137` nos logs.

### Inspecionar logs e GPU

```bash
# Logs do servidor Ollama (carregamento de camadas, VRAM alocada, tamanho de contexto)
docker logs -f --tail 50 devgears-ollama

# Se estiver usando NVIDIA, acompanhe VRAM e utilização a cada 1s
watch -n 1 nvidia-smi
```

> [!WARNING]
> Ao rodar sem GPU, evite definir `OLLAMA_NUM_PARALLEL` muito alto (acima de 2). Cada slot paralelo aloca seu próprio KV Cache na memória, multiplicando o consumo de RAM mesmo quando só há uma requisição ativa.

## Limpeza e manutenção

Para pausar o laboratório liberando toda a RAM e VRAM sem perder os modelos baixados:

```bash
docker compose down
```

Para atualizar o Ollama para a versão mais recente mantendo o volume `ollama_data` intacto:

```bash
docker compose pull && docker compose up -d
```

Com esse setup versionado, você tem um ambiente local previsível, isolado da sua instalação do Linux e pronto para plugar em qualquer API .NET ou pipeline Python apontando para `http://127.0.0.1:11434`.
