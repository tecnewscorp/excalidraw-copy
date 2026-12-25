-- Papéis sem login: cada ambiente concede credenciais fora da migração.
do $$ begin
  if not exists (select from pg_roles where rolname = 'acervo_app') then create role acervo_app nologin; end if;
  if not exists (select from pg_roles where rolname = 'acervo_worker') then create role acervo_worker nologin; end if;
end $$;

create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text not null,
  created_at timestamptz not null default now()
);
create unique index users_email on users (lower(email));

create table memberships (
  org_id uuid not null references organizations on delete cascade,
  user_id uuid not null references users on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member')),
  primary key (org_id, user_id)
);
create index memberships_user on memberships (user_id);

-- Toda FK entre tabelas de cliente inclui org_id: o banco recusa
-- qualquer referência que cruze organizações.
create table nodes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations on delete cascade,
  parent_id uuid,
  kind text not null check (kind in ('folder', 'file')),
  name text not null check (length(name) between 1 and 255),
  current_version_id uuid,
  created_by uuid not null references users,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, parent_id) references nodes (org_id, id),
  check (parent_id <> id),
  check (kind = 'file' or current_version_id is null)
);
create unique index nodes_live_name on nodes (org_id, parent_id, lower(name)) nulls not distinct
  where deleted_at is null;
create index nodes_trash on nodes (org_id, deleted_at) where deleted_at is not null;

create table versions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  node_id uuid not null,
  number int not null,
  storage_key text not null unique,
  size bigint not null check (size >= 0),
  mime text not null,
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  hashed_at timestamptz,
  hash_attempts int not null default 0,
  created_by uuid not null references users,
  created_at timestamptz not null default now(),
  unique (node_id, number),
  unique (org_id, id),
  foreign key (org_id, node_id) references nodes (org_id, id) on delete cascade
);
create index versions_unhashed on versions (hash_attempts, created_at) where sha256 is null;
alter table nodes add foreign key (org_id, current_version_id) references versions (org_id, id)
  deferrable initially deferred;

create function versions_hash_is_final() returns trigger language plpgsql as $$
begin
  if old.sha256 is not null then raise exception 'hash da versão já registrado'; end if;
  return new;
end $$;
create trigger versions_hash_is_final before update on versions
  for each row execute function versions_hash_is_final();

create table grants (
  org_id uuid not null,
  node_id uuid not null,
  user_id uuid not null,
  level int not null check (level between 1 and 3), -- 1 leitor, 2 editor, 3 gestor
  primary key (node_id, user_id),
  foreign key (org_id, node_id) references nodes (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index grants_user on grants (org_id, user_id);

create table uploads (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations on delete cascade,
  user_id uuid not null references users,
  parent_id uuid,
  name text not null,
  size bigint not null check (size >= 0),
  mime text not null,
  last_modified bigint not null,
  part_size int not null,
  storage_key text not null unique,
  multipart_id text not null,
  status text not null default 'open' check (status in ('open', 'done', 'aborted')),
  version_id uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  foreign key (org_id, parent_id) references nodes (org_id, id) on delete cascade,
  foreign key (org_id, version_id) references versions (org_id, id) on delete cascade
);
create index uploads_open on uploads (expires_at) where status = 'open';

create table events (
  id bigint generated always as identity primary key,
  org_id uuid not null references organizations on delete cascade,
  actor_id uuid references users,
  node_id uuid,
  type text not null,
  data jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index events_node on events (org_id, node_id, id desc);

-- Contexto do pedido, definido por transação.
create function current_org() returns uuid language sql stable
  as $$ select nullif(current_setting('app.org_id', true), '')::uuid $$;
create function current_actor() returns uuid language sql stable
  as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

-- Nível efetivo do usuário atual: maior concessão no nó ou em qualquer ancestral.
create function node_access(p_node uuid, out level int, out trashed boolean) language sql stable as $$
  with recursive up as (
    select id, parent_id, deleted_at from nodes where id = p_node and org_id = current_org()
    union all
    select n.id, n.parent_id, n.deleted_at from nodes n join up on n.id = up.parent_id
  ), me as (
    select role from memberships where org_id = current_org() and user_id = current_actor()
  )
  select
    case
      when not exists (select from up) or not exists (select from me) then 0
      when (select role from me) in ('owner', 'admin') then 3
      else coalesce((select max(g.level) from grants g join up on g.node_id = up.id
                     where g.user_id = current_actor()), 0)
    end,
    coalesce((select bool_or(deleted_at is not null) from up), false)
$$;

-- Única leitura permitida antes de existir contexto de organização.
create function login_lookup(p_email text)
returns table (user_id uuid, org_id uuid) language sql stable security definer
set search_path = pg_catalog, public as $$
  select u.id, m.org_id from public.users u join public.memberships m on m.user_id = u.id
  where lower(u.email) = lower(p_email) order by m.org_id limit 1
$$;
revoke execute on function login_lookup(text) from public;

alter table organizations enable row level security;
alter table users enable row level security;
alter table memberships enable row level security;
alter table nodes enable row level security;
alter table versions enable row level security;
alter table grants enable row level security;
alter table uploads enable row level security;
alter table events enable row level security;

create policy tenant on organizations to acervo_app using (id = current_org());
create policy tenant on memberships to acervo_app using (org_id = current_org());
create policy tenant on users to acervo_app
  using (id in (select user_id from memberships where org_id = current_org()));
create policy tenant on nodes to acervo_app using (org_id = current_org());
create policy tenant on versions to acervo_app using (org_id = current_org());
create policy tenant on grants to acervo_app using (org_id = current_org());
create policy tenant on uploads to acervo_app using (org_id = current_org());
create policy tenant on events to acervo_app using (org_id = current_org());

create policy worker on versions to acervo_worker using (true);
create policy worker on uploads to acervo_worker using (true);
create policy worker on events to acervo_worker using (true);

grant usage on schema public to acervo_app, acervo_worker;
grant execute on function login_lookup(text) to acervo_app;
grant select on organizations, users, memberships to acervo_app;
grant select, insert, update on nodes, uploads to acervo_app;
grant select, insert, update, delete on grants to acervo_app;
-- Versões e eventos: a aplicação só acrescenta, nunca altera nem apaga.
grant select, insert on versions, events to acervo_app;
grant select, update (sha256, hashed_at, hash_attempts) on versions to acervo_worker;
grant select, update (status) on uploads to acervo_worker;
grant insert on events to acervo_worker;
