// Datas AAAA-MM-DD tratadas em UTC para o dia nunca mudar.
const utc = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`);
export const formatDay = (d: string) => utc(d).toLocaleDateString('pt-BR', { timeZone: 'UTC' });
export const formatPeriod = (d: string) => utc(d).toLocaleDateString('pt-BR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
