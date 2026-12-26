# Acervo (nome provisório)

Arquivos na nuvem para equipes: pastas, permissões, versões, lixeira, histórico e pedidos de arquivos. O nome fica em `lib/brand.ts`.

## Ver funcionando

**No navegador, sem instalar nada:** [abrir no GitHub Codespaces](https://codespaces.new/tecnewscorp/excalidraw-copy/tree/claude/admiring-bohr-7pi5ol). Quando o terminal mostrar "ABRA ESTE LINK PARA ENTRAR", clique no link.

**No seu computador**, com Node 22.18 ou mais novo e Docker aberto:

```bash
npm install
npm run demo
```

A demonstração usa dados de exemplo, não envia emails e deixa o antivírus desligado. Não coloque arquivos reais nela.

## Buscar

O campo no alto dos arquivos procura pelo nome em todas as pastas que a pessoa acessa, sem diferenciar acento nem maiúscula e com as palavras em qualquer ordem. Não olha o conteúdo dos arquivos nem a lixeira.

## Mover

Arraste itens para uma pasta ou para o caminho no alto, marque vários e use "Mover", ou abra a ficha. Exige gerenciar o item e poder editar o destino. Vários itens vão todos juntos ou nenhum vai. O item passa a seguir os acessos da pasta de destino, e a tela avisa quando ela tem link público. Dá para desfazer logo depois.

## Visualizar

Clique no nome de um PDF (até 50 MB), imagem (até 30 MB) ou texto (até 1 MB) para abrir sem baixar. Vale na lista, na ficha com versões antigas, nos pedidos e na página do link. Os demais formatos só baixam.

## Compartilhar por link

Na ficha de um arquivo ou pasta, quem gerencia o item cria um link com validade e senha opcionais. Quem recebe vê e baixa, sem conta e sem poder alterar. Desativar, vencer ou mover o item para a lixeira corta o acesso na hora. Os downloads aparecem no histórico do arquivo.

## Perguntar ao documento

Ao visualizar um PDF ou arquivo de texto, a equipe clica em **Perguntar** e recebe a resposta com os trechos de origem. No PDF, a página citada é clicável. Resposta sem trecho aparece com aviso, o que é esperado em PDF escaneado, porque a IA não consegue citar imagem.

1. **Quem pode:** quem já pode ver o arquivo. Links compartilhados e portal não têm perguntas.
2. **Limite mensal por conta** em `lib/plan.ts`, no horário de Brasília. Falha da IA não conta.
3. **Tamanho:** PDF de até 20 MB ou texto de até 1 MB, com teto de 100 mil tokens (`MAX_TOKENS` em `lib/ai.ts`), perto de 20 a 30 páginas de PDF. Acima disso a pergunta é recusada antes de gerar custo.
4. **Privacidade:** o arquivo sai para a Anthropic só quando alguém pergunta. Quem administra desliga em Plano. O sistema não guarda perguntas nem respostas, só data, pessoa, arquivo e consumo, na tabela `questions`.

`AI=simulated` mostra a tela com respostas de mentira, sem rede. Para respostas reais: `AI=on`, `AI_MODEL` com o identificador do modelo e `ANTHROPIC_API_KEY`. Sem os três, o botão não aparece.

Para comparar modelos antes de escolher, `npm run ai:check -- MODELO:ENTRADA:SAIDA:CACHE` faz 20 perguntas com gabarito sobre documentos fictícios (`scripts/ai-check`). Os preços são em dólares por milhão de tokens. Usa a API de verdade e gasta créditos. A chave é pedida na hora e não fica gravada; as respostas saem em `comparacao-ia.md`.

Custo por conta: some os quatro campos de tokens de `questions`, cada um com o preço do modelo usado.

## Pedidos de arquivos

1. Você adiciona um contato e pede arquivos uma vez ou todo mês, a partir de uma lista editável.
2. O contato recebe um link por email, sem senha. Envia os arquivos ou informa que não tem o item.
3. Você aceita ou devolve com o motivo. Com tudo aceito, o pedido se conclui.
4. O worker abre os pedidos mensais no dia 1, lembra em dias úteis das 8h às 18h (3 dias antes, no dia, 2 e 7 dias depois) e envia os emails.

Em desenvolvimento os emails ficam em `.dev/emails.log`. Para enviar de verdade: `MAIL_MODE=resend`, `RESEND_API_KEY` e `MAIL_FROM` em domínio verificado no Resend.

## Desenvolver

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

## Abrir uma organização

**Pela tela.** Em `/criar-conta`, a pessoa informa nome, empresa e email, e a conta nasce quando ela confirma o email. Entra no plano grátis. A página dos links compartilhados convida quem recebe a criar conta, e o evento `org.created` guarda a origem.

`SIGNUP=closed` fecha o cadastro. No servidor ele nasce fechado; abra com `SIGNUP=open` em `deploy/.env.production`, depois de publicar termos de uso e política de privacidade.

**Pelo terminal, sem limites.** O comando cria a organização e convida a pessoa dona:

```bash
npm run org:create -- "Empresa Modelo" pessoa@email.com "Nome da pessoa"
```

## Planos e cobrança

Preços, limites e o que cada plano libera ficam em `lib/plan.ts`. O espaço conta versões e lixeira.

| | Grátis | Completo |
|---|---|---|
| Preço por mês | R$ 0 | R$ 59 |
| Espaço | 2 GB | 100 GB, mais pacotes de 100 GB por R$ 29 |
| Pessoas na equipe | Sem limite | Sem limite |
| Senha nos links | Não | Sim |
| Pedidos automáticos todo mês | Não | Sim |
| Perguntas à IA por mês | 5 | 200 |
| Emails por dia | 50 | 500 |

1. Só a pessoa titular assina, muda o espaço ou cancela, em Plano. Quem administra vê.
2. Aumentar o espaço vale na hora e cobra os dias que faltam. Diminuir vale na renovação.
3. Cancelar mantém tudo até o fim do período pago. Depois a conta volta ao grátis: nenhum arquivo é apagado, links com senha continuam protegidos, os pedidos automáticos param e, acima do limite, só não entram arquivos novos.
4. Contas criadas pelo terminal usam o plano `pilot`, sem cobrança. O único limite é o de perguntas à IA, igual ao do Completo.

**Ainda não há provedor de pagamento.** `BILLING=simulated` permite assinar sem cobrar e só serve para uso local. `deploy/compose.yml` não repassa essa variável, então no servidor ninguém consegue assinar. Ligar um provedor exige cobrar em `subscribe` e `setPacks`, trocar `renewNext` pelos avisos de pagamento dele e tratar pagamento recusado (`lib/billing.ts`).

## Excluir de vez

Mover para a lixeira não libera espaço. Quem gerencia o item pode excluí-lo de vez na lixeira; esvaziar tudo é só para quem administra. A ficha do arquivo também permite excluir versões antigas, menos a atual. Excluir a pasta de um contato apaga o contato e os pedidos dele, e a confirmação avisa. Nada é apagado sozinho por prazo.

As cópias de segurança guardam o conteúdo por mais 30 dias (`deploy/README.md`).

## Decisões

1. **Isolamento no banco.** Todo acesso passa por `withTenant` (`lib/db.ts`), que define a organização da transação. A RLS filtra mesmo consultas sem `where`, e chaves estrangeiras compostas impedem referências entre organizações.
2. **Arquivo não passa pela API.** O navegador envia partes de 8 MB direto ao storage. Reenviar o mesmo arquivo retoma as partes que faltam.
3. **A aplicação não apaga direto.** O papel dela não tem permissão de alterar nem apagar versões e eventos. A exclusão definitiva passa por `purge_nodes` e `purge_versions`, que conferem o acesso de novo no banco. O histórico nunca é apagado e guarda o nome do que saiu.
   O storage é limpo depois pela fila `deletions`, então uma falha nele não deixa registro apontando para arquivo inexistente.
4. **SHA 256 calculado no servidor**, pelo worker, e imutável depois de gravado. Prova integridade do arquivo recebido; não substitui assinatura digital nem carimbo do tempo.
5. **Permissão por herança.** Vale a maior concessão entre o item e seus ancestrais. Não há negação explícita.
6. **Mover exige gestor**, porque muda quem herda acesso.

7. **Portal com papel próprio.** O link público usa `acervo_portal`, que pela RLS só enxerga uma solicitação. Não permite baixar nem sobrescrever arquivos.
8. **Link derivado, não guardado.** É assinado com `SESSION_SECRET`; trocar esse segredo invalida todos os links e sessões. "Trocar link" invalida um só.
9. **Emails em fila transacional**, com chave de idempotência e novas tentativas. O conteúdo é montado no envio, então só cita o que ainda falta.

10. **Acesso por link de email, sem senha.** Vale 15 minutos, funciona uma vez e só é gasto no clique de confirmação. Sessões ficam no banco como hash e caem quando a pessoa sai da equipe.
11. **Antivírus fecha por padrão.** Nenhum arquivo é baixado antes da verificação; se o ClamAV cair, os downloads esperam. Acima de 500 MB, ou compactado demais, exige confirmação de quem baixa.
12. **Compartilhamento com papel próprio.** O link público usa `acervo_share`, que pela RLS só lê o item compartilhado, o que está dentro dele e a versão atual de cada arquivo. O link vale até ser desativado, mesmo que quem o criou perca o acesso.
13. **Senha do link** guardada com scrypt. Vinte erros seguidos travam o link por 15 minutos, além do limite por IP.
14. **Visualizar sem executar.** O storage entrega tudo como anexo. A página desenha o PDF em canvas (pdf.js), a imagem em `<img>` e o texto como texto puro. O tipo sai da lista em `lib/preview.ts`, nunca do que o remetente declarou. HTML e SVG só baixam.

## Publicar

O passo a passo está em [`deploy/README.md`](deploy/README.md).

O limite de pedidos por IP (`lib/rate-limit.ts`) fica na memória da aplicação. Vale para uma instância só; com mais de uma, leve o contador para um lugar comum.
