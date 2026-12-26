-- Cadastro aberto. Organizações criadas à mão continuam no plano pilot, sem limites.
alter table organizations add column plan text not null default 'pilot' check (plan in ('pilot', 'free'));
grant select (plan) on organizations to acervo_portal;

-- Nada além deste pedido existe até a pessoa confirmar o email.
create table signups (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(email)),
  name text not null check (length(name) between 1 and 120),
  org_name text not null check (length(org_name) between 1 and 120),
  source text not null check (source in ('direct', 'share')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 hour',
  used_at timestamptz
);
create index signups_email on signups (email, created_at);

alter table emails drop constraint emails_kind_check, drop constraint emails_check;
alter table emails
  add column signup_id uuid references signups on delete cascade,
  add constraint emails_kind_check check (kind in ('invite', 'before', 'due', 'late2', 'late7', 'rejected', 'login', 'team', 'signup')),
  add constraint emails_check check (num_nonnulls(request_id, login_id, invite_id, signup_id) = 1);
create index emails_org on emails (org_id, created_at);

alter table signups enable row level security;
create policy worker on signups to acervo_worker using (true);
grant select, delete on signups to acervo_worker;

-- Quem já tem conta recebe um link de entrada. A resposta é a mesma nos dois casos.
create function signup_request(p_email text, p_name text, p_org text, p_source text) returns void language plpgsql security definer
set search_path = pg_catalog, public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('signup:' || lower(p_email), 0));
  if exists (select from public.users u join public.memberships m on m.user_id = u.id where lower(u.email) = lower(p_email)) then
    perform public.login_request(p_email);
    return;
  end if;
  if (select count(*) from public.signups s where s.email = lower(p_email) and s.created_at > now() - interval '1 hour') >= 5 then return; end if;
  insert into public.signups (email, name, org_name, source) values (lower(p_email), p_name, p_org, p_source) returning id into v_id;
  insert into public.emails (signup_id, kind) values (v_id, 'signup');
end $$;

create function signup_consume(p_signup uuid, p_session text) returns boolean language plpgsql security definer
set search_path = pg_catalog, public as $$
declare v public.signups; v_user uuid; v_org uuid;
begin
  update public.signups set used_at = now() where id = p_signup and used_at is null and expires_at > now() returning * into v;
  if v.id is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('signup:' || v.email, 0));
  insert into public.users (email, name) values (v.email, v.name) on conflict (lower(email)) do nothing;
  select id into v_user from public.users where lower(email) = v.email;
  -- Outro pedido ou um convite já criou o acesso: só entra, sem abrir uma segunda organização.
  select m.org_id into v_org from public.memberships m where m.user_id = v_user order by m.org_id limit 1;
  if v_org is null then
    insert into public.organizations (name, plan) values (v.org_name, 'free') returning id into v_org;
    insert into public.memberships (org_id, user_id, role) values (v_org, v_user, 'owner');
    insert into public.events (org_id, actor_id, type, data) values (v_org, v_user, 'org.created', jsonb_build_object('source', v.source));
  end if;
  insert into public.sessions (token_hash, user_id, org_id) values (p_session, v_user, v_org);
  return true;
end $$;

-- Tudo que ocupa o storage: todas as versões, a lixeira e o que está sendo enviado.
create function org_used() returns bigint language sql stable security definer
set search_path = pg_catalog, public as $$
  select (coalesce((select sum(size) from public.versions where org_id = public.current_org()), 0)
    + coalesce((select sum(size) from public.uploads where org_id = public.current_org() and status = 'open' and expires_at > now()), 0))::bigint
$$;

revoke execute on function signup_request(text, text, text, text), signup_consume(uuid, text), org_used() from public;
grant execute on function signup_request(text, text, text, text), signup_consume(uuid, text) to acervo_app;
grant execute on function org_used() to acervo_app, acervo_portal;
