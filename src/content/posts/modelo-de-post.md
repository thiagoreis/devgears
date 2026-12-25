---
title: "Modelo de post"
description: "Rascunho de referência com o frontmatter padrão do DevGears. Não é publicado enquanto draft for true."
pubDatetime: 2026-11-16T12:00:00-03:00
trail: ia-com-dotnet
level: Intermediário
readingTime: "5 min"
tags:
  - dotnet
  - ai
draft: true
---

Copie este arquivo, troque o nome e o conteúdo, e remova `draft: true` para publicar.

## Campos do frontmatter

- `trail`: slug da trilha (`ia-com-dotnet`, `ia-com-python`, `como-funciona` ou `linux`).
- `level`: nível técnico (`Iniciante`, `Intermediário` ou `Avançado`).
- `readingTime`: opcional (ex.: `"8 min"`). Se omitido, o site calcula automaticamente.
- `tags`: tags da stack (ex.: `dotnet`, `python`, `rag`, `linux`, `docker`).
- `featured: true`: destaca o post na página inicial.
- `modDatetime`: registra a data de atualização.
- `canonicalURL`: aponta o endereço original quando republicado de outro lugar.

## Bloco de código

```csharp
Console.WriteLine("Olá, DevGears!");
```

> [!NOTE]
> Callouts como este também funcionam.
