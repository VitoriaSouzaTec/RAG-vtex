import 'dotenv/config';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { embedMany } from 'ai';
import { openai } from '@ai-sdk/openai';
import { sql } from './db';

const model = openai.embedding('text-embedding-3-small');

type Chunk = { source: string; title: string; url: string; content: string };

function chunkMarkdown(md: string, maxChars = 2000): string[] {
  const body = md
    .replace(/^---[\s\S]*?---/, '')
    .replace(/> ## Documentation Index[\s\S]*?exploring further\.\n/, '')
    .replace(/^(import|export) .*$/gm, '');
  return body
    .split(/\n(?=#{2,3} )/)
    .flatMap((s) => {
      const out: string[] = [];
      for (let i = 0; i < s.length; i += maxChars) out.push(s.slice(i, i + maxChars));
      return out;
    })
    .map((s) => s.trim())
    .filter((s) => s.length > 100);
}

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((e) =>
      e.isDirectory() ? walk(join(dir, e.name)) : /\.mdx?$/.test(e.name) ? [join(dir, e.name)] : [],
    ),
  );
  return files.flat();
}

function getTitle(md: string, fallback: string) {
  return md.match(/title:\s*["']?(.+?)["']?\n/)?.[1] ?? fallback;
}

async function vtexDevChunks(dirs: string[]): Promise<Chunk[]> {
  const files = (await Promise.all(dirs.map((d) => walk(`dev-portal-content/docs/${d}`)))).flat();
  const chunks: Chunk[] = [];
  for (const file of files) {
    const md = await readFile(file, 'utf8');
    const title = getTitle(md, file);
    const url = file
      .replace('dev-portal-content/docs/', 'https://developers.vtex.com/docs/')
      .replace(/\.mdx?$/, '');
    for (const content of chunkMarkdown(md)) {
      chunks.push({ source: 'vtex-dev', title, url, content: `# ${title}\n${content}` });
    }
  }
  return chunks;
}

async function helpCenterChunks(keywords: string[]): Promise<Chunk[]> {
  const files = await walk('help-center-content/docs/pt');
  const chunks: Chunk[] = [];
  for (const file of files) {
    const md = await readFile(file, 'utf8');
    const title = getTitle(md, file);
    const alvo = `${file} ${title}`.toLowerCase();
    if (!keywords.some((k) => alvo.includes(k))) continue;
    for (const content of chunkMarkdown(md)) {
      chunks.push({ source: 'vtex-help', title, url: file, content: `# ${title}\n${content}` });
    }
  }
  return chunks;
}

async function awinChunks(limit = 50): Promise<Chunk[]> {
  const index = await (await fetch('https://help.awin.com/llms.txt')).text();
  const urls = [...index.matchAll(/\((https:\/\/help\.awin\.com\/[^)]+\.md)\)/g)]
    .map((m) => m[1])
    .slice(0, limit);
  const chunks: Chunk[] = [];
  for (const url of urls) {
    const md = await (await fetch(url)).text();
    const title = getTitle(md, url);
    for (const content of chunkMarkdown(md)) {
      chunks.push({ source: 'awin', title, url: url.replace(/\.md$/, ''), content: `# ${title}\n${content}` });
    }
  }
  return chunks;
}

async function save(chunks: Chunk[]) {
  for (let i = 0; i < chunks.length; i += 100) {
    const batch = chunks.slice(i, i + 100);
    const { embeddings } = await embedMany({ model, values: batch.map((c) => c.content) });

    await sql.begin(async (tx) => {
      for (const [j, c] of batch.entries()) {
        await tx`
          insert into documents (source, title, url, content, embedding)
          values (${c.source}, ${c.title}, ${c.url}, ${c.content}, ${JSON.stringify(embeddings[j])}::vector)
          on conflict do nothing
        `;
      }
    });
    console.log(`salvos ${i + batch.length}/${chunks.length}`);
  }
}

// npx tsx ingest.ts dev | help | awin
const fonte = process.argv[2];

const chunks =
  fonte === 'dev'
    ? await vtexDevChunks([
        'faststore/docs',
        'troubleshooting',
        'guides/vtex-io',
        'guides/Checkout',
        'guides/Logistics',
        'guides/Catalog',
        'guides/Orders',
        'guides/Fulfillment',
        'guides/Pricing',
        'guides/Promotions',
        'guides/Search',
        'guides/VTEX-Platform-Overview',
      ])
    : fonte === 'help'
      ? await helpCenterChunks([
          'checkout', 'kit', 'carrinho', 'logistica', 'logística', 'doca', 'transportadora',
          'frete', 'estoque', 'pedido', 'promoc', 'promoç', 'pagamento', 'sku', 'known-issues',
        ])
      : fonte === 'awin'
        ? await awinChunks()
        : [];

console.log(`${chunks.length} chunks de "${fonte}"`);
if (chunks.length) await save(chunks);
await sql.end();