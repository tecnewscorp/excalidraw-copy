-- Ver pelo link também revela o conteúdo, então também entra no histórico.
drop policy share on events;
create policy share on events for insert to acervo_share
  with check (org_id = current_org() and actor_id is null and client_id is null
    and type in ('share.downloaded', 'share.viewed') and in_share(node_id));
