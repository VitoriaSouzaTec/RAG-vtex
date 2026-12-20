# RAG VTEX 🔎

Assistente de documentação com **RAG (Retrieval-Augmented Generation)** sobre as docs públicas da **VTEX** e de parceiros do ecossistema, como a **Awin**.

Você faz uma pergunta em linguagem natural ("como funciona a relação entre doca, armazém e transportadora?") e ele responde **com base na documentação oficial**, sempre citando as fontes.

> Projeto de estudo de IA aplicada, criado para entender RAG na prática: ingestão, embeddings, busca vetorial e geração com fontes.

---

## Como funciona

```mermaid
flowchart LR
    A[Docs VTEX / Awin<br/>.md / .mdx] --> B[Chunking<br/>por seção ## / ###]
    B --> C[Embeddings<br/>text-embedding-3-small]
    C --> D[(Postgres + pgvector<br/>índice HNSW)]

    Q[Pergunta] --> E[Embedding da pergunta]
    E --> F[Busca por similaridade<br/>cosseno]
    D --> F
    F --> G[Documentos completos<br/>dos melhores resultados]
    G --> H[LLM<br/>gpt-4o-mini]
    H --> R[Resposta + fontes]
```

**1. Ingestão** (`ingest.ts`)
- Lê as docs (arquivos `.md` / `.mdx` dos repositórios oficiais e o `llms.txt` da Awin)
- Limpa o conteúdo (frontmatter, imports MDX, blocos repetidos)
- Quebra em **chunks por seção** (títulos `##` / `###`), com limite de tamanho
- Gera os embeddings e salva no Postgres com `pgvector`

**2. Consulta** (`ask.ts`)
- Gera o embedding da pergunta
- Busca os chunks mais próximos (distância de cosseno)
- Recupera os **documentos completos** dos melhores resultados (*parent document retrieval*)
- Envia ao LLM com instruções para responder **só com base no contexto** e citar as fontes `[n]`

---

## Stack

| Camada | Tecnologia |
|---|---|
| Linguagem | TypeScript (Node.js + `tsx`) |
| LLM e embeddings | OpenAI via [Vercel AI SDK](https://ai-sdk.dev) |
| Banco vetorial | PostgreSQL + [pgvector](https://github.com/pgvector/pgvector) |
| Driver | [postgres.js](https://github.com/porsager/postgres) |
| Infra local | Podman (container `pgvector/pgvector`) |

---

## Fontes indexadas

| Fonte | Conteúdo | Idioma |
|---|---|---|
| [VTEX Developer Portal](https://github.com/vtexdocs/dev-portal-content) | FastStore, VTEX IO, Checkout, Logistics, Catalog, Orders, Pricing, Promotions, Search, troubleshooting | EN |
| [VTEX Help Center](https://github.com/vtexdocs/help-center-content) | Logística, kits, checkout, pedidos, promoções, pagamentos, known issues | PT |
| [Awin](https://help.awin.com/llms.txt) | Tracking, de-duplication, APIs | EN |

Todas as fontes são **documentações públicas**.

---

## Como rodar

### 1. Pré-requisitos
- Node.js 20+
- Podman ou Docker
- Chave da API da OpenAI

### 2. Banco de dados
```bash
podman run -d --name rag-db \
  -e POSTGRES_PASSWORD=senha \
  -p 5433:5432 \
  -v ragdata:/var/lib/postgresql/data \
  docker.io/pgvector/pgvector:pg17

podman exec -i rag-db psql -U postgres < schema.sql
podman exec -it rag-db psql -U postgres -c "create unique index if not exists documents_uniq on documents (url, md5(content));"
```

### 3. Projeto
```bash
npm install
cp .env.example .env   # preencha OPENAI_API_KEY e DATABASE_URL
```

### 4. Clonar as docs
```bash
git clone --depth 1 https://github.com/vtexdocs/dev-portal-content.git
git clone --depth 1 https://github.com/vtexdocs/help-center-content.git
```

### 5. Indexar (uma fonte por vez)
```bash
npx tsx ingest.ts dev    # VTEX Developer Portal
npx tsx ingest.ts help   # VTEX Help Center (PT)
npx tsx ingest.ts awin   # Awin
```

### 6. Perguntar
```bash
npx tsx ask.ts "como funciona a relação entre doca, armazém e transportadora?"
npx tsx ask.ts "como sobrescrever um componente nativo no FastStore?"
```

---

## Decisões técnicas

- **Chunking por seção** em vez de tamanho fixo: mantém cada trecho com um assunto completo e preserva os títulos como contexto.
- **Título do documento em cada chunk**: melhora a busca, porque o chunk carrega de onde veio.
- **Help Center em português**: perguntas em PT sobre docs em EN perdem precisão na busca. Indexar o conteúdo em PT resolveu boa parte dos casos de negócio.
- **Parent document retrieval**: a busca acha os chunks, mas o LLM recebe o **documento inteiro**. Isso evita respostas cortadas no meio de um passo a passo.
- **Filtro de versões antigas**: docs marcadas como `v1` ou `deprecated` são ignoradas para não misturar versões.
- **Deduplicação no banco**: índice único em `(url, md5(content))` + `on conflict do nothing`, permitindo reindexar sem duplicar.
- **Banco portável**: conexão via `DATABASE_URL` padrão do Postgres. Para publicar, basta trocar por um Postgres gerenciado (Supabase, Neon) e rodar o `schema.sql`.

---

## Aprendizados

Um "Não encontrei" pode ter **três causas diferentes**, e diagnosticar qual delas aconteceu foi a parte mais valiosa do projeto:

1. **A informação não existe na base.** O comportamento correto é dizer que não encontrou.
2. **A busca não trouxe o documento certo.** Normalmente é um problema de **vocabulário**: a pergunta usa uma palavra ("pré-selecionado") e a doc usa outra ("kit padrão").
3. **O documento veio, mas o prompt impediu a resposta.** Um prompt rígido demais bloqueia informações implícitas, e um frouxo demais abre espaço para alucinação.

Encontrar o equilíbrio entre "não responde" e "inventa" é o ajuste central de um RAG.

---

## Limitações

- O RAG explica **como a plataforma funciona**, mas não enxerga a **configuração real de uma loja**. Para isso, seria necessário um agente com acesso às APIs da VTEX.
- Parte do Help Center descreve a **arquitetura legada** (CMS antigo), que pode diferir de lojas em FastStore ou VTEX IO.
- Respostas devem ser conferidas na fonte citada.

---

## Próximos passos

- [ ] **Busca híbrida** (semântica + palavra-chave com `tsvector`) para termos exatos
- [ ] **Reescrita da pergunta** antes da busca, para resolver diferenças de vocabulário
- [ ] **Reranking** dos resultados
- [ ] **Golden set** de perguntas reais com métricas (recall@k e % de respostas corretas)
- [ ] **Reindexação incremental** por hash/commit
- [ ] **Interface de chat** em Next.js
- [ ] Deploy com Postgres gerenciado

---

## Estrutura

```
rag-vtex/
├── db.ts           # conexão com o Postgres
├── schema.sql      # tabela, extensão pgvector e índice
├── ingest.ts       # ingestão: leitura, chunking, embeddings e gravação
├── ask.ts          # consulta: busca vetorial + geração da resposta
├── .env.example
└── package.json
```