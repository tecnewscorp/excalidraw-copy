-- Acesso sem senha, sessões revogáveis, convites e antivírus.

create table login_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 minutes',
  used_at timestamptz
);
create index login_links_user on login_links (user_id, created_at);

create table sessions (
  token_hash text primary key, -- o valor do cookie nunca é guardado
  user_id uuid not null,
  org_id uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  -- Sair da organização derruba as sessões junto.
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index sessions_user on sessions (user_id, created_at desc);

create table invites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations on delete cascade,
  email text not null check (email = lower(email)),
  name text not null check (length(name) between 1 and 120),
  role text not null check (role in ('owner', 'admin', 'member')),
  created_by uuid references users,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz
);
create unique index invites_open on invites (org_id, email) where accepted_at is null;

alter table emails alter column org_id drop not null, alter column request_id drop not null;
alter table emails drop constraint emails_kind_check;
alter table emails
  add column login_id uuid references login_links on delete cascade,
  add column invite_id uuid references invites on delete cascade,
  add check (kind in ('invite', 'before', 'due', 'late2', 'late7', 'rejected', 'login', 'team')),
  add check (num_nonnulls(request_id, login_id, invite_id) = 1);

-- unscanned: grande ou complexo demais para verificar. Exige confirmação para baixar.
alter table versions
  add column scan text not null default 'pending' check (scan in ('pending', 'clean', 'infected', 'unscanned')),
  add column scan_detail text,
  add column inspect_after timestamptz not null default now();
drop index versions_unhashed;
create index versions_uninspected on versions (inspect_after) where scan = 'pending';
create or replace function versions_hash_is_final() returns trigger language plpgsql as $$
begin
  if old.sha256 is not null and new.sha256 is distinct from old.sha256 then raise exception 'hash da versão já registrado'; end if;
  return new;
end $$;

alter table login_links enable row level security;
alter table sessions enable row level security;
alter table invites enable row level security;
create policy tenant on invites to acervo_app using (org_id = current_org());
grant select, insert, delete on invites to acervo_app;
grant update (role), delete on memberships to acervo_app;

create policy worker on login_links to acervo_worker using (true);
create policy worker on sessions to acervo_worker using (true);
create policy worker on invites to acervo_worker using (true);
create policy worker on memberships for select to acervo_worker using (true);
create policy worker on item_files for select to acervo_worker using (true);
grant select, delete on login_links, sessions to acervo_worker;
grant select on invites, memberships, item_files to acervo_worker;
grant update (scan, scan_detail, inspect_after) on versions to acervo_worker;
grant update (status, note) on request_items to acervo_worker;

-- A aplicação não lê sessões nem links de acesso: só passa por estas funções.
drop function login_lookup(text);

create function login_request(p_email text) returns void language plpgsql security definer
set search_path = pg_catalog, public as $$
declare v_user uuid; v_link uuid;
begin
  select u.id into v_user from public.users u where lower(u.email) = lower(p_email)
    and exists (select from public.memberships m where m.user_id = u.id) for update;
  if v_user is null then return; end if;
  if (select count(*) from public.login_links l where l.user_id = v_user and l.created_at > now() - interval '1 hour') >= 5 then return; end if;
  insert into public.login_links (user_id) values (v_user) returning id into v_link;
  insert into public.emails (login_id, kind) values (v_link, 'login');
end $$;

create function login_consume(p_link uuid, p_session text) returns boolean language plpgsql security definer
set search_path = pg_catalog, public as $$
declare v_user uuid; v_org uuid;
begin
  update public.login_links set used_at = now() where id = p_link and used_at is null and expires_at > now() returning user_id into v_user;
  if v_user is null then return false; end if;
  -- Volta para a última organização usada.
  select m.org_id into v_org from public.memberships m where m.user_id = v_user
    order by (select max(s.created_at) from public.sessions s where s.user_id = v_user and s.org_id = m.org_id) desc nulls last, m.org_id limit 1;
  if v_org is null then return false; end if;
  insert into public.sessions (token_hash, user_id, org_id) values (p_session, v_user, v_org);
  insert into public.events (org_id, actor_id, type) values (v_org, v_user, 'session.started');
  return true;
end $$;

create function session_lookup(p_session text) returns table (user_id uuid, org_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  select s.user_id, s.org_id from public.sessions s where s.token_hash = p_session and s.expires_at > now()
$$;

create function session_end(p_session text) returns void language sql security definer
set search_path = pg_catalog, public as $$ delete from public.sessions where token_hash = p_session $$;

create function session_orgs(p_session text) returns table (id uuid, name text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select o.id, o.name from public.sessions s join public.memberships m on m.user_id = s.user_id join public.organizations o on o.id = m.org_id
  where s.token_hash = p_session and s.expires_at > now() order by lower(o.name)
$$;

create function session_switch(p_session text, p_org uuid) returns boolean language sql security definer
set search_path = pg_catalog, public as $$
  with moved as (
    update public.sessions s set org_id = p_org where s.token_hash = p_session and s.expires_at > now()
      and exists (select from public.memberships m where m.user_id = s.user_id and m.org_id = p_org) returning 1
  ) select exists (select from moved)
$$;

create function invite_lookup(p_invite uuid) returns table (org text, name text, email text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select o.name, i.name, i.email from public.invites i join public.organizations o on o.id = i.org_id
  where i.id = p_invite and i.accepted_at is null and i.expires_at > now()
$$;

create function invite_accept(p_invite uuid, p_session text) returns boolean language plpgsql security definer
set search_path = pg_catalog, public as $$
declare v public.invites; v_user uuid;
begin
  update public.invites set accepted_at = now() where id = p_invite and accepted_at is null and expires_at > now() returning * into v;
  if v.id is null then return false; end if;
  insert into public.users (email, name) values (v.email, v.name) on conflict (lower(email)) do nothing;
  select id into v_user from public.users where lower(email) = v.email;
  insert into public.memberships (org_id, user_id, role) values (v.org_id, v_user, v.role) on conflict do nothing;
  insert into public.sessions (token_hash, user_id, org_id) values (p_session, v_user, v.org_id);
  insert into public.events (org_id, actor_id, type, data) values (v.org_id, v_user, 'team.joined', jsonb_build_object('role', v.role));
  return true;
end $$;

do $$ declare f text; begin
  foreach f in array array['login_request(text)', 'login_consume(uuid, text)', 'session_lookup(text)', 'session_end(text)',
    'session_orgs(text)', 'session_switch(text, uuid)', 'invite_lookup(uuid)', 'invite_accept(uuid, text)'] loop
    execute format('revoke execute on function %s from public', f);
    execute format('grant execute on function %s to acervo_app', f);
  end loop;
end $$;
