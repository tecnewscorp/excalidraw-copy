# Publicar o Acervo

Um servidor com Docker roda tudo: aplicação, tarefas, banco, antivírus, HTTPS e backup. Os arquivos ficam em um storage S3, fora do servidor.

## 1. Antes, nas suas contas

1. **Servidor:** Ubuntu 24.04, processador x86 (o antivírus não roda em ARM), 8 GB de memória, 50 GB ou mais de disco. Entre por chave SSH e desative a senha.
2. **DNS:** registro A do endereço escolhido apontando para o IP do servidor. Na Cloudflare, use "somente DNS".
3. **Storage (R2):** dois buckets privados, um para arquivos e outro para backup, e uma chave com leitura e escrita de objetos só nesses dois.
4. **CORS do bucket de arquivos**, com o seu endereço:
   ```json
   [{"AllowedOrigins":["https://SEU_ENDERECO"],"AllowedMethods":["GET","PUT"],"AllowedHeaders":["*"]}]
   ```
5. **Email:** domínio verificado na Resend e uma chave só de envio.

## 2. No servidor

```bash
curl -fsSL https://get.docker.com | sh
```

```bash
git clone -b claude/admiring-bohr-7pi5ol https://github.com/tecnewscorp/excalidraw-copy.git /opt/acervo
```

Com o repositório privado, crie antes uma chave de deploy somente leitura no GitHub e clone por SSH.

```bash
cd /opt/acervo/deploy
```

```bash
./acervo configurar
```

Guarde uma cópia de `deploy/.env.production` no seu gerenciador de senhas. Sem ela, os backups não abrem.

```bash
./acervo publicar
```

```bash
./acervo escritorio "Empresa Modelo" pessoa@email.com "Nome da pessoa"
```

O cadastro pela tela nasce fechado. Para abrir, publique antes os termos de uso e a política de privacidade, acrescente `SIGNUP=open` ao `.env.production` e rode `./acervo publicar`.

As perguntas à IA nascem desligadas. Para ligar, inclua a Anthropic na política de privacidade, defina um limite de gasto mensal no Console dela, acrescente `AI=on`, `AI_MODEL` e `ANTHROPIC_API_KEY` ao `.env.production` e rode `./acervo publicar`.

## 3. Conferir antes de convidar clientes

1. O endereço abre com cadeado.
2. O convite chega por email, fora do spam, e o acesso funciona.
3. Um arquivo enviado pelo portal aparece no escritório como verificado.
4. `./acervo status` mostra um backup de hoje e nenhum email com falha.
5. Uma restauração de teste funciona, antes de existir dado real.
6. Um monitor externo consulta `https://SEU_ENDERECO/api/health` e avisa você.

## Atualizar e voltar atrás

Atualizar: `git pull` e `./acervo publicar`. Fica alguns segundos fora do ar.

Voltar atrás: `git checkout COMMIT_ANTERIOR` e `./acervo publicar`. Migrações não são desfeitas; se a versão nova mudou o banco, use também `./acervo restaurar NOME`.

Volte atrás se o acesso, o envio de arquivos ou a emissão de emails parar e a causa não estiver clara em 15 minutos.

## Backup

1. O banco é copiado ao iniciar e a cada 24 horas, cifrado antes de sair do servidor, e guardado por 30 dias. No pior caso perde-se um dia de registros.
2. Os arquivos são copiados para o outro bucket a cada hora. O que for apagado do Acervo ainda fica 30 dias na cópia.
3. As duas cópias usam a mesma conta e a mesma chave. Protegem contra erro e perda do servidor, não contra invasão da conta do storage.
4. Para recuperar arquivos perdidos, copie do prefixo `files/` do bucket de backup de volta ao bucket principal, com o mesmo nome sem o prefixo.
5. `./acervo restaurar NOME` guarda o banco anterior com o nome `acervo_antes_DATA`. Apague depois de conferir.
6. Servidor perdido: refaça o passo 2 com o `.env.production` guardado, no lugar de `configurar`, e restaure o último backup.
