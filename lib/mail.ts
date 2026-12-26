import { appendFile, mkdir } from 'node:fs/promises';
import { PRODUCT } from './brand.ts';
import { formatDay, formatPeriod } from './dates.ts';

export type MailKind = 'invite' | 'before' | 'due' | 'late2' | 'late7' | 'rejected';
export type MailData = {
  kind: MailKind; office: string; client: string; contactName: string; title: string; period: string; due: string;
  items: { label: string; note: string | null }[]; link: string;
};
export type Mail = { id: string; to: string; replyTo: string | null; fromName: string; subject: string; html: string; text: string };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (heading: string, body: string, action: string, link: string, footer: string) =>
  `<!doctype html><html lang="pt-BR"><body style="margin:0;padding:24px;background:#e9efee;color:#14262a;font:16px/1.5 Arial,sans-serif">
<div style="max-width:560px;margin:0 auto;padding:28px;background:#ffffff">
<p style="margin:0 0 20px;font-weight:bold;color:#17424a">${esc(heading)}</p>${body}
<p style="margin:24px 0"><a href="${esc(link)}" style="display:inline-block;padding:12px 20px;background:#17424a;color:#ffffff;text-decoration:none">${esc(action)}</a></p>
<p style="font-size:13px;color:#4d6367">${esc(footer)}</p>
</div></body></html>`;

export function renderLogin(name: string, link: string) {
  const lead = `Use o botão abaixo para entrar no ${PRODUCT}. Ele vale por 15 minutos e só funciona uma vez.`;
  const footer = 'Se você não pediu este acesso, ignore este email.';
  return {
    subject: `Seu acesso ao ${PRODUCT}`, text: [`Olá, ${name}.`, lead, link, footer].join('\n\n'),
    html: page(PRODUCT, `<p>Olá, ${esc(name)}.</p><p>${lead}</p>`, `Entrar no ${PRODUCT}`, link, footer),
  };
}

export function renderSignup(name: string, link: string) {
  const lead = `Falta um passo para criar sua conta no ${PRODUCT}. O botão abaixo vale por 1 hora.`;
  const footer = 'Se você não pediu esta conta, ignore este email e nada será criado.';
  return {
    subject: `Confirme sua conta no ${PRODUCT}`, text: [`Olá, ${name}.`, lead, link, footer].join('\n\n'),
    html: page(PRODUCT, `<p>Olá, ${esc(name)}.</p><p>${lead}</p>`, 'Confirmar minha conta', link, footer),
  };
}

export function renderInvite(i: { name: string; office: string; inviter: string | null }, link: string) {
  const lead = `${i.inviter ? `${i.inviter} convidou você` : 'Você foi convidado'} para trabalhar com os arquivos de ${i.office} no ${PRODUCT}.`;
  const footer = 'O convite vale por 7 dias. Se você não esperava por ele, ignore este email.';
  return {
    subject: `Convite para a equipe de ${i.office}`.replace(/[\r\n]+/g, ' '), text: [`Olá, ${i.name}.`, lead, link, footer].join('\n\n'),
    html: page(i.office, `<p>Olá, ${esc(i.name)}.</p><p>${esc(lead)}</p>`, 'Aceitar convite', link, footer),
  };
}

export function renderMail(d: MailData) {
  const what = `${d.title} de ${formatPeriod(d.period)}`;
  const due = formatDay(d.due);
  const [subject, lead] = {
    invite: [`Arquivos para ${what}`, `Precisamos dos itens abaixo até ${due}.`],
    before: [`Prazo em ${due}: ${what}`, `O prazo está chegando. Até ${due}, ainda precisamos de:`],
    due: [`O prazo é hoje: ${what}`, 'O prazo termina hoje. Ainda precisamos de:'],
    late2: [`Arquivos em atraso: ${what}`, `O prazo era ${due}. Ainda precisamos de:`],
    late7: [`Seguimos aguardando: ${what}`, `O prazo era ${due} e já passou uma semana. Ainda precisamos de:`],
    rejected: [`Arquivos para corrigir: ${what}`, 'Conferimos o que você enviou e precisamos de uma correção:'],
  }[d.kind] as [string, string];
  const how = 'Envie pelo link abaixo, sem senha. Se não tiver algum item, basta marcar.';
  const privacy = 'O link é pessoal. Quem tiver acesso a ele pode enviar arquivos em seu nome.';
  const text = [`Olá, ${d.contactName}.`, lead, d.items.map((i) => `* ${i.label}${i.note ? `: ${i.note}` : ''}`).join('\n'), how, d.link, d.office, privacy].join('\n\n');
  const list = `<ul style="padding-left:20px">${d.items.map((i) => `<li style="margin:6px 0">${esc(i.label)}${i.note ? `<br><span style="color:#a3221f">${esc(i.note)}</span>` : ''}</li>`).join('')}</ul>`;
  const html = page(d.office, `<p>Olá, ${esc(d.contactName)}.</p><p>${esc(lead)}</p>${list}<p>${esc(how)}</p>`, 'Enviar arquivos', d.link, `${d.client}. ${privacy}`);
  return { subject: `${subject} (${d.client})`.replace(/[\r\n]+/g, ' '), html, text };
}

export class PermanentMailError extends Error {}

/** MAIL_MODE=log grava em .dev/emails.log; MAIL_MODE=resend envia de verdade. Sem valor, falha. */
export async function deliver(m: Mail) {
  if (process.env.MAIL_MODE === 'log') {
    await mkdir('.dev', { recursive: true });
    await appendFile('.dev/emails.log', `Para: ${m.to}\nAssunto: ${m.subject}\n\n${m.text}\n\n==========\n`);
    console.log(`Email para ${m.to}: ${m.subject}\n${/https?:\S+/.exec(m.text)?.[0] ?? ''}`);
    return;
  }
  if (process.env.MAIL_MODE !== 'resend') throw new Error('Defina MAIL_MODE como log ou resend.');
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json', 'idempotency-key': `request-email/${m.id}` },
    body: JSON.stringify({
      from: `"${m.fromName.replace(/["\\\r\n<>]/g, '')}" <${process.env.MAIL_FROM}>`,
      to: [m.to], subject: m.subject, html: m.html, text: m.text, ...(m.replyTo && { reply_to: m.replyTo }),
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (r.ok) return;
  const detail = `Resend ${r.status}: ${(await r.text()).slice(0, 300)}`;
  // Mesma chave com conteúdo diferente: uma tentativa anterior já foi aceita.
  if (r.status === 409 && detail.includes('invalid_idempotent_request')) return;
  if (r.status === 400 || r.status === 422) throw new PermanentMailError(detail);
  throw new Error(detail);
}
