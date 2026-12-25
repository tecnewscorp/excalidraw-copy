-- Portal público: papel próprio, limitado por RLS a uma única solicitação.
-- INHERIT FALSE impede que a aplicação herde as políticas do portal.
do $$ begin
  if not exists (select from pg_roles where rolname = 'acervo_portal') then create role acervo_portal nologin; end if;
end $$;
grant acervo_portal to acervo_app with inherit false, set true;

create table clients (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations on delete cascade,
  folder_id uuid not null unique,
  name text not null check (length(name) between 1 and 255),
  tax_id text,
  contact_name text not null check (length(contact_name) between 1 and 120),
  contact_email text not null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, folder_id) references nodes (org_id, id)
);
create unique index clients_tax_id on clients (org_id, tax_id) where tax_id is not null;

create table routines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  client_id uuid not null,
  owner_id uuid references users,
  title text not null check (length(title) between 1 and 120),
  items text[] not null check (cardinality(items) between 1 and 50),
  due_day int not null check (due_day between 1 and 28),
  active boolean not null default true,
  last_period date not null, -- última competência já aberta
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, client_id) references clients (org_id, id) on delete cascade
);

create table requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  client_id uuid not null,
  routine_id uuid,
  owner_id uuid references users,
  folder_id uuid not null,
  title text not null,
  period date not null check (extract(day from period) = 1),
  due date not null,
  status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  link_version int not null default 1,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (org_id, id),
  unique (routine_id, period),
  foreign key (org_id, client_id) references clients (org_id, id) on delete cascade,
  foreign key (org_id, routine_id) references routines (org_id, id),
  foreign key (org_id, folder_id) references nodes (org_id, id)
);
create index requests_open on requests (due) where status = 'open';
create index requests_client on requests (client_id, period desc);

create table request_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  request_id uuid not null,
  position int not null,
  label text not null check (length(label) between 1 and 200),
  -- none: o cliente declarou que não houve movimento.
  status text not null default 'pending' check (status in ('pending', 'sent', 'none', 'rejected', 'accepted')),
  note text,
  unique (org_id, id),
  unique (request_id, position),
  foreign key (org_id, request_id) references requests (org_id, id) on delete cascade
);

create table item_files (
  org_id uuid not null,
  item_id uuid not null,
  node_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (item_id, node_id),
  foreign key (org_id, item_id) references request_items (org_id, id) on delete cascade,
  foreign key (org_id, node_id) references nodes (org_id, id) on delete cascade
);

-- Fila de emails, gravada na mesma transação do fato que a gerou.
create table emails (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  request_id uuid not null,
  kind text not null check (kind in ('invite', 'before', 'due', 'late2', 'late7', 'rejected')),
  status text not null default 'queued' check (status in ('queued', 'sent', 'skipped', 'failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  foreign key (org_id, request_id) references requests (org_id, id) on delete cascade
);
create index emails_queue on emails (next_attempt_at) where status = 'queued';
create unique index emails_once on emails (request_id, kind) where kind <> 'rejected';
-- Várias devoluções seguidas viram um só email.
create unique index emails_rejected_pending on emails (request_id) where kind = 'rejected' and status = 'queued';

-- Autoria: usuário interno, cliente do portal ou sistema (ambos nulos).
alter table nodes alter column created_by drop not null;
alter table versions alter column created_by drop not null;
alter table versions add column client_id uuid,
  add foreign key (org_id, client_id) references clients (org_id, id) on delete set null (client_id);
alter table events add column client_id uuid,
  add foreign key (org_id, client_id) references clients (org_id, id) on delete set null (client_id);
alter table uploads alter column user_id drop not null;
alter table uploads add column item_id uuid,
  add foreign key (org_id, item_id) references request_items (org_id, id) on delete cascade,
  add check (num_nonnulls(user_id, item_id) = 1);
create index uploads_item on uploads (item_id) where item_id is not null;

create function current_request() returns uuid language sql stable
  as $$ select nullif(current_setting('app.request_id', true), '')::uuid $$;

create function is_trashed(p_node uuid) returns boolean language sql stable as $$
  with recursive up as (
    select id, parent_id, deleted_at from nodes where id = p_node
    union all select n.id, n.parent_id, n.deleted_at from nodes n join up on n.id = up.parent_id
  ) select coalesce(bool_or(deleted_at is not null), true) from up
$$;

-- Leitura anterior ao contexto do portal. Quem chama ainda precisa validar a assinatura do link.
create function portal_lookup(p_request uuid)
returns table (org_id uuid, link_version int) language sql stable security definer
set search_path = pg_catalog, public as $$
  select r.org_id, r.link_version from public.requests r
  where r.id = p_request and r.status <> 'cancelled' and not public.is_trashed(r.folder_id)
$$;
revoke execute on function portal_lookup(uuid) from public;
grant execute on function portal_lookup(uuid) to acervo_app;

do $$ declare t text; begin
  foreach t in array array['clients', 'routines', 'requests', 'request_items', 'item_files', 'emails'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I to acervo_app using (org_id = current_org())', t);
    execute format('grant select, insert on %I to acervo_app', t);
  end loop;
  foreach t in array array['clients', 'routines', 'requests', 'request_items', 'emails', 'nodes', 'organizations', 'users'] loop
    execute format('create policy worker on %I to acervo_worker using (true)', t);
    execute format('grant select on %I to acervo_worker', t);
  end loop;
end $$;
grant update (name, tax_id, contact_name, contact_email) on clients to acervo_app;
grant update (active, last_period) on routines to acervo_app;
grant update (status, link_version, closed_at) on requests to acervo_app;
grant update (status, note) on request_items to acervo_app;
grant insert on requests, request_items, nodes, emails to acervo_worker;
grant update (last_period) on routines to acervo_worker;
grant update (status, attempts, next_attempt_at, sent_at) on emails to acervo_worker;

grant usage on schema public to acervo_portal;
create policy portal on organizations for select to acervo_portal using (id = current_org());
create policy portal on requests for select to acervo_portal using (org_id = current_org() and id = current_request());
create policy portal on clients for select to acervo_portal using (id in (select client_id from requests));
create policy portal on request_items to acervo_portal using (org_id = current_org() and request_id = current_request());
create policy portal on item_files to acervo_portal using (org_id = current_org() and item_id in (select id from request_items));
create policy portal on uploads to acervo_portal using (org_id = current_org() and item_id in (select id from request_items));
create policy portal on nodes to acervo_portal
  using (org_id = current_org() and kind = 'file' and parent_id in (select folder_id from requests));
create policy portal on versions to acervo_portal using (org_id = current_org() and node_id in (select id from nodes));
create policy portal on events for insert to acervo_portal
  with check (org_id = current_org() and actor_id is null and client_id in (select client_id from requests));

grant select (id, name) on organizations to acervo_portal;
grant select on requests, request_items, uploads, item_files, nodes, versions to acervo_portal;
grant select (id, name, contact_name) on clients to acervo_portal;
grant update (status, note) on request_items to acervo_portal;
grant insert on uploads, item_files, nodes, versions, events to acervo_portal;
grant update (status, version_id) on uploads to acervo_portal;
grant update (current_version_id) on nodes to acervo_portal;
