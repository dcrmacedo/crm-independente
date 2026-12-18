# Implantação do CRM Independente (roteiro reproduzível)

Este roteiro parte do zero: um projeto Supabase vazio e um repositório com GitHub Pages. Não contém
nenhum valor secreto. Onde aparecer um valor, ele é um **nome** de variável ou um marcador como
`<VALOR-DIGITADO-POR-VOCE>`. Valores reais ficam só no painel do Supabase e nos segredos do GitHub.

Estado de referência: frontend publicado em https://dcrmacedo.github.io/crm-independente/ e backend no
projeto Supabase `crm-independente` (região sa-east-1).

---

## 0. Regras antes de começar

- **Nunca** use a chave `service_role` no frontend, no repositório, no workflow ou em documentos.
- **Nunca** crie usuários em `auth.users` manualmente ou por código do frontend.
- Antes de qualquer migration em projeto com dados, faça uma exportação (passo 9).
- Migrations são aplicadas uma única vez, na ordem do nome. Não altere migrations já aplicadas.

---

## 1. Banco de dados (projeto Supabase)

1. Crie o projeto no painel do Supabase (região sa-east-1). Guarde a senha do banco no seu gerenciador.
2. Vincule o CLI ao projeto, a partir da raiz do repositório:

   ```bash
   npx supabase@<VERSAO-DO-CLI> login
   npx supabase@<VERSAO-DO-CLI> link --project-ref <REF-DO-PROJETO>
   ```

3. Aplique as migrations **da pasta `supabase/migrations`**, em ordem. São 23 arquivos, de
   `20261212000100_foundation_schema.sql` até `20261212001100_retencao_expurgo.sql`:

   ```bash
   npx supabase@<VERSAO-DO-CLI> db push
   ```

   Alternativa sem CLI: abra o SQL Editor e cole os arquivos **um por um**, na ordem do nome.
   Não use `supabase/local/` (shim e seeds de teste), que é só para testes locais.

4. Confirme o estado esperado (valores da última etapa aprovada: 38 tabelas, RLS em todas, 75 políticas):

   ```sql
   select count(*) from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE';
   select count(*) from pg_tables where schemaname = 'public' and rowsecurity;
   select count(*) from pg_policies where schemaname = 'public';
   ```

   A primeira contagem deve dar 38, e a segunda, 38 (todas as tabelas). A terceira deve dar 75.

5. Não há seeds em produção. O primeiro usuário cria a própria conta pelo aplicativo e cria a empresa
   pela tela de "Criar empresa", que chama a RPC própria. Não insira dados de demonstração.

---

## 2. Autenticação (Supabase Auth)

No painel: **Authentication → URL Configuration**

- **Site URL:** `https://dcrmacedo.github.io/crm-independente/`
- **Redirect URLs** (adicione uma por linha, exatas):
  - `https://dcrmacedo.github.io/crm-independente/`
  - `https://dcrmacedo.github.io/crm-independente/redefinir-senha`

Para testes locais de homologação, adicione também `http://127.0.0.1:5173/` e
`http://127.0.0.1:5173/redefinir-senha`. Não deixe `localhost` na lista de produção.

No painel: **Authentication → Providers → Email**

- E-mail habilitado.
- **Confirm email: ligado.** O aceite de convite exige e-mail confirmado.
- Tamanho mínimo de senha: 8 (o frontend valida letras, números e no máximo 72 caracteres).

No painel: **Authentication → Email templates**: mantenha o link padrão `{{ .ConfirmationURL }}`.

**SMTP próprio:** o e-mail embutido do Supabase tem limite baixo de envio. Para uso real, configure um
SMTP em **Project Settings → Auth → SMTP settings**.

---

## 3. Variáveis de ambiente do frontend (somente nomes)

| Nome | Onde fica | Conteúdo |
|---|---|---|
| `VITE_SUPABASE_URL` | Variável do repositório no GitHub (Settings → Secrets and variables → Actions → Variables) | URL do projeto Supabase |
| `VITE_SUPABASE_ANON_KEY` | Segredo do repositório no GitHub (Actions → Secrets) | Chave pública `anon` do projeto |

A chave `anon` é pública por desenho, mas mesmo assim fica como segredo do repositório. Nunca grave
esses valores em arquivos versionados. Para o desenvolvimento local, use `web/.env.local` (já está no
`.gitignore`), com base em `web/.env.example`.

---

## 4. Build e publicação do frontend (GitHub Pages)

Configuração do repositório: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

O caminho público é fixo em `vite.config.ts` (`PRODUCTION_BASE_PATH = '/crm-independente/'`) e vale
para o build de produção e para o preview. Não há passo extra para ajustar o caminho.

Workflow de referência (`.github/workflows/pages.yml`). Se o repositório já tiver um workflow de
publicação, ajuste-o para este conteúdo, para não haver dois deploys:

```yaml
name: publicar-frontend
on:
  push:
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
  pages: write
  id-token: write
concurrency:
  group: pages
  cancel-in-progress: false
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
          cache-dependency-path: web/package-lock.json
      - run: npm ci
        working-directory: web
      - run: npm test
        working-directory: web
      - run: npm run build
        working-directory: web
        env:
          VITE_SUPABASE_URL: ${{ vars.VITE_SUPABASE_URL }}
          VITE_SUPABASE_ANON_KEY: ${{ secrets.VITE_SUPABASE_ANON_KEY }}
      - uses: actions/upload-pages-artifact@v3
        with:
          path: web/dist
  deploy:
    needs: build
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - id: deployment
        uses: actions/deploy-pages@v4
```

Regras do build que o workflow depende:

- `web/dist/404.html` é gerado no build. Ele é a casca do aplicativo e faz as rotas profundas
  (ex.: `/crm-independente/crm/painel`) carregarem ao recarregar a página.
- `web/public/.nojekyll` é copiado para `dist/` e impede o processamento Jekyll.
- `web/public/_headers` **não é aplicado pelo GitHub Pages** (a documentação consultada não descreve
  cabeçalhos personalizados). A proteção ativa no site é a CSP em `<meta>`, gerada no build. Veja o
  passo 10 para a verificação.

---

## 5. Edge Functions (webhooks)

Três funções existem em `supabase/functions/`. Só duas são implantadas agora:

| Função | Situação | Autenticação |
|---|---|---|
| `webhook-dispatcher` | Implantar. Entrega webhooks de saída, chamada pelo agendador (passo 6). | Desligar `verify_jwt`. Exige o cabeçalho `x-dispatch-token` com o segredo `DISPATCH_TOKEN`. |
| `inbound-webhook` | Implantar. Recebe webhooks genéricos de entrada. | Desligar `verify_jwt`. Exige assinatura HMAC por fonte (`X-CRM-Signature`). Fonte inexistente responde 404. |
| `whatsapp-webhook` | **Não implantar** até decidir o provedor do WhatsApp. | Responde 404 enquanto nenhum provedor estiver configurado. |

Gere o segredo do dispatcher **no seu computador**, sem gravá-lo em arquivo do projeto:

```bash
openssl rand -hex 32
```

Guarde o valor no gerenciador de senhas e configure-o como segredo da função:

```bash
npx supabase@<VERSAO-DO-CLI> secrets set DISPATCH_TOKEN=<VALOR-GERADO-ACIMA>
```

Implante, desligando a verificação de JWT do Supabase (os chamadores não enviam JWT de usuário):

```bash
npx supabase@<VERSAO-DO-CLI> functions deploy webhook-dispatcher --no-verify-jwt
npx supabase@<VERSAO-DO-CLI> functions deploy inbound-webhook --no-verify-jwt
```

As variáveis `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` são injetadas pela plataforma. **Não** as
configure como segredo nem as escreva no código.

Não configure `WHATSAPP_WEBHOOK_SECRET_<PROVEDOR>` até a decisão do provedor. Quando ela existir, o
segredo será configurado com `secrets set`, sem valor no repositório.

Verificação sem credenciais (não entrega nada, não altera dados):

```bash
curl -i -X POST https://<REF-DO-PROJETO>.supabase.co/functions/v1/webhook-dispatcher
# esperado: 401 "Não autorizado" (ou 500 "Configuração indisponível" se o segredo não foi configurado)
```

---

## 6. Agendamento do dispatcher

O dispatcher precisa rodar a cada minuto. Use pg_cron com pg_net, conforme a documentação do Supabase
("Scheduling Edge Functions"). Dois pontos de segurança:

- O agendador envia **o segredo dedicado `DISPATCH_TOKEN`**, nunca a `service_role`. A documentação
  alerta que o pg_net grava os cabeçalhos na fila, que pode ser lida por roles com login. Um segredo
  dedicado só permite disparar a entrega, sem acesso ao banco.
- O valor do segredo entra no **Vault** digitado por você no painel ou no SQL Editor. Nunca no
  repositório.

1. Ative as extensões `pg_cron` e `pg_net` (Database → Extensions).
2. No SQL Editor, guarde os valores no Vault (troque os marcadores; não cole isso em nenhum arquivo):

   ```sql
   select vault.create_secret('https://<REF-DO-PROJETO>.supabase.co', 'project_url');
   select vault.create_secret('<VALOR-DO-DISPATCH_TOKEN>', 'dispatch_token');
   ```

3. Agende:

   ```sql
   select cron.schedule(
     'webhook-dispatcher',
     '* * * * *',
     $$
     select net.http_post(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
              || '/functions/v1/webhook-dispatcher',
       headers := jsonb_build_object(
         'Content-Type', 'application/json',
         'x-dispatch-token', (select decrypted_secret from vault.decrypted_secrets where name = 'dispatch_token')
       ),
       body := '{}'::jsonb
     ) as request_id;
     $$
   );
   ```

4. Acompanhe: `select * from cron.job_run_details order by start_time desc limit 5;`. Respostas HTTP do
   pg_net ficam na tabela `net._http_response` (confirme o nome e as colunas no seu projeto).

Para parar o agendamento: `select cron.unschedule('webhook-dispatcher');`

---

## 7. Checklist de verificação pós-implantação

Marque cada item. Se algum falhar, siga o passo 8 antes de continuar.

**Publicação**
- [ ] `https://dcrmacedo.github.io/crm-independente/` abre a tela de entrada (não fica em branco).
- [ ] Recarregar `/crm-independente/entrar` e `/crm-independente/crm/painel` (sem sessão) redireciona para
      a tela de entrada, com o caminho de publicação preservado.
- [ ] O console do navegador não mostra erros de script nem 404 de assets.

**Autenticação**
- [ ] Criar conta com um e-mail real: o e-mail de confirmação chega.
- [ ] O link do e-mail de confirmação abre `https://dcrmacedo.github.io/crm-independente/` (não `localhost`).
- [ ] Login com a conta confirmada entra no painel.
- [ ] "Esqueci a senha": o link do e-mail abre `.../crm-independente/redefinir-senha` e troca a senha.
- [ ] Criar empresa: o criador aparece como administrador.
- [ ] Convite gerado pela tela de usuários tem o link `.../crm-independente/convite?token=...` e aceita com
      outro usuário, com o mesmo e-mail.

**Módulos (com usuários de papéis diferentes)**
- [ ] Empresas, contatos, funil, suporte, tarefas, automações, integrações, relatórios e auditoria abrem
      para o administrador.
- [ ] Vendedor não vê "Administração" nem "Privacidade (LGPD)" e vê "Sem permissão" ao digitar a rota.

**Banco e RLS**
- [ ] Com a chave `anon` e sem login, `GET /rest/v1/companies` não retorna dados de nenhuma empresa:
      `curl -s "https://<REF>.supabase.co/rest/v1/companies?select=id" -H "apikey: <ANON>"` retorna `[]`.
- [ ] Com um usuário de outra empresa, a empresa do primeiro tenant não aparece na lista nem por URL direta.
- [ ] Contagem de tabelas com RLS igual a 38 e de políticas igual a 75 (passo 1).

**Cabeçalhos e funções**
- [ ] `curl -s https://dcrmacedo.github.io/crm-independente/ | grep -c "Content-Security-Policy"` retorna `1`.
- [ ] `curl -sI https://dcrmacedo.github.io/crm-independente/` mostra os cabeçalhos realmente entregues
      (registre o resultado; `_headers` não é aplicado pelo GitHub Pages).
- [ ] O dispatcher sem `x-dispatch-token` responde 401 (passo 5).
- [ ] `inbound-webhook` com fonte inexistente responde 404 (sem revelar quais fontes existem).

---

## 8. Rollback (retorno a um estado anterior)

**Frontend (o caso mais comum).** Duas opções, em ordem de preferência:

1. Reverter o commit na `main` (`git revert <commit>` e `git push`). O workflow publica a versão anterior.
2. Repetir o último deploy bem-sucedido: em **Actions**, abra a execução anterior de `publicar-frontend`
   e use **Re-run all jobs**. Ele republica o artefato daquela época.

Em ambos os casos, confira o checklist de publicação (passo 7).

**Edge Functions.** Faça o checkout do commit anterior do `supabase/functions/` e rode `functions deploy`
de novo, com os mesmos flags. O dispatcher pode ser pausado com `select cron.unschedule('webhook-dispatcher');`.

**Banco de dados.** Migrations não têm "desfazer" automático. Cada arquivo roda em transação, então uma
migration que falha no meio não deixa estado parcial. Se uma migration já aplicada precisar ser revertida:

1. Restaure a exportação feita antes da aplicação (passo 9), num projeto novo, e aponte o frontend para ele;
   **ou**
2. Escreva uma **migration corretiva nova**, com o próximo número (nunca editando a antiga), que desfaz
   o efeito. Teste em um projeto de homologação antes.

**Segredos comprometidos.** Gere um novo `DISPATCH_TOKEN`, atualize o segredo da função
(`secrets set`) e o valor guardado no Vault (pelo painel do Supabase, na área Vault), e reimplante. Se a chave `anon` vazar, ela
pode ser regenerada no painel, mas isso quebra todos os clientes: avise antes.

**Autenticação.** Se um redirecionamento estiver errado, corrija a Site URL ou a lista de Redirect URLs.
Mudanças de URL valem na hora e não exigem novo deploy.

---

## 9. Exportação antes de cada mudança com dados

Antes de aplicar migrations ou reimplantar em um projeto com dados reais:

```bash
npx supabase@<VERSAO-DO-CLI> db dump --linked -f backup-<AAAA-MM-DD>.sql
```

Guarde o arquivo fora do repositório (ele contém dados pessoais). **Não há backup diário confirmado
no plano gratuito** (ver passo 11): trate esta exportação como obrigatória.

---

## 10. Monitoramento e registros mínimos

- **Frontend:** status da execução `publicar-frontend` no GitHub Actions; status do Pages em Settings → Pages.
- **Banco e funções:** Logs do Supabase (Logs → Postgres, Edge Functions). Verifique após cada deploy.
- **Entrega de webhooks:** tabela `webhook_deliveries` (status, tentativas, código HTTP) e
  `cron.job_run_details`. Entregas com falha repetida desativam o endpoint, pela regra da Etapa 7.
- **Auditoria do CRM:** tela de Auditoria (administrador), com filtros.
- **Uso de API:** tabela de uso da API, com limite de requisições por chave.
- **Uso do plano:** painel de uso do Supabase (egress, banco, MAU, invocações).

Não há alerta automático configurado. Alertas (e-mail ou canal externo) dependem de uma decisão de
provedor de notificação, que está pendente.

---

## 11. Limites do plano gratuito e o que muda ao escalar

Valores confirmados na documentação consultada em 2026-12-18:

| Recurso | Supabase (plano gratuito) | GitHub Pages |
|---|---|---|
| Banco de dados | 500 MB por projeto | — |
| Armazenamento de arquivos | 1 GB | — |
| Egress (transferência) | 5 GB | Soft limit de 100 GB por mês |
| Usuários ativos mensais | 50.000 | — |
| Invocações de Edge Functions | 500.000 | — |
| Tamanho do site publicado | — | 1 GB |
| Builds | — | Soft limit de 10 por hora (não se aplica a workflow personalizado) |
| Tempo de deploy | — | 10 minutos |

**Não confirmado na documentação consultada, verificar no painel antes de depender:**

- Backups diários no plano gratuito (por isso o passo 9 é obrigatório).
- A regra de pausa de projetos gratuitos por inatividade.

**Ao escalar:** o plano pago do Supabase remove esses limites e acrescenta backups, mas o custo deve ser
consultado na página de preços oficial no dia da decisão (não está registrado aqui). Sinais de que é hora
de escalar: banco perto de 500 MB, egress perto de 5 GB no mês, ou MAU perto de 50.000. Para o frontend,
o GitHub Pages só se torna limite se a banda passar de 100 GB por mês.

Hospedagem com cabeçalhos HTTP personalizados (para `frame-ancestors` e `X-Frame-Options`) exige outro
provedor de hospedagem estática. Essa decisão é separada e está pendente.

---

## 12. O que não foi feito nesta etapa

- Nenhum deploy real foi executado: nada foi aplicado no projeto hospedado, nenhuma função foi
  implantada e nenhum agendamento foi criado.
- Os valores de `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `DISPATCH_TOKEN` e `project_url` foram
  definidos apenas como nomes e marcadores.
- O provedor do WhatsApp continua sem decisão, e `whatsapp-webhook` não foi implantado.
