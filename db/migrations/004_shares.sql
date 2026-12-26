-- Links públicos de compartilhamento: leitura e download, com validade e senha opcionais.
do $$ begin
  if not exists (select from pg_roles where rolname = 'acervo_share') then create role acervo_share nologin; end if;
end $$;
grant acervo_share to acervo_app with inherit false, set true;

create table share_links (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  node_id uuid not null,
  created_by uuid not null references users,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  password_hash text,
  failures int not null default 0,
  locked_until timestamptz,
  downloads int not null default 0,
  foreign key (org_id, node_id) references nodes (org_id, id) on delete cascade
);
create index share_links_node on share_links (org_id, node_id) where revoked_at is null;

create function current_share() returns uuid language sql stable
  as $$ select nullif(current_setting('app.share_id', true), '')::uuid $$;
create function current_share_node() returns uuid language sql stable
  as $$ select nullif(current_setting('app.share_node', true), '')::uuid $$;

-- Verdadeiro só para o item compartilhado e o que está dentro dele, sem nada na lixeira no caminho.
create function in_share(p_node uuid) returns boolean language sql stable security definer
set search_path = pg_catalog, public as $$
  with recursive up as (
    select id, parent_id, deleted_at from public.nodes where id = p_node and org_id = public.current_org()
    union all
    select n.id, n.parent_id, n.deleted_at from public.nodes n join up on n.id = up.parent_id
    where up.id <> public.current_share_node()
  )
  select coalesce(bool_or(id = public.current_share_node()) and bool_and(deleted_at is null), false) from up
$$;

-- Leitura anterior ao contexto. Quem chama ainda precisa validar a assinatura do link e a senha.
create function share_lookup(p_link uuid)
returns table (org_id uuid, node_id uuid, password_hash text, locked boolean) language sql stable security definer
set search_path = pg_catalog, public as $$
  select s.org_id, s.node_id, s.password_hash, coalesce(s.locked_until > now(), false) from public.share_links s
  where s.id = p_link and s.revoked_at is null and (s.expires_at is null or s.expires_at > now())
    and not public.is_trashed(s.node_id)
$$;

revoke execute on function in_share(uuid), share_lookup(uuid) from public;
grant execute on function in_share(uuid) to acervo_share;
grant execute on function share_lookup(uuid) to acervo_app;

alter table share_links enable row level security;
create policy tenant on share_links to acervo_app using (org_id = current_org());
grant select, insert on share_links to acervo_app;
grant update (revoked_at) on share_links to acervo_app;

grant usage on schema public to acervo_share;
create policy share on organizations for select to acervo_share using (id = current_org());
create policy share on share_links to acervo_share using (org_id = current_org() and id = current_share());
create policy share on nodes for select to acervo_share using (org_id = current_org() and in_share(id));
-- Só a versão atual: versões antigas não saem pelo link.
create policy share on versions for select to acervo_share using (org_id = current_org()
  and exists (select from nodes n where n.id = versions.node_id and n.current_version_id = versions.id));
create policy share on events for insert to acervo_share
  with check (org_id = current_org() and actor_id is null and client_id is null and type = 'share.downloaded' and in_share(node_id));

grant select (id, name) on organizations to acervo_share;
grant select (id, org_id, expires_at, failures, downloads) on share_links to acervo_share;
grant update (failures, locked_until, downloads) on share_links to acervo_share;
grant select (id, org_id, parent_id, kind, name, current_version_id, updated_at) on nodes to acervo_share;
grant select (id, org_id, node_id, number, size, scan, storage_key) on versions to acervo_share;
grant insert on events to acervo_share;
