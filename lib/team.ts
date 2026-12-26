import { record, type Role, type Tx } from './db.ts';
import { requireEmails } from './plan.ts';
import { conflict, forbidden, notFound } from './errors.ts';

const requireAdmin = (tx: Tx) => { if (tx.role === 'member') throw forbidden(); };

export async function listTeam(tx: Tx) {
  requireAdmin(tx);
  const members = await tx.q('select u.id, u.name, u.email, m.role from memberships m join users u on u.id = m.user_id order by lower(u.name)');
  const invites = await tx.q('select id, name, email, role, expires_at as "expiresAt", expires_at < now() as expired from invites where accepted_at is null order by created_at desc');
  return { me: tx.session.userId, role: tx.role, members: members.rows, invites: invites.rows };
}

export async function invite(tx: Tx, i: { name: string; email: string; role: Role }) {
  requireAdmin(tx);
  if (i.role === 'owner' && tx.role !== 'owner') throw forbidden();
  const email = i.email.toLowerCase();
  const member = await tx.q('select 1 from memberships m join users u on u.id = m.user_id where lower(u.email) = $1', [email]);
  if (member.rowCount) throw conflict('Essa pessoa já faz parte da equipe.');
  await requireEmails(tx.q, tx.session.orgId);
  // Convidar de novo substitui o convite anterior.
  await tx.q('delete from invites where email = $1 and accepted_at is null', [email]);
  const { rows: [open] } = await tx.q('select count(*) as n from invites where accepted_at is null');
  if (open.n >= 50) throw conflict('Há convites demais em aberto. Cancele alguns antes de continuar.');
  const { rows } = await tx.q('insert into invites (org_id, email, name, role, created_by) values ($1, $2, $3, $4, $5) returning id',
    [tx.session.orgId, email, i.name, i.role, tx.session.userId]);
  await tx.q("insert into emails (org_id, invite_id, kind) values ($1, $2, 'team')", [tx.session.orgId, rows[0].id]);
  await record(tx, 'team.invited', null, { email, role: i.role });
}

export async function cancelInvite(tx: Tx, id: string) {
  requireAdmin(tx);
  const { rows } = await tx.q('delete from invites where id = $1 and accepted_at is null returning email', [id]);
  if (!rows[0]) throw notFound();
  await record(tx, 'team.invite_cancelled', null, { email: rows[0].email });
}

/** Trava os vínculos para que duas mudanças simultâneas não deixem a organização sem dono. */
async function requireTarget(tx: Tx, userId: string, losesOwner: boolean) {
  requireAdmin(tx);
  const { rows } = await tx.q('select user_id, role from memberships order by user_id for update');
  const target = rows.find((r) => r.user_id === userId);
  if (!target) throw notFound();
  if (target.role === 'owner') {
    if (tx.role !== 'owner') throw forbidden();
    if (losesOwner && rows.filter((r) => r.role === 'owner').length === 1) throw conflict('A organização precisa de ao menos uma pessoa titular.');
  }
}

export async function setRole(tx: Tx, userId: string, role: Role) {
  await requireTarget(tx, userId, role !== 'owner');
  if (role === 'owner' && tx.role !== 'owner') throw forbidden();
  await tx.q('update memberships set role = $2 where user_id = $1', [userId, role]);
  await record(tx, 'team.role_changed', null, { userId, role });
}

export async function removeMember(tx: Tx, userId: string) {
  if (userId === tx.session.userId) throw conflict('Você não pode remover o próprio acesso.');
  await requireTarget(tx, userId, true);
  await tx.q('delete from memberships where user_id = $1', [userId]);
  await record(tx, 'team.removed', null, { userId });
}
