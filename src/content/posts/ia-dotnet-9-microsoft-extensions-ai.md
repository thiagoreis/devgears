---
title: "Adicionando IA a uma API .NET 9 sem acoplar seu código ao provedor (com Microsoft.Extensions.AI)"
description: "Como usar IChatClient, injeção de dependência e saída estruturada em JSON no .NET 9 para alternar entre OpenAI na nuvem e Ollama local trocando uma única linha."
pubDatetime: 2026-12-25T10:00:00-03:00
trail: ia-com-dotnet
level: Intermediário
featured: true
tags:
  - dotnet
  - csharp
  - ai
  - ollama
draft: false
---

Quando a primeira integração com LLM entra numa API .NET em produção, o caminho mais curto costuma ser instalar o SDK oficial de um provedor (OpenAI, Azure OpenAI ou Anthropic) e chamá-lo diretamente no serviço de domínio. Funciona na primeira semana — até o momento em que você precisa rodar testes localmente sem gastar crédito, trocar o modelo em homologação para um Ollama na máquina ou adicionar logging, cache e telemetria sem duplicar código em cinco serviços diferentes.

No ecossistema .NET, já resolvemos esse problema há anos para logging (`ILogger`), cache (`IDistributedCache`) e acesso HTTP (`IHttpClientFactory`). O pacote `Microsoft.Extensions.AI` aplica exatamente o mesmo padrão de abstração para modelos de linguagem através da interface **`IChatClient`**.

Neste artigo, vamos estruturar um endpoint em uma Minimal API com .NET 9 que classifica tickets de suporte em JSON estruturado, adiciona observabilidade via pipeline de middleware e alterna entre OpenAI e Ollama local mudando apenas a configuração no `Program.cs`.

## O problema do acoplamento ao SDK do provedor

Sem uma camada de abstração, seus serviços de aplicação passam a conhecer detalhes de transporte e tipos concretos de um único fornecedor:

- Mudar de OpenAI para Azure OpenAI ou Ollama exige reescrever assinaturas e mapeamentos de resposta.
- Testar regras de negócio que consomem o modelo vira um exercício doloroso de mocking em classes seladas ou clientes HTTP.
- Requisitos transversais — como contar tokens, registrar latência ou fazer cache de prompts determinísticos — acabam espalhados por cada chamada.

O `Microsoft.Extensions.AI` resolve isso separando **quem consome o modelo** (seus endpoints e serviços) de **quem implementa o transporte** (adaptadores para OpenAI, Azure, Ollama, Anthropic, etc.).

## Dependências do projeto

Em uma Minimal API .NET 9, instalamos as abstrações base e os adaptadores que queremos suportar no _composition root_:

```bash
dotnet add package Microsoft.Extensions.AI
dotnet add package Microsoft.Extensions.AI.OpenAI
dotnet add package OllamaSharp
```

> [!NOTE]
> Apenas o projeto de entrada (a API que monta o container de DI) precisa conhecer `Microsoft.Extensions.AI.OpenAI` e `OllamaSharp`. Seus projetos de aplicação e domínio podem referenciar somente `Microsoft.Extensions.AI.Abstractions`.

## Definindo o contrato de saída estruturada

Em sistemas corporativos, raramente queremos texto livre vindo do LLM. Normalmente precisamos de um objeto tipado para gravar no banco, disparar uma fila ou devolver em JSON na API.

Vamos modelar a classificação de um ticket técnico com `record` e `enum` serializado como texto:

```csharp
using System.Text.Json.Serialization;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum TicketPriority
{
    Low,
    Medium,
    High,
    Critical
}

public sealed record TicketTriageRequest(
    string Subject,
    string Body);

public sealed record TicketTriageResult(
    string Category,
    TicketPriority Priority,
    bool RequiresHumanEscalation,
    string Summary);
```

## Escrevendo o serviço desacoplado do provedor

O serviço abaixo depende exclusivamente de `IChatClient`. Ele não sabe se a inferência vai acontecer em um `gpt-4o-mini` na nuvem ou em um `qwen2.5:7b` rodando em container local:

```csharp
using Microsoft.Extensions.AI;

public sealed class TicketTriageService(IChatClient chatClient)
{
    private const string SystemPrompt = """
        Você é um engenheiro de suporte analisando chamados técnicos.
        Classifique o chamado retornando estritamente os campos do schema:
        - Category: uma categoria curta (ex.: autenticacao, banco-de-dados, rede, billing)
        - Priority: Low, Medium, High ou Critical
        - RequiresHumanEscalation: true se houver impacto em produção ou segurança
        - Summary: resumo objetivo de no máximo duas frases em português
        """;

    public async Task<TicketTriageResult> AnalyzeAsync(
        TicketTriageRequest request,
        CancellationToken cancellationToken = default)
    {
        var messages = new List<ChatMessage>
        {
            new(ChatRole.System, SystemPrompt),
            new(ChatRole.User, $"Assunto: {request.Subject}\n\nDescrição:\n{request.Body}")
        };

        var options = new ChatOptions
        {
            Temperature = 0.1f,
            MaxOutputTokens = 300
        };

        var response = await chatClient.GetResponseAsync<TicketTriageResult>(
            messages,
            options,
            cancellationToken: cancellationToken);

        return response.Result
            ?? throw new InvalidOperationException(
                "O modelo não retornou um JSON compatível com TicketTriageResult.");
    }
}
```

O método de extensão `GetResponseAsync<T>` gera o JSON Schema correspondente ao `TicketTriageResult`, envia a restrição ao provedor (usando _Structured Outputs_ nativo quando suportado) e desserializa a resposta já tipada em `response.Result`.

> [!WARNING]
> Modelos locais menores (abaixo de 7B parâmetros) podem ocasionalmente devolver JSON malformado ou omitir campos opcionais se o prompt for ambíguo. Mantenha `Temperature` baixa (`0.0` a `0.2`), valide o objeto retornado e trate `response.Result is null` de forma explícita.

## Trocando nuvem por Ollama local em uma linha no `Program.cs`

Toda a decisão de infraestrutura fica concentrada no registro de dependências. Podemos ler um parâmetro de configuração (`AI:Provider`) e compor o `IChatClient` com middlewares de logging e telemetria usando `AddChatClient`:

```csharp
using Microsoft.Extensions.AI;
using OllamaSharp;
using OpenAI;

var builder = WebApplication.CreateBuilder(args);

var provider = builder.Configuration["AI:Provider"] ?? "Ollama";

IChatClient innerClient = provider switch
{
    "OpenAI" => new OpenAIClient(
            builder.Configuration["AI:OpenAI:ApiKey"]
                ?? throw new InvalidOperationException("AI:OpenAI:ApiKey não configurada."))
        .GetChatClient(builder.Configuration["AI:Model"] ?? "gpt-4o-mini")
        .AsIChatClient(),

    "Ollama" => new OllamaApiClient(
        new Uri(builder.Configuration["AI:Ollama:Endpoint"] ?? "http://127.0.0.1:11434"),
        builder.Configuration["AI:Model"] ?? "qwen2.5:7b"),

    _ => throw new InvalidOperationException($"Provedor de IA não suportado: {provider}")
};

builder.Services
    .AddChatClient(innerClient)
    .UseLogging()
    .UseOpenTelemetry(configure: c => c.EnableSensitiveData = false);

builder.Services.AddScoped<TicketTriageService>();

var app = builder.Build();

app.MapPost("/api/tickets/triage", async (
    TicketTriageRequest request,
    TicketTriageService triageService,
    CancellationToken ct) =>
{
    var result = await triageService.AnalyzeAsync(request, ct);
    return Results.Ok(result);
});

app.Run();
```

No ambiente de desenvolvimento, o `appsettings.Development.json` aponta para o container local sem precisar de chave de API:

```json
{
  "AI": {
    "Provider": "Ollama",
    "Model": "qwen2.5:7b",
    "Ollama": {
      "Endpoint": "http://127.0.0.1:11434"
    }
  }
}
```

Em produção, basta trocar a configuração via variáveis de ambiente (`AI__Provider=OpenAI`, `AI__Model=gpt-4o-mini`, `AI__OpenAI__ApiKey=...`). Nenhuma linha do `TicketTriageService` ou do endpoint muda.

## Middleware de pipeline: observabilidade sem poluir o domínio

Um dos maiores ganhos do `Microsoft.Extensions.AI` é o padrão _DelegatingHandler_ aplicado a chamadas de IA (através de `DelegatingChatClient`). Repare nas duas linhas encadeadas no `Program.cs`:

- `.UseLogging()` registra automaticamente o início/fim de cada chamada e erros no `ILogger` configurado.
- `.UseOpenTelemetry()` emite spans compatíveis com as convenções semânticas de GenAI (latência, modelo usado, tokens de entrada e saída). Deixar `EnableSensitiveData = false` evita vazar prompts com dados de clientes nos traces de produção.

Você também pode encadear `.UseDistributedCache()` (aproveitando Redis ou cache em memória) para requisições idempotentes, ou escrever um `DelegatingChatClient` customizado para aplicar timeout, _circuit breaker_ ou controle de cota por tenant.

## Testando sem depender de rede ou modelo real

Como o `TicketTriageService` recebe `IChatClient`, testar a lógica da aplicação em CI deixa de exigir internet ou GPU. Um dublê simples implementa a interface e retorna uma resposta controlada:

```csharp
using System.Text.Json;
using Microsoft.Extensions.AI;

public sealed class FakeChatClient(string jsonResponse) : IChatClient
{
    public Task<ChatResponse> GetResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options = null,
        CancellationToken cancellationToken = default)
    {
        var response = new ChatResponse(new ChatMessage(ChatRole.Assistant, jsonResponse));
        return Task.FromResult(response);
    }

    public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
        IEnumerable<ChatMessage> messages,
        ChatOptions? options = null,
        CancellationToken cancellationToken = default) =>
        throw new NotImplementedException();

    public object? GetService(Type serviceType, object? serviceKey = null) => null;

    public void Dispose() { }
}
```

Com isso, seus testes unitários validam o contrato de desserialização, comportamento em caso de erro e construção das mensagens em milissegundos. Os testes de qualidade de prompt (avaliações contra modelos reais) ficam separados em uma suíte própria, rodando sob demanda ou em pipelines dedicados.

## O que levar para produção

Adotar `IChatClient` desde a primeira feature de IA evita a armadilha de espalhar SDKs proprietários pela base de código:

1. **Domínio isolado:** serviços dependem só de `IChatClient` e DTOs fortemente tipados.
2. **Desenvolvimento local viável:** qualquer pessoa do time sobe um modelo via Ollama e testa o fluxo completo offline.
3. **Observabilidade centralizada:** logging, telemetria e cache entram no pipeline de DI uma única vez.
4. **Evolução previsível:** quando precisar introduzir _function calling_ ou orquestração multi-agente (com Semantic Kernel ou agentes customizados), o mesmo `IChatClient` continua sendo a base.
