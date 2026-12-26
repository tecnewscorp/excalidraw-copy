alter table organizations add column ai_enabled boolean not null default true;
grant update (ai_enabled) on organizations to acervo_app;

-- Uma linha por pergunta à IA, para o limite mensal e o custo. O texto da pergunta e da resposta não é guardado.
create table questions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations on delete cascade,
  user_id uuid not null references users,
  node_id uuid not null,
  -- failed não entra no limite: a IA não chegou a responder.
  status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  model text,
  input_tokens int not null default 0,
  cache_write_tokens int not null default 0,
  cache_read_tokens int not null default 0,
  output_tokens int not null default 0,
  created_at timestamptz not null default now()
);
create index questions_org on questions (org_id, created_at);
alter table questions enable row level security;
create policy tenant on questions to acervo_app using (org_id = current_org());
grant select, insert, update (status, model, input_tokens, cache_write_tokens, cache_read_tokens, output_tokens) on questions to acervo_app;
