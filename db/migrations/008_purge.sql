-- Exclusão definitiva. A aplicação segue sem permissão de apagar: só passa por estas funções,
-- que conferem o acesso de novo e enfileiram o que sai do storage na mesma transação.
create table deletions (
  storage_key text primary key,
  multipart_id text,
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index deletions_queue on deletions (next_attempt_at);
alter table deletions enable row level security;
create policy worker on deletions to acervo_worker using (true);
grant select, update (attempts, next_attempt_at), delete on deletions to acervo_worker;

-- Um índice por chave estrangeira. Sem isso, cada linha apagada percorre a organização inteira.
-- Sem org_id de propósito: um índice com ela atrairia o planejador para varrer a organização nas conferências de envio.
create index nodes_parent on nodes (parent_id);
create index nodes_current_version on nodes (current_version_id);
create index versions_node on versions (node_id);
create index uploads_parent on uploads (parent_id);
create index uploads_version on uploads (version_id);
create index grants_node on grants (node_id);
create index item_files_node on item_files (node_id);
create index share_links_any_node on share_links (node_id);
create index requests_folder on requests (folder_id);
create index versions_client on versions (client_id) where client_id is not null;
create index events_client on events (client_id) where client_id is not null;
create index emails_request on emails (request_id) where request_id is not null;

-- Os itens e tudo que está dentro deles, na lixeira ou não. Só devolve ids da organização atual.
create function purge_tree(p_ids uuid[]) returns table (id uuid, kind text) language sql stable security definer
set search_path = pg_catalog, public as $$
  with recursive down as (
    select n.id, n.kind from nodes n where n.id = any(p_ids) and n.org_id = current_org()
    union
    -- Só pastas têm filhos: procurar dentro de cada arquivo tornaria pastas grandes quadráticas.
    select n.id, n.kind from down cross join lateral (select c.id, c.kind, c.org_id from nodes c where c.parent_id = down.id offset 0) n
    where down.kind = 'folder' and n.org_id = current_org()
  ) select id, kind from down
$$;

create function purge_nodes(p_ids uuid[]) returns void language plpgsql security definer
set search_path = pg_catalog, public as $$
declare v_ids uuid[]; v_seen int := -1; v_clients uuid[]; v_requests uuid[];
begin
  perform pg_advisory_xact_lock(hashtextextended('move:' || public.current_org(), 0));
  -- Trava a árvore e relê até estabilizar: um envio que terminava agora pode ter acrescentado um arquivo.
  loop
    select coalesce(array_agg(t.id), '{}') into v_ids from public.purge_tree(p_ids) t;
    exit when cardinality(v_ids) = v_seen;
    v_seen := cardinality(v_ids);
    perform 1 from public.nodes n where n.id = any(v_ids) order by n.id for update;
  end loop;
  if exists (
    select from unnest(p_ids) i left join public.nodes n on n.id = i and n.org_id = public.current_org()
    where n.deleted_at is null or (select a.level from public.node_access(i) a) < 3
  ) then raise exception 'item fora da lixeira ou sem acesso' using errcode = 'AC001'; end if;

  select coalesce(array_agg(c.id), '{}') into v_clients from public.clients c where c.folder_id = any(v_ids);
  select coalesce(array_agg(r.id), '{}') into v_requests from public.requests r where r.folder_id = any(v_ids) or r.client_id = any(v_clients);

  insert into public.deletions (storage_key) select v.storage_key from public.versions v where v.node_id = any(v_ids);
  insert into public.deletions (storage_key, multipart_id) select u.storage_key, u.multipart_id from public.uploads u
    where u.status = 'open' and (u.parent_id = any(v_ids)
      or u.item_id in (select i.id from public.request_items i where i.request_id = any(v_requests)));

  delete from public.requests where id = any(v_requests);
  delete from public.clients where id = any(v_clients);
  delete from public.nodes where id = any(v_ids);
end $$;

-- Apaga versões antigas de um arquivo. A atual nunca sai por aqui.
create function purge_versions(p_node uuid, p_from int, p_to int) returns table (number int, size bigint) language plpgsql security definer
set search_path = pg_catalog, public as $$
declare v_current uuid;
begin
  select n.current_version_id into v_current from public.nodes n where n.id = p_node and n.org_id = public.current_org() for update;
  if v_current is null or (select a.level < 3 or a.trashed from public.node_access(p_node) a) then
    raise exception 'sem acesso' using errcode = 'AC001';
  end if;
  return query
    with gone as (
      delete from public.versions v where v.node_id = p_node and v.number between p_from and p_to and v.id <> v_current
      returning v.number, v.size, v.storage_key
    ), queued as (insert into public.deletions (storage_key) select g.storage_key from gone g)
    select g.number, g.size from gone g order by g.number;
end $$;

revoke execute on function purge_tree(uuid[]), purge_nodes(uuid[]), purge_versions(uuid, int, int) from public;
grant execute on function purge_tree(uuid[]), purge_nodes(uuid[]), purge_versions(uuid, int, int) to acervo_app;
