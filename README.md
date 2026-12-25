# Acervo (nome provisório)

SaaS B2B de gestão documental: pastas, permissões, versões, integridade e histórico.

## Solicitações de documentos

1. O escritório cadastra o cliente e pede documentos uma vez ou todo mês, a partir de um checklist editável.
2. O cliente recebe um link por email, sem senha. Envia arquivos ou informa que não houve no mês.
3. O escritório aceita ou devolve com o motivo. Com tudo aceito, a solicitação se conclui.
4. O worker abre as rotinas no dia 1, cobra em dias úteis das 8h às 18h (3 dias antes, no dia, 2 e 7 dias depois) e envia os emails.

Em desenvolvimento os emails ficam em `.dev/emails.log`. Para enviar de verdade: `MAIL_MODE=resend`, `RESEND_API_KEY` e `MAIL_FROM` em domínio verificado no Resend.

## Rodar localmente

Requer Node 22.18 ou mais novo e Docker.

```bash
npm install
docker compose up -d db storage
npm run dev:setup      # .env, banco, bucket e dados de exemplo
npm run dev            # http://localhost:3000
npm run worker         # em outro terminal
npm test
```

Entre com `ana@exemplo.com` (dona) ou `bruno@exemplo.com` (membro). O link de acesso aparece no terminal do worker.

O antivírus começa desligado, e os downloads pedem confirmação. Para ligar, use `ANTIVIRUS=clamav` no `.env` e `docker compose up -d antivirus`: ele baixa a base de assinaturas na primeira execução e usa perto de 2 GB de memória.

## Abrir um escritório

O cadastro é fechado durante o piloto. O comando cria a organização e convida a pessoa dona:

```bash
npm run org:create -- "Contabilidade Modelo" pessoa@email.com "Nome da pessoa"
```

## Decisões

1. **Isolamento no banco.** Todo acesso passa por `withTenant` (`lib/db.ts`), que define a organização da transação. A RLS filtra mesmo consultas sem `where`, e chaves estrangeiras compostas impedem referências entre organizações.
2. **Arquivo não passa pela API.** O navegador envia partes de 8 MB direto ao storage. Reenviar o mesmo arquivo retoma as partes que faltam.
3. **Versões e eventos só crescem.** O papel da aplicação não tem permissão de alterar nem apagar.
4. **SHA 256 calculado no servidor**, pelo worker, e imutável depois de gravado. Prova integridade do arquivo recebido; não substitui assinatura digital nem carimbo do tempo.
5. **Permissão por herança.** Vale a maior concessão entre o item e seus ancestrais. Não há negação explícita.
6. **Mover exige gestor**, porque muda quem herda acesso.

7. **Portal com papel próprio.** O link público usa `acervo_portal`, que pela RLS só enxerga uma solicitação. Não permite baixar nem sobrescrever arquivos.
8. **Link derivado, não guardado.** É assinado com `SESSION_SECRET`; trocar esse segredo invalida todos os links e sessões. "Trocar link" invalida um só.
9. **Emails em fila transacional**, com chave de idempotência e novas tentativas. O conteúdo é montado no envio, então só cita o que ainda falta.

10. **Acesso por link de email, sem senha.** Vale 15 minutos, funciona uma vez e só é gasto no clique de confirmação. Sessões ficam no banco como hash e caem quando a pessoa sai da equipe.
11. **Antivírus fecha por padrão.** Nenhum arquivo é baixado antes da verificação; se o ClamAV cair, os downloads esperam. Acima de 500 MB, ou compactado demais, exige confirmação de quem baixa.

## Antes de produção

1. Hospedagem com HTTPS, `NODE_ENV=production` e segredos próprios.
2. Domínio de envio verificado no Resend. Sem email ninguém entra.
3. ClamAV com os limites do `docker-compose.yml`, acessível só pela rede interna.
4. Backup do banco e do storage, com teste de restauração.
5. Limite de pedidos por IP no proxy, principalmente em `/api/session` e `/api/portal`.
