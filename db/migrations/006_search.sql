-- Nome sem acento e em minúsculas, mantido pelo banco. Tirar o acento antes de lower() dá o mesmo resultado em qualquer idioma do servidor.
-- Sem índice de trigramas: com RLS o Postgres não usa LIKE como condição de índice, e a leitura já parte só da organização.
alter table nodes add column search_name text not null
  generated always as (lower(regexp_replace(normalize(name, NFD), '[\u0300-\u036f]', '', 'g'))) stored;
