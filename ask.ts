import 'dotenv/config';
import { embed, generateText } from 'ai';
import { openai } from '@ai-sdk/openai';
import { sql } from './db';

const question = process.argv.slice(2).join(' ');
if (!question) {
  console.log('Uso: npx tsx ask.ts "sua pergunta"');
  process.exit(1);
}

const { embedding } = await embed({
  model: openai.embedding('text-embedding-3-small'),
  value: question,
});
const vetor = JSON.stringify(embedding);

// 1. busca os chunks mais parecidos, ignorando versões antigas
const top = await sql<{ url: string; similarity: number }[]>`
  select url, 1 - (embedding <=> ${vetor}::vector) as similarity
  from documents
  where title not ilike '%(v1)%' and title not ilike '%deprecated%'
  order by embedding <=> ${vetor}::vector
  limit 10
`;

// 2. pega os 3 documentos mais relevantes (sem repetir)
const melhores = new Map<string, number>();
for (const r of top) {
  if (melhores.size >= 5) break;
  if (!melhores.has(r.url)) melhores.set(r.url, r.similarity);
}

// 3. monta cada documento completo, na ordem original dos chunks
const MAX_CHARS_POR_DOC = 12000;
const docs: { title: string; source: string; url: string; similarity: number; texto: string }[] = [];

for (const [url, similarity] of melhores) {
  const partes = await sql<{ title: string; source: string; content: string }[]>`
    select title, source, content from documents where url = ${url} order by id
  `;
  const title = partes[0].title;
  const texto = partes
    .map((p) => p.content.replace(`# ${title}\n`, ''))
    .join('\n\n')
    .slice(0, MAX_CHARS_POR_DOC);
  docs.push({ title, source: partes[0].source, url, similarity, texto });
}

const context = docs
  .map((d, i) => `[${i + 1}] (${d.source}) ${d.title}\n${d.texto}`)
  .join('\n\n---\n\n');

const { text } = await generateText({
  model: openai('gpt-4o-mini'),
  temperature: 0.1,
  system: `Você é um assistente de documentação da VTEX e parceiros.
Responda em português usando SOMENTE o contexto abaixo. Cite as fontes como [n].
Quando for um passo a passo, inclua todos os passos e trechos de código relevantes.
Se a resposta estiver implícita no contexto, explique e deixe claro que é uma conclusão a partir da fonte [n].
Só diga "Não encontrei isso na documentação." se o contexto realmente não tratar do assunto."

${context}`,
  prompt: question,
});

console.log(text, '\n\nFontes:');
docs.forEach((d, i) => console.log(`[${i + 1}] ${d.title} (${d.similarity.toFixed(2)}): ${d.url}`));

await sql.end();