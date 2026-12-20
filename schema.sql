create extension if not exists vector;

create table if not exists documents (
  id bigserial primary key,
  source text,
  title text,
  url text,
  content text,
  embedding vector(1536)
);

create index if not exists documents_embedding_idx
  on documents using hnsw (embedding vector_cosine_ops);

create unique index if not exists documents_uniq
  on documents (url, md5(content));