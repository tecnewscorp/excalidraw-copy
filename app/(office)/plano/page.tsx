'use client';
import { useState } from 'react';
import { monthly, PACK, partial, PLANS, type PlanId } from '../../../lib/plan.ts';
import { api, formatDate, formatSize } from '../../client.ts';
import type { Ai } from '../../Ask.tsx';
import { useLoad } from '../../useLoad.ts';

type Billing = {
  plan: PlanId; packs: number; space: { used: number; limit: number } | null; open: boolean; canChange: boolean;
  subscription: { periodEnd: string; nextPacks: number; canceling: boolean; daysLeft: number; days: number } | null;
  charges: { id: string; reason: 'start' | 'space' | 'renewal'; amount: number; packs: number; createdAt: string }[];
};
const REASON = { start: 'Assinatura', space: 'Aumento de espaço pelos dias restantes', renewal: 'Renovação' };
const money = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const day = (d: string) => new Date(d).toLocaleDateString('pt-BR');
const extra = (packs: number) => (packs ? `com ${formatSize(packs * PACK.space)} extras` : 'sem espaço extra');

function Packs({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return <label className="packs">Espaço extra<select value={value} onChange={(e) => onChange(Number(e.target.value))}>
    {Array.from({ length: PACK.max + 1 }, (_, i) => <option key={i} value={i}>{i ? `${formatSize(i * PACK.space)}, ${money(i * PACK.price)} por mês` : 'Nenhum'}</option>)}
  </select></label>;
}

function AiSettings() {
  const { data: ai, error, act } = useLoad<Ai & { canChange: boolean }>('/api/ai');
  if (!ai || ai.mode === 'off') return null;
  return <>
    <h2>Perguntas à IA</h2>
    {error && <p role="alert" className="error">{error}</p>}
    <p className="lead">{ai.used.toLocaleString('pt-BR')} de {ai.limit.toLocaleString('pt-BR')} perguntas usadas neste mês. {ai.enabled
      ? 'Um arquivo só é enviado à IA quando alguém pergunta sobre ele. O texto das perguntas e das respostas não fica guardado aqui.'
      : 'A IA está desligada para toda a equipe.'}</p>
    <div className="order"><button onClick={() => act(() => api('/api/ai', 'PATCH', { enabled: !ai.enabled }))}>{ai.enabled ? 'Desligar a IA' : 'Ligar a IA'}</button></div>
  </>;
}

export default function Page() {
  const { data: d, error, act } = useLoad<Billing>('/api/billing');
  const [choice, setChoice] = useState<number | null>(null);
  if (!d) return <main className="page"><h1>Plano</h1>{error && <p role="alert" className="error">{error}</p>}</main>;

  const { subscription: s, space } = d;
  const packs = choice ?? s?.nextPacks ?? 0;
  const change = async (method: string, body: object, question: string) => {
    if (confirm(question) && await act(() => api('/api/billing', method, body))) setChoice(null);
  };
  const simulated = d.open ? '\n\nPagamento simulado: nada será cobrado.' : '';
  const added = Math.max(packs - d.packs, 0);
  const now = s ? partial(added, s.daysLeft, s.days) : 0;
  const after = s && space && space.used > PLANS.free.space;

  return (
    <main className="page">
      <h1>Plano</h1>
      {error && <p role="alert" className="error">{error}</p>}
      {d.open && d.plan !== 'pilot' && <p className="note">Pagamento simulado nesta versão: dá para testar tudo, e nada é cobrado.</p>}
      {d.plan === 'pilot' ? <p className="lead">Esta conta usa tudo sem cobrança, e só as perguntas à IA têm limite.</p> : <>
        <p className="lead">{s
          ? s.canceling
            ? `Assinatura cancelada. O plano ${PLANS.pro.name} continua até ${day(s.periodEnd)}.`
            : `Plano ${PLANS.pro.name}, ${extra(d.packs)}. Renova em ${day(s.periodEnd)} por ${money(monthly(s.nextPacks))}.`
          : `Você está no plano ${PLANS.free.name}.`}</p>
        {space && <p className="space usage"><progress value={space.used} max={space.limit} aria-label="Espaço usado" /> {formatSize(space.used)} de {formatSize(space.limit)} usados</p>}
        {space && space.used > space.limit && <p className="warn">A conta passou do limite. Nada foi apagado e tudo continua disponível para baixar, mas não dá para enviar arquivos novos até liberar ou contratar espaço.</p>}

        {!s && <table className="compare">
          <thead><tr><th><span className="sr">Recurso</span></th><th scope="col">{PLANS.free.name}</th><th scope="col">{PLANS.pro.name}</th></tr></thead>
          <tbody>
            {([
              ['Preço por mês', money(0), money(PLANS.pro.price)],
              ['Espaço', formatSize(PLANS.free.space), `${formatSize(PLANS.pro.space)}, com opção de mais`],
              ['Pessoas na equipe', 'Sem limite', 'Sem limite'],
              ['Senha nos links', 'Não', 'Sim'],
              ['Pedidos automáticos todo mês', 'Não', 'Sim'],
              ['Perguntas à IA por mês', String(PLANS.free.questions), String(PLANS.pro.questions)],
              ['Emails por dia', String(PLANS.free.emailsPerDay), String(PLANS.pro.emailsPerDay)],
            ] as const).map(([label, free, pro]) => <tr key={label}><th scope="row">{label}</th><td>{free}</td><td><b>{pro}</b></td></tr>)}
          </tbody>
        </table>}

        {!d.open ? !s && <p className="lead">A assinatura ainda não está disponível.</p>
          : !d.canChange ? <p className="lead">Só a pessoa titular da conta muda o plano.</p>
          : !s ? <div className="order">
              <Packs value={packs} onChange={setChoice} />
              <button className="primary" onClick={() => change('POST', { packs, amount: monthly(packs) },
                `Assinar o plano ${PLANS.pro.name}, ${extra(packs)}, por ${money(monthly(packs))} por mês?${simulated}`)}>Assinar por {money(monthly(packs))} por mês</button>
            </div>
          : s.canceling ? <div className="order"><button className="primary" onClick={() => act(() => api('/api/billing', 'PATCH', { canceling: false }))}>Retomar assinatura</button></div>
          : <>
              <h2>Mudar o espaço</h2>
              {s.nextPacks !== d.packs && <p className="lead">Hoje: {extra(d.packs)}. A partir de {day(s.periodEnd)}: {extra(s.nextPacks)}.</p>}
              <div className="order">
                <Packs value={packs} onChange={setChoice} />
                {packs !== s.nextPacks && <button className="primary" onClick={() => change('PATCH', { packs, amount: now }, added
                  ? `Aumentar o espaço agora por ${money(now)}, pelos dias que faltam até ${day(s.periodEnd)}? Depois disso, a mensalidade passa a ${money(monthly(packs))}.${simulated}`
                  : `A partir de ${day(s.periodEnd)}, a mensalidade passa a ${money(monthly(packs))}. Até lá, nada muda. Confirmar?`)}>
                  {added ? `Aumentar por ${money(now)} agora` : `Mudar em ${day(s.periodEnd)}`}</button>}
              </div>
              <h2>Cancelar</h2>
              <p className="lead">O plano continua até o fim do período pago. Nenhum arquivo é apagado.</p>
              <div className="order"><button onClick={() => change('PATCH', { canceling: true },
                `Cancelar a assinatura? Tudo continua até ${day(s.periodEnd)}. Depois, os pedidos automáticos param${after ? ' e não será possível enviar arquivos novos, porque a conta usa mais que o plano grátis permite' : ''}. Nenhum arquivo é apagado, e links com senha continuam protegidos.`)}>Cancelar assinatura</button></div>
            </>}
      </>}
      <AiSettings />
      {d.charges.length > 0 && <><h2>Cobranças</h2><table className="charges">
        <thead><tr><th>Data</th><th>Descrição</th><th className="num">Valor</th></tr></thead>
        <tbody>{d.charges.map((c) => <tr key={c.id}><td>{formatDate(c.createdAt)}</td><td>{REASON[c.reason]}{c.packs > 0 && `, ${c.reason === 'space' ? 'total de' : 'com'} ${formatSize(c.packs * PACK.space)} extras`}</td><td className="num">{money(c.amount)}</td></tr>)}</tbody>
      </table></>}
    </main>
  );
}
