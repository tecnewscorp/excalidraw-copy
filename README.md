# Acervo (nome provisório)

SaaS B2B de gestão documental: pastas, permissões, versões, integridade e histórico.

## Rodar localmente

Requer Node 22.18 ou mais novo e Docker.

```bash
cp .env.example .env   # troque SESSION_SECRET
docker compose up -d
npm install
npm run dev:setup      # banco, bucket e dados de exemplo
npm run dev            # http://localhost:3000
npm run worker         # em outro terminal
npm test
```

Entre com `ana@exemplo.com` (dona) ou `bruno@exemplo.com` (membro).

## Decisões

1. **Isolamento no banco.** Todo acesso passa por `withTenant` (`lib/db.ts`), que define a organização da transação. A RLS filtra mesmo consultas sem `where`, e chaves estrangeiras compostas impedem referências entre organizações.
2. **Arquivo não passa pela API.** O navegador envia partes de 8 MB direto ao storage. Reenviar o mesmo arquivo retoma as partes que faltam.
3. **Versões e eventos só crescem.** O papel da aplicação não tem permissão de alterar nem apagar.
4. **SHA 256 calculado no servidor**, pelo worker, e imutável depois de gravado. Prova integridade do arquivo recebido; não substitui assinatura digital nem carimbo do tempo.
5. **Permissão por herança.** Vale a maior concessão entre o item e seus ancestrais. Não há negação explícita.
6. **Mover exige gestor**, porque muda quem herda acesso.

## Antes de produção

1. Trocar o login de desenvolvimento por um provedor de identidade (`app/api/session`). Em produção ele fica desligado.
2. Antivírus antes de liberar downloads.
3. Backup com teste de restauração e retenção da lixeira.
4. Limites de uso por organização.
