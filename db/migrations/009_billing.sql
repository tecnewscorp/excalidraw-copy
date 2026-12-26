-- O que a conta pode usar fica em organizations; o calendário da cobrança, em subscriptions.
alter table organizations drop constraint organizations_plan_check;
alter table organizations
  add constraint organizations_plan_check check (plan in ('pilot', 'free', 'pro')),
  add column packs int not null default 0 check (packs between 0 and 50);

create table subscriptions (
  org_id uuid primary key references organizations on delete cascade,
  started_at timestamptz not null default now(),
  cycle int not null default 1 check (cycle > 0),
  period_start timestamptz not null default now(),
  -- Sempre contado do início: assinar no dia 31 não empurra a data para o dia 28 depois de fevereiro.
  period_end timestamptz not null default now() + interval '1 month',
  next_packs int not null default 0 check (next_packs between 0 and 50),
  cancel_at_end boolean not null default false
);
create index subscriptions_end on subscriptions (period_end);

-- Valores em centavos.
create table charges (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations on delete cascade,
  reason text not null check (reason in ('start', 'space', 'renewal')),
  amount int not null check (amount >= 0),
  packs int not null,
  period_end timestamptz not null,
  created_at timestamptz not null default now()
);
create index charges_org on charges (org_id, created_at);

alter table subscriptions enable row level security;
alter table charges enable row level security;
create policy tenant on subscriptions to acervo_app using (org_id = current_org());
create policy tenant on charges to acervo_app using (org_id = current_org());
create policy worker on subscriptions to acervo_worker using (true);
create policy worker on charges to acervo_worker using (true);

grant select, insert, update (next_packs, cancel_at_end) on subscriptions to acervo_app;
grant select, insert on charges to acervo_app;
grant update (plan, packs) on organizations to acervo_app;
grant select, delete, update (cycle, period_start, period_end) on subscriptions to acervo_worker;
grant insert on charges to acervo_worker;
grant update (plan, packs) on organizations to acervo_worker;
grant select (packs) on organizations to acervo_portal;
