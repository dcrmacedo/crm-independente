# CRM independente — Fase 1 (Fundação) + Etapa 03 (Cadastros) + Etapa 04 (Funil) + Etapa 05 (Suporte e WhatsApp) + Etapa 06 (Tarefas e Automações) + Etapa 07 (Integrações e API pública) + Etapa 08 (Relatórios e dashboard) + Etapa 09 (Segurança, LGPD e auditoria) + Etapa 10 (Testes e qualidade) + Etapa 11 (Implantação) + Etapa 12 (Homologação e evolução)

Primeira fatia da Fase 1 da especificação "CRM Independente" (v1.0): base multiempresa segura,
autenticação, RBAC, auditoria, equipes, convites e layout base responsivo.

**Fora destas etapas (não implementado):** leads, comunicação de marketing, propostas,
relatórios, IA, base de conhecimento, anexos de chamados, lembretes enviados por canal, sincronização de
calendário e integração ativa com WhatsApp. Nenhuma integração
com GTM, cardápio ou qualquer plataforma proprietária foi criada. Sistemas externos entrarão somente
por adaptadores em fases futuras.

## Estrutura

```
supabase/
  migrations/              migrations versionadas (ordem por nome)
    20261212000100_foundation_schema.sql     tabelas base e auditoria
    20261212000200_rbac_and_rls.sql          funções de permissão, triggers e RLS
    20261212000300_seed_roles_permissions.sql papéis e matriz de permissões
    20261212000400_rpc_tenants_invitations.sql RPCs: criar empresa, convite, aceite
    20261212000500 / 600                     cadastros: empresas, contatos, duplicidade
    20261212000700 / 800                     funil: funis, etapas, oportunidades
    20261212000900 / 910                     suporte: chamados, comentários, histórico
    20261212000920 / 930                     WhatsApp: contas, conversas, mensagens, consentimento, webhook
    20261212001000 / 1010 / 1020             tarefas, automações (fluxos, execuções) e motor com RLS e auditoria
  tests/                   testes pgTAP (01 a 06, por módulo)
  functions/               Edge Function do webhook do WhatsApp (NÃO implantada) e núcleo compartilhado
  local/                   SOMENTE testes locais: shim do Supabase Auth e seeds e2e (04, 05, 06)
scripts/test-db.sh         aplica migrations e executa pgTAP
web/                       frontend React + Vite + TypeScript
```

## Modelo de segurança

- **Isolamento por empresa:** toda tabela de negócio tem `tenant_id`; RLS está habilitada em todas as
  tabelas de `public`. Um teste verifica isso.
- **Autorização no banco:** `has_permission`, `permission_scope` e `can_access_record` decidem o acesso.
  Ocultar botões na interface não é controle de segurança.
- **Escopos:** `own` (próprios), `team` (equipe) e `tenant` (empresa toda), conforme seção 14 da spec.
- **Colunas protegidas:** o cliente não altera `memberships.user_id`, `tenants.status` nem escreve em
  `memberships` diretamente (somente pelas RPCs).
- **Convites:** o token é gerado com 32 bytes aleatórios, entregue uma única vez e armazenado apenas
  como SHA-256. Expira em 7 dias, é de uso único e só é aceito pelo e-mail convidado já confirmado.
- **Auditoria:** `audit_logs` é somente de inserção (bloqueia `UPDATE`, `DELETE` e `TRUNCATE`, inclusive
  para superusuários). Convites não gravam e-mail nem token na auditoria. Leitura restrita ao administrador.
- **Último administrador:** a empresa não pode ficar sem administrador ativo.
- **Retenção:** empresa com histórico de auditoria não é apagada; use `status = 'closed'`.

## Papéis (resumo)

| Papel | Escopo principal |
|---|---|
| admin | tudo, na empresa inteira |
| gestor | equipe; marketing e configurações conforme matriz; sem auditoria |
| vendedor | registros próprios |
| marketing | leitura da empresa e gestão de marketing |
| suporte | carteira da equipe (suporte) |
| leitura | somente leitura na empresa inteira |

A matriz completa está em `supabase/migrations/20261212000300_seed_roles_permissions.sql`.

## Configuração do Supabase (passo a passo)

1. Crie um projeto no Supabase. Não coloque a chave `service_role` em nenhum arquivo do projeto.
2. Aplique as migrations **em ordem**, de uma das formas:
   - pelo Supabase CLI: `supabase link --project-ref <ref>` e depois `supabase db push`; ou
   - colando cada arquivo de `supabase/migrations/` no SQL Editor, na ordem do nome.
3. Em **Authentication → URL Configuration**, defina:
   - *Site URL*: a URL onde o frontend será publicado;
   - *Redirect URLs*: a mesma origem e `<origem>/redefinir-senha`.
4. Mantenha a confirmação de e-mail habilitada (o frontend trata os dois casos).
5. Crie `web/.env.local` a partir de `web/.env.example`, com a URL do projeto e a chave **anon**.
6. Execute `cd web && npm install && npm run dev`.
7. Crie a primeira conta pela tela "Criar conta" e depois a primeira empresa. Quem cria a empresa vira
   administrador.

### Variáveis de ambiente

| Nome | Onde | Descrição |
|---|---|---|
| `VITE_SUPABASE_URL` | `web/.env.local` | URL do projeto Supabase |
| `VITE_SUPABASE_ANON_KEY` | `web/.env.local` | Chave pública `anon` |
| `DATABASE_URL` | ambiente do shell (testes) | String de conexão Postgres; usada só por `scripts/test-db.sh` |

Sem as variáveis do frontend, a aplicação exibe a tela "Configuração pendente" (sem dados fictícios).

## Testes

```bash
# Testes de banco (aplica migrations e roda pgTAP). Requer psql e pgTAP no servidor.
DATABASE_URL=postgresql://postgres@localhost:5432/postgres ./scripts/test-db.sh --local

# Testes unitários do frontend (RBAC, validações, mensagens de erro)
cd web && npm test

# Verificação de tipos e build de produção
cd web && npm run build
```

`--local` recria o banco `crm_test` e aplica `supabase/local/00_supabase_shim.sql`, que simula o
`auth` do Supabase. **Nunca use `--local` contra um projeto real.** Para um projeto Supabase, rode sem
`--local` e com `DATABASE_URL` apontando para o banco do projeto, em ambiente de homologação.

Cada arquivo de `supabase/tests/` roda em transação com `rollback`.

### Suíte completa (Etapa 10)

Um comando roda tudo, na ordem, e grava o resumo em `coverage/test-all-summary.txt` (logs por etapa em
`coverage/test-all/`):

```bash
JWT_SECRET=<segredo-de-teste-local> bash scripts/test-all.sh
```

Pré-requisitos (somente ambiente local): Postgres 16 em `localhost:5432`; PostgREST em `POSTGREST_BIN`;
proxy `scripts/local-rest-proxy.cjs` na porta 3001; Vite em `http://127.0.0.1:5173` com
`VITE_SUPABASE_URL=http://127.0.0.1:3001` e `VITE_SUPABASE_ANON_KEY` gerada por `scripts/local-jwt.cjs`.
O segredo `JWT_SECRET` é fictício e só existe na linha de comando; nunca é gravado no projeto.

Etapas, na ordem: tipos (`tsc`), lint (`eslint`), unitários com cobertura (`vitest`), build, banco
(9 suítes pgTAP), mutações de RLS (`scripts/rls-mutations.sh`), 8 roteiros ponta a ponta, e a varredura
de acessibilidade e responsividade. A checagem de CSP fica fora do `test-all` porque exige um build
com URL fictícia:

```bash
cd web && VITE_SUPABASE_URL=https://crm-teste.supabase.co VITE_SUPABASE_ANON_KEY=placeholder npx vite build
cd web && npx vite preview --host 127.0.0.1 --port 4173 &
PREVIEW_URL=http://127.0.0.1:4173 node scripts/e2e-csp-local.cjs
```

`scripts/test-db.sh` agora encerra as sessões que ainda usam `crm_test` antes de recriá-lo. Sem isso, um
PostgREST de uma execução anterior impedia o `drop database`.

### Mutações de RLS

`scripts/rls-mutations.sh` recria o banco, aplica cada mutação (ex.: policy trocada por `using (true)`,
guarda de permissão removida, grant indevido), roda a suíte correspondente e exige pelo menos uma
falha. Depois confere, por impressão digital de `pg_policies` e dos grants, que o banco voltou ao estado
original. Resultado desta etapa: 14 de 14 detectadas e restauradas.

### Verificação de sensibilidade

Ao substituir `can_access_record` por uma versão que sempre retorna `true`, os testes 28 e 32 falham
(acesso entre colegas fora da equipe). A função original foi restaurada e a suíte voltou a passar.

## Roteiro ponta a ponta local (PostgREST)

Verifica empresas, administração, convites, aceite, equipes, auditoria e layout móvel contra um
PostgREST local. Tudo que está em `supabase/local/`, `scripts/local-*` e `scripts/e2e-local*` é
**somente para testes locais**: usuários fictícios, papel `authenticator` com senha de teste e segredo
JWT descartável. Nada disso é usado em produção.

Pré-requisitos: Postgres 16 em `localhost:5432`; binário do PostgREST (`POSTGREST_BIN`); um proxy que
expõe a API no caminho `/rest/v1` (`scripts/local-rest-proxy.cjs`, porta 3001); Vite com
`VITE_SUPABASE_URL=http://127.0.0.1:3001` e `VITE_SUPABASE_ANON_KEY` gerada por
`scripts/local-jwt.cjs`.

```bash
cd web && VITE_SUPABASE_URL=http://127.0.0.1:3001 VITE_SUPABASE_ANON_KEY=<anon-jwt-de-teste> npm run dev
cd .. && node scripts/local-rest-proxy.cjs &
JWT_SECRET=<segredo-de-teste> ./scripts/e2e-local-run.sh
```

O script recria o banco `crm_test` do zero, reinicia o PostgREST e roda `scripts/e2e-local.cjs`.

## Etapa 03 — Cadastros principais (empresas, contatos, usuários)

### O que foi entregue

- **Empresas (clientes do CRM)** — tabela `companies`: cadastro, listagem, detalhe, edição, desativação lógica, reativação, busca por nome/CNPJ/e-mail, filtro por situação, ordenação e paginação. Mostra os contatos vinculados e o histórico.
- **Contatos** — tabela `contacts`: CRUD completo, desativação, perfil, busca por nome/e-mail/telefone/WhatsApp, filtros por empresa/responsável/situação/origem/tag, histórico e acesso à empresa vinculada.
- **Duplicidade de contatos** — tabela `contact_duplicate_rules`, configurável por conta em **Configurações**. Padrão: e-mail e WhatsApp ligados, telefone desligado. Apenas contatos **ativos** são comparados. Nunca há fusão automática.
- **Usuários** — tela **Usuários** (somente administradores): lista com e-mail e último acesso (RPC `tenant_members_detail`), detalhe com papel, situação, equipes, suspensão/reativação, remoção de vínculo e histórico, além de reenvio de convite pendente. A identidade (`auth.users`) nunca é criada nem excluída pelo frontend.
- **Meu perfil** — o próprio usuário edita o nome (`/perfil`); não altera papel, situação nem vínculos.

### Nomes e rotas

| Item de menu | Rota | Observação |
|---|---|---|
| Empresas | `/crm/empresas` | Empresas **clientes** do CRM. As contas do sistema continuam em `/empresas` (seleção de conta). |
| Contatos | `/crm/contatos` | |
| Usuários | `/usuarios` | Visível para quem tem `administration.view`. |

### Migrations incrementais

- `20261212000500_cadastros_schema.sql` — tabelas, validadores (`is_valid_cnpj`, `valid_tags`), índices, checagens e `contact_duplicate_rule_hit`.
- `20261212000600_cadastros_rls_auditoria.sql` — triggers de integridade (responsável padrão, CNPJ normalizado, empresa do contato acessível, duplicidade, bloqueio de troca de conta), RLS por operação, grants por coluna, auditoria por nome de campo, histórico para quem enxerga o registro, RPCs de usuários e permissão de desativação para o gestor.
- **Arquivo único para o projeto hospedado:** `02_crm_etapa03_incremental.sql` (fora deste repositório, no pacote de entrega). Aplicar **somente** sobre a fundação já criada.

Nenhuma política existente foi removida ou enfraquecida. A única política nova em tabela existente (`audit_logs_select_cadastros`) é **permissiva** e soma-se à política de administração.

### Regras de segurança implementadas

- **Exclusão física bloqueada:** não há política nem grant de `DELETE` para empresas e contatos. Usa-se `status = 'inactive'`.
- **Desativar/reativar** exige a ação `delete` no escopo do registro (gestor, na equipe; administrador, na conta). Vendedor não desativa.
- **Responsável** (`owner_user_id`) é a chave de escopo. Vendedor só enxerga e altera os próprios registros; gestor, os da equipe; leitura e marketing, a conta toda.
- **Não é possível transferir** um registro para responsável fora do seu alcance (a RLS verifica o novo responsável).
- **Vínculo de contato com empresa** é checado pela própria RLS: empresa sem acesso ou de outro tenant é recusada.
- **`tenant_id`, `created_by` e `created_at`** não são alteráveis pelo cliente (grants por coluna e trigger).
- **Vínculos de usuário** não são inseridos diretamente; entram somente pelo convite seguro existente. Usuário comum não altera o próprio papel.
- **Auditoria** registra nomes de campos, nunca valores, e nunca senhas, tokens ou dados de contato.
- **Histórico** (`audit_logs`) é visível a quem pode ver o registro; a trilha completa da conta continua restrita ao administrador.

### Critérios de duplicidade

| Critério | Padrão | Compara |
|---|---|---|
| E-mail | ligado | e-mail normalizado em minúsculas |
| WhatsApp | ligado | somente dígitos |
| Telefone | desligado | somente dígitos |

Ao salvar um contato ativo, o banco recusa duplicidade no mesmo tenant com a mensagem `Já existe contato ativo com este e-mail, nesta conta`. Contatos inativos não bloqueiam novos cadastros.

### Testes desta etapa

```bash
# Banco: 138 testes (01 isolamento/RBAC: 42; 02 convites: 24; 03 cadastros: 72)
DATABASE_URL=postgresql://postgres@localhost:5432/postgres ./scripts/test-db.sh --local

# Frontend: 34 testes unitários (RBAC, validações, mensagens de erro)
cd web && npm test

# Tipos e build
cd web && npx tsc --noEmit -p . && npm run build

# Roteiro ponta a ponta de cadastros (local, dois tenants, quatro papéis, segurança via API)
JWT_SECRET=<segredo de teste> bash scripts/e2e-crm-local-run.sh

# Regressão da fundação (29 verificações)
JWT_SECRET=<segredo de teste> bash scripts/e2e-local-run.sh
```

O roteiro `e2e-crm-local.cjs` cobre 55 verificações: interface por papel, isolamento entre tenants, controles positivos (para que os testes negativos não passem por vacuidade) e consultas diretas à API com o token de cada papel.

Verificação de mutação: ao trocar a política de leitura de empresas por uma que deixa qualquer membro ver tudo, **5 testes da suíte 03 falham** nos cenários de escopo e visibilidade.

### Validação manual (projeto de homologação)

Pré-requisito: `02_crm_etapa03_incremental.sql` aplicado uma única vez no SQL Editor do projeto, sobre a fundação. Use dois tenants e pelo menos dois papéis.

1. **Empresas:** cadastre uma empresa com CNPJ válido (ex.: `11.222.333/0001-81`). Tente o mesmo CNPJ de novo: deve recusar com "Já existe uma empresa com este CNPJ nesta conta.". Tente `11.222.333/0001-82`: deve recusar antes de enviar.
2. **Pesquisa:** pesquise pelo nome, pelo CNPJ só com dígitos e pelo e-mail. Teste ordenação e paginação com mais de 10 empresas.
3. **Desativar:** como vendedor, o botão *Desativar* não aparece. Como gestor ou administrador, a confirmação aparece e a empresa some da lista padrão. Filtre "Inativas" para vê-la.
4. **Contatos:** cadastre com e-mail repetido e veja a mensagem de duplicidade. Ligue o critério de telefone em **Configurações** e repita com telefone.
5. **Isolamento:** entre com um usuário do tenant B e confirme que nenhuma empresa ou contato do tenant A aparece, nem por URL direta (`/crm/empresas/<id>`).
6. **Usuários:** como vendedor, `/usuarios` deve mostrar "Sem permissão". Como administrador, confirme que você não pode remover nem suspender o próprio acesso.
7. **Reenvio:** em Usuários, reenvie um convite pendente e confirme que o link anterior deixa de funcionar.
8. **Perfil:** altere o nome em *Meu perfil* e confirme a mensagem de sucesso.
9. **Celular:** em largura de 390 px, as listas não devem ter rolagem horizontal.

### Limitações desta etapa

- Não há importação de contatos nem de empresas (fora do escopo desta etapa).
- A listagem de usuários é paginada no navegador (adequada para contas com algumas centenas de membros).
- Convites não são enviados por e-mail; o link é gerado e exibido uma única vez, como na fundação.
- Relatórios, pipeline, atendimento e marketing não fazem parte desta etapa.

## Etapa 04 — Funil de vendas e oportunidades

### O que foi entregue

- **Funis configuráveis por conta** — tabela `pipelines`. Cada conta tem exatamente um funil **padrão**. Criar, renomear, definir o padrão e desativar (sem apagar) fica em **Funis de vendas** (`/crm/funis`, somente administrador). O funil padrão não pode ser desativado.
- **Etapas ordenadas** — tabela `pipeline_stages`, com nome, probabilidade (0–100) e posição. Reordenar usa a RPC `reorder_pipeline_stages`, que exige a lista completa do funil. Etapas são desativadas, não apagadas.
- **Oportunidades** — tabela `opportunities`: título, funil, etapa, empresa e contato existentes, valor (BRL), probabilidade, previsão de fechamento, responsável, origem, observações, resultado (em aberto, ganha, perdida), motivo da perda, situação e timestamps.
- **Quadro Kanban** (`/crm/funil`) — colunas pelas etapas ativas, totais e valor ponderado por coluna, **arrastar e soltar** entre etapas e, como alternativa acessível, seletor **"Mover para"** em cada cartão.
- **Lista** (`/crm/oportunidades`) — busca por título, filtros por etapa, resultado, situação, responsável, empresa, origem e intervalo de previsão, ordenação e paginação.
- **Detalhe e edição** — resumo, histórico de etapas, trilha de auditoria (somente nomes de campos), ganho, perda com motivo obrigatório e detalhe opcional, reabertura, desativação e reativação com confirmação.
- **Histórico de etapas** — tabela `opportunity_stage_history`, gerada pelo banco a cada mudança de etapa ou de resultado. Não é editável nem apagável.

### Nomes e rotas

| Item | Rota | Permissão |
|---|---|---|
| Funil | `/crm/funil` | `pipeline.view` |
| Oportunidades | `/crm/oportunidades` (novo, `:id`, `:id/editar`) | `pipeline.view` / `create` / `edit` |
| Funis de vendas | `/crm/funis` | `settings.configure` (administrador) |

### Migrations incrementais

- `20261212000700_funil_schema.sql` — tabelas, constraints, chaves compostas por tenant, índices e checagens.
- `20261212000800_funil_rls_auditoria.sql` — triggers de integridade, histórico, auditoria, RLS por operação, grants por coluna, funil padrão por conta (incluindo backfill das contas existentes), RPCs `set_default_pipeline` e `reorder_pipeline_stages`.
- **Arquivo único para o projeto hospedado:** `03_crm_etapa04_incremental.sql` (fora deste repositório, no pacote de entrega). Aplicar **uma única vez**, sobre o estado da Etapa 03 (migrations 100 a 600).

Nenhuma política existente foi removida ou enfraquecida. A única alteração em permissões é a concessão de `delete` do módulo `pipeline` ao gestor, no escopo da equipe, para permitir desativar oportunidades da equipe.

### Regras de segurança implementadas

- **Escopo** segue o mesmo padrão das etapas anteriores: vendedor vê e altera o próprio (`owner_user_id`); gestor, o da equipe; leitura, a conta toda; administrador, a conta toda.
- **Sem exclusão física:** não há política nem grant de `DELETE` em funis, etapas, oportunidades ou histórico. Usa-se `status = 'inactive'`.
- **Resultado não é definido na criação:** o grant de inserção não inclui `outcome`, `status` nem `currency`. Ganho e perda passam pelas colunas de resultado com as regras do banco.
- **Regras de resultado:** ganho define probabilidade 100 e registra a data; perda exige motivo, define probabilidade 0 e registra a data; reabrir limpa os dados de resultado e restaura a probabilidade da etapa atual.
- **Probabilidade** segue a da etapa ao entrar nela, salvo quando o usuário informa outra manualmente.
- **Tenant e funil são imutáveis** depois da criação, e a etapa precisa pertencer ao mesmo funil (chave composta).
- **Vínculos** com empresa e contato são checados pela própria RLS: registro sem acesso ou de outro tenant é recusado.
- **Configuração** (funis e etapas) exige `settings.configure`: vendedor e gestor não alteram funis, mesmo com o acesso de leitura ao quadro.
- **Auditoria** registra ações (criação, edição, ganho, perda, reabertura, mudança de etapa, desativação e reativação) com **somente nomes de campos**. Títulos, observações e valores não entram na trilha.
- **Histórico de etapas** segue a visibilidade da oportunidade.

### Testes desta etapa

```bash
# Banco: 207 testes no total (01: 42; 02: 24; 03: 72; 04 funil: 69)
DATABASE_URL=postgresql://postgres@localhost:5432/postgres ./scripts/test-db.sh --local

# Frontend: 51 testes unitários (6 arquivos), incluindo funnelMath e funnel
cd web && npm test

# Tipos e build
cd web && npx tsc --noEmit -p . && npm run build

# Roteiro ponta a ponta do funil (local, dois tenants, quatro papéis, API e UI)
JWT_SECRET=<segredo de teste> bash scripts/e2e-funil-local-run.sh
```

Resultados desta rodada (ambiente local, Postgres 16 e Chromium): banco **207/207**, unitários **51/51**, ponta a ponta do funil **63/63**, regressão da fundação **29/29** e de cadastros **55/55**.

O teste de banco `04_funil.sql` cobre defaults e unicidade, configuração por papel, reordenação, troca de funil padrão, regras de etapa e probabilidade, ganho/perda/reabertura, escopo own/team/tenant, isolamento entre tenants, desativação sem DELETE, imutabilidade do histórico e auditoria só com nomes de campos.

Verificação de mutação: ao trocar a política de leitura de oportunidades por uma que aceita qualquer membro, **4 testes** da suíte 04 falham (escopo próprio e histórico).

### Correções feitas na validação ponta a ponta

- **Criação de oportunidade exigia escolher a etapa**, que não vinha preenchida. Agora o formulário pré-seleciona a primeira etapa ativa.
- **Funil recém-criado não era selecionado**: as etapas eram adicionadas ao funil anterior. Agora o funil novo passa a ser o selecionado.
- **Telas sem permissão ficavam em "Carregando"** (configuração de funis, formulário de oportunidade). Agora mostram "Sem permissão".

### Validação manual (projeto de homologação)

Pré-requisito: `03_crm_etapa04_incremental.sql` aplicado uma única vez no SQL Editor, sobre o estado da Etapa 03. Use dois tenants e pelo menos dois papéis.

1. **Funil padrão:** em uma conta nova (ou existente, após o backfill), confirme o funil padrão com as etapas Qualificação (10%), Proposta (40%), Negociação (70%) e Fechamento (90%).
2. **Criar oportunidade:** em *Nova oportunidade*, informe título, empresa, valor `12.500,00` e previsão. A oportunidade deve aparecer na primeira etapa com 10%.
3. **Arrastar:** no quadro, arraste o cartão para outra coluna. Recarregue a página: a etapa deve persistir. Confirme o histórico na tela de detalhe.
4. **Seletor "Mover para":** repita a mudança pelo seletor do cartão.
5. **Ganho e perda:** em *Marcar como perdida*, tente salvar sem motivo (deve recusar). Escolha o motivo e confirme. Reabra e confirme que a probabilidade volta à da etapa.
6. **Desativar:** desative uma oportunidade com a confirmação. Ela deve sair do quadro e das listas padrão. Filtre *Desativadas* para vê-la e reative.
7. **Configuração (administrador):** em *Funis de vendas*, crie um funil, adicione duas etapas, suba uma delas com a seta ↑ e defina o funil como padrão.
8. **Permissões:** como vendedor, o quadro mostra só os próprios cartões, não há seletor de mudança de etapa para registros de outros e *Funis de vendas* exibe "Sem permissão". Como leitura, os cartões não são arrastáveis.
9. **Isolamento:** com um usuário do outro tenant, uma oportunidade do tenant A não aparece na lista e não abre pela URL direta.
10. **Celular:** em 390 px, o quadro rola apenas dentro da própria área; a página não tem rolagem horizontal.

### Limitações desta etapa

- **Arrastar e soltar** funciona com mouse e teclado no seletor "Mover para". Em telas de toque, o arrastar nativo do navegador pode não funcionar; o seletor cobre esse caso.
- **Quadro limitado a 500 oportunidades abertas e ativas** por funil. Acima disso, use a lista com filtros.
- **Etapas não são apagadas**, apenas desativadas. Não foi validado, de ponta a ponta, desativar uma etapa que ainda contém oportunidades abertas.
- **Sem importação, relatórios de conversão nem previsão de receita**, fora do escopo desta etapa.
- **Totais e ponderado** são calculados no navegador sobre as oportunidades carregadas no quadro.

## Etapa 05 — Suporte e WhatsApp

### O que foi entregue

- **Suporte (chamados):** abertura, lista com busca, filtros, ordenação e paginação, detalhe, edição,
  situação com histórico, comentários e notas internas, responsável, prioridade, categoria, prazo (SLA)
  informado pelo usuário e desativação lógica (com reativação).
- **WhatsApp:** contas cadastradas sem credenciais, conversas ligadas a contato, empresa e chamado,
  mensagens com direção e status, consentimento (opt-in/revogação) por contato, janela de 24 horas,
  envio enfileirado com idempotência, encerramento e reabertura, responsável, não lidas e tags.
- **Webhook preparado e não ativo:** núcleo com verificação de assinatura HMAC, idempotência por ID
  externo e função de ingestão restrita a `service_role`. Nenhum provedor está habilitado.

### Rotas e menu

| Rota | Tela | Permissão |
|---|---|---|
| `/crm/suporte` | Lista de chamados | `support.view` |
| `/crm/suporte/novo` | Novo chamado | `support.create` |
| `/crm/suporte/:id` | Detalhe, situação, comentários, histórico | `support.view` |
| `/crm/suporte/:id/editar` | Edição | `support.edit` |
| `/crm/conversas` | Caixa de conversas e resposta | `inbox.view` (resposta: `inbox.edit`) |
| `/crm/whatsapp` | Contas de WhatsApp | `integrations.view` (cadastro: `integrations.configure`) |

### Migrations incrementais

- `20261212000900_suporte_schema.sql`: `ticket_counters`, `tickets`, `ticket_comments`, `ticket_history`.
- `20261212000910_suporte_rls_auditoria.sql`: numeração por empresa, proteção de colunas, histórico
  automático, auditoria sem assunto, descrição ou texto de comentário, RLS e grants.
- `20261212000920_whatsapp_schema.sql`: `whatsapp_accounts`, `whatsapp_conversations`,
  `whatsapp_messages`, `whatsapp_consents`, `whatsapp_webhook_events`, função `to_e164`.
- `20261212000930_whatsapp_rls_ingest.sql`: RLS, integridade, auditoria sem conteúdo, RPCs
  `start_whatsapp_conversation`, `record_whatsapp_consent`, `queue_whatsapp_message` e
  `ingest_whatsapp_event` (somente `service_role`).
- Arquivo único para aplicar no projeto hospedado: `04_crm_etapa05_incremental.sql` (fora do pacote de
  testes). Aplicar **uma vez**, sobre o estado da Etapa 04.

### Regras de segurança implementadas

- `tenant_id` em todas as tabelas novas; RLS habilitada em todas. Nenhuma política existente foi alterada.
- Chamados: visualização por `can_access_record` com o escopo do papel (tenant, equipe ou próprio).
  Excluir (desativar) exige a permissão `delete`. O cliente não define situação, número nem datas; essas
  colunas são controladas pelo banco.
- Comentários internos só são visíveis a quem pode editar chamados. Leitura não comenta.
- Conversas: visualização e resposta pelo escopo de `inbox`. Mensagens e consentimentos só são lidos
  por quem vê a conversa ou o contato. Não há INSERT direto de mensagens: o envio passa pela RPC.
- Envio exige: conversa aberta, consentimento concedido, contato com WhatsApp válido e janela de
  24 horas aberta. Fora da janela a RPC recusa com mensagem explícita; modelos aprovados não estão
  implementados nesta etapa.
- Auditoria registra só **nomes de campos** e ações. Não grava assunto, descrição, texto de comentário,
  corpo de mensagem, tokens nem credenciais.
- Webhook: `ingest_whatsapp_event` é executável apenas por `service_role`. Eventos duplicados são
  registrados como `duplicate` pelo ID externo; mensagens duplicadas pelo par conta + ID externo.
  A tabela de eventos não guarda corpo nem payload.
- Segredos do webhook vêm somente de variáveis de ambiente (`WHATSAPP_WEBHOOK_SECRET_<PROVEDOR>`,
  `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`). Nada disso está no código ou no pacote.

### Testes desta etapa

```bash
# Banco: 319 testes no total (01: 42; 02: 24; 03: 72; 04: 69; 05 suporte e WhatsApp: 112)
DATABASE_URL=... ./scripts/test-db.sh
# Frontend: 74 testes unitários (9 arquivos), incluindo tickets, conversas e núcleo do webhook
cd web && npm test
# Tipos e build
cd web && npx tsc --noEmit -p . && npm run build
```

Roteiros locais (somente em desenvolvimento, não vão no pacote):
`scripts/e2e-suporte-local-run.sh` (39 verificações: UI e API, dois tenants, quatro papéis, 390 px),
além da regressão `scripts/e2e-local-run.sh` (fundação, 29), `scripts/e2e-crm-local-run.sh` (cadastros, 55)
e `scripts/e2e-funil-local-run.sh` (funil, 63).

Mutação de RLS: substituir `tickets_select` e `whatsapp_conversations_select` por "somente membro ativo"
faz 5 testes da suíte 05 falharem (3 em chamados, 2 em conversas), como esperado.

### Validação manual (projeto de homologação, depois da aplicação do SQL)

1. Como suporte, abrir um chamado, mudar a situação para "Em andamento" e conferir o histórico.
2. Como suporte, adicionar uma nota interna; como leitura, confirmar que a nota não aparece para quem não edita.
3. Desativar um chamado com a confirmação; confirmar que ele sai da lista padrão e continua no histórico.
4. Como admin, cadastrar uma conta de WhatsApp sem nenhum token; conferir que só o identificador público aparece.
5. Registrar opt-in em um contato, iniciar conversa e confirmar que a resposta fica disponível só com janela aberta.
6. Revogar o consentimento e confirmar que o envio é recusado com a mensagem da regra.
7. Em outra conta, confirmar que chamados e conversas não aparecem (acesso por URL direta incluso).
8. Repetir a lista e a conversa em um celular real, sem rolagem horizontal.

### Limitações desta etapa

- **Decisão de provedor pendente** (especificação, seção 25): conexão direta à Meta ou por provedor
  oficial parceiro. Enquanto não houver decisão, `ADAPTERS` está vazio e o webhook responde 404 para
  qualquer provedor. Nenhum adaptador foi escrito.
- **Envio não é transmitido:** mensagens ficam em `queued`. Não há worker, fila com retry, backoff ou
  dead-letter implementados. As colunas `attempts`, `last_error` e `status` estão prontas para isso.
- **Sem modelos de mensagem** fora da janela de 24 horas.
- **Normalização de telefone (confirmada pelo David):** números com 10 ou 11 dígitos sem DDI recebem `+55`.
  Números com DDI são usados como estão. Os contatos gravam só dígitos; `to_e164` não aceita máscara
  (ex.: `(11) 99999-0001` resulta em nulo), então inserções diretas no banco devem enviar apenas dígitos.
- **Anexos, base de conhecimento, checklist de implantação e saúde do cliente** (especificação, seção 11)
  não foram implementados.
- **SLA:** é um prazo informado pelo usuário. Não há motor de políticas de SLA nem horas inventadas.
- **Duplicidade concorrente de contato** continua dependendo de trigger (pendência da Etapa 03).
- **Validado apenas localmente** (PostgREST e GoTrue locais, Chromium). Não validado no projeto hospedado.

## Etapa 06 — Tarefas e automações

### O que foi entregue

- **Tarefas** — tabela `tasks`: título (3 a 160), descrição (até 4000), tipo (retorno, ligação, reunião,
  demonstração, visita, e-mail, proposta, personalizada), prioridade (baixa, média, alta, urgente), situação
  (pendente, concluída, cancelada), prazo, lembrete (antes do prazo), duração (5 a 1440 min), responsável e
  vínculos opcionais com empresa, contato, oportunidade e chamado. Origem `manual` ou `automacao`.
- **Visões** — abertas, hoje, atrasadas, concluídas e todas. Busca por título, ordenação e paginação.
- **Automações** — tabela `automation_flows`: nome único por conta, gatilho, até 5 condições (todas
  precisam valer) e até 5 ações em ordem. Situação: rascunho, ativo, pausado. Desativação lógica.
- **Gatilhos**: etapa da oportunidade alterada, oportunidade ganha, oportunidade perdida, chamado criado,
  situação do chamado alterada, tarefa concluída.
- **Ações**: criar tarefa (com prazo em horas), definir responsável (oportunidade ou chamado) e definir
  prioridade do chamado.
- **Execuções** — tabela `automation_executions`: uma linha por fluxo e evento, com versão do fluxo, resultado
  (sucesso, falha, ignorada), condições avaliadas, resultado de cada ação e código de erro. Somente leitura.
- **Versionamento** — alterar gatilho, condições ou ações cria a próxima versão. Execuções guardam a versão usada.
- **Simulação** — mostra o que o fluxo faria com um exemplo de evento. Não grava nem cria nada.
- **Duplicação** — cria cópia em rascunho.

### Rotas e menu

| Rota | Quem vê |
|---|---|
| `/crm/tarefas`, `/crm/tarefas/novo`, `/crm/tarefas/:id`, `/crm/tarefas/:id/editar` | `activities.view` (criar/editar: `activities.create`/`edit`) |
| `/crm/automacoes`, `/crm/automacoes/:id` | `automation.view` |
| `/crm/automacoes/novo`, `/crm/automacoes/:id/editar`, ativar, pausar, duplicar, desativar | `automation.configure` |

Itens de menu "Tarefas" e "Automações" aparecem só quando a permissão existe. Sem permissão, a tela mostra
"Sem permissão" e nenhum dado é carregado.

### Migrations incrementais

| Arquivo | Conteúdo |
|---|---|
| `20261212001000_tarefas_schema.sql` | Tabela `tasks`, constraints de prazo/lembrete/conclusão, vínculos com FK composta, índices |
| `20261212001010_automacao_schema.sql` | Tabelas `automation_flows` e `automation_executions`, chave de idempotência |
| `20261212001020_tarefas_automacao_rls_motor.sql` | Permissões novas em `role_permissions` (`ON CONFLICT DO NOTHING`), RLS, auditoria, validação de definições, versionamento, motor, RPCs de simulação e duplicação |

O SQL único para aplicar no projeto hospedado depois de `930` é `05_crm_etapa06_incremental.sql`, com
`begin;`/`commit;`, somente com estes três arquivos. Não aplicado no projeto hospedado.

### Regras de segurança implementadas

- `tenant_id` em todas as tabelas; FKs compostas `(tenant_id, id)` impedem vínculo entre tenants.
- RLS em `tasks`, `automation_flows` e `automation_executions`, por papel e escopo (tenant, equipe, próprio).
- Tarefa: DELETE físico não é concedido ao cliente. Origem e `tenant_id` não podem ser alterados pelo cliente.
  Vínculos só aceitos quando o usuário pode ver o registro vinculado.
- Tarefa nova não nasce concluída. Conclusão e cancelamento preenchem `completed_at` pelo banco.
- Fluxo: a validação de condições e ações roda no banco. Campos e operadores são limitados por gatilho.
  `set_owner` só aceita membro ativo do mesmo tenant. Fluxos nascem em rascunho, versão 1.
- Execuções: sem escrita pelo cliente.
- Auditoria registra somente nomes de campos e ações (`task.updated`, `automation.flow_updated` etc.).
  Título, descrição, condições com valores e resultados de ação não entram no log.
- Motor executa dentro da mesma transação do evento: falha de uma ação é registrada e não desfaz a mudança
  original. Profundidade máxima de 3 (uma automação que dispara outra não entra em laço).
- Idempotência: `unique (tenant_id, flow_id, event_key)`. A chave inclui a etapa, o estado ou a transação, então
  o mesmo evento não gera duas execuções.
- Funções internas (`run_automations`, gatilhos) não são executáveis por `anon` nem `authenticated`.

### Testes desta etapa

```bash
# Banco: 427 testes no total (01: 42; 02: 24; 03: 72; 04: 69; 05: 112; 06 tarefas e automações: 108)
scripts/test-db.sh --local
# Frontend: 102 testes unitários (11 arquivos), incluindo tarefas e fluxos
cd web && npx vitest run
# Tipos e build
cd web && npm run build
# Roteiro ponta a ponta de tarefas e automações (local, dois tenants, quatro papéis, API e UI)
JWT_SECRET=<segredo de teste> scripts/e2e-tarefas-local-run.sh
```

Resultados desta rodada (ambiente local, Postgres 16 e Chromium): banco **427/427**, unitários **102/102**,
ponta a ponta de tarefas e automações **41/41**. Regressão: fundação **29/29**, cadastros **55/55**,
funil **63/63**, suporte e WhatsApp **39/39**.

Mutação de RLS: removendo o escopo de `tasks_select` e de `automation_flows_select`, 3 testes falharam
(vendedora e suporte viam tarefa do gestor; vendedora via fluxos). Não foi feita mutação em
`automation_executions` nem em `tasks` de atualização.

### Validação manual (projeto de homologação, depois da aplicação do SQL)

1. Como administrador, criar automação "Chamado urgente vira tarefa": gatilho chamado criado, ação criar tarefa.
   Confirmar que nasce em rascunho.
2. Simular com `{"priority": "urgente"}`: deve informar que nada foi gravado.
3. Ativar a automação e abrir um chamado urgente. Confirmar a tarefa criada com origem automação e a
   execução "Sucesso" em "Execuções recentes".
4. Pausar, editar uma ação (nova versão v2) e confirmar que a execução antiga mantém a versão anterior.
5. Como vendedora: criar tarefa, concluir, reabrir. Confirmar que a tarefa do gestor não aparece.
6. Como vendedora: `/crm/automacoes` mostra "Sem permissão".
7. Como leitura: ver tarefas e automações, sem botões de criar ou editar.
8. Em celular de 390 px, `/crm/tarefas` e `/crm/automacoes` sem rolagem horizontal.

### Limitações desta etapa

- **Sem fila, retry, backoff nem dead-letter.** As automações executam de forma síncrona, na mesma transação do
  evento. Uma falha de ação fica registrada, mas não é reprocessada automaticamente. A spec prevê fila confiável;
  isso fica para uma etapa de infraestrutura.
- **Condições somente em E (AND).** Grupos OU ainda não existem.
- **Sem espera, atraso ou ramificação** nas ações.
- **Sem gatilhos por data ou horário, aniversário ou inatividade.**
- **Lembretes são gravados mas não enviados.** Não há canal de notificação (e-mail, push ou WhatsApp) nesta etapa.
- **Sem sincronização de calendário** (Google ou Outlook).
- **Sem ações de envio de mensagem ou de webhook.** Dependem da decisão de provedor do WhatsApp (especificação, seção 25).
- **Nome de automação único por conta.**
- **Duplicidade de contato entre cadastros simultâneos** continua pendente, herdada da Etapa 03.
- **Permissão de suporte do gestor.** Na matriz de seed, o gestor não cria nem edita chamados (só visualiza e
  exclui). Os testes criam chamados como administrador. Esta é uma decisão de permissão a confirmar, não
  alterada nas migrations anteriores.
- **Testes de página:** as telas de tarefas e automações não têm testes unitários próprios. A cobertura de tela é
  o roteiro ponta a ponta e os testes de lógica (`tasks.ts`, `flows.ts`).
- **Não validado no projeto hospedado.** Nada foi aplicado nele nesta etapa.

## Etapa 07 — Integrações e API pública/webhooks

Entrega desta etapa: chaves de API por conta (hash armazenado, escopos, revogação), API pública
versionada somente leitura, webhooks de saída com assinatura HMAC, fila, retry com backoff e
desativação após falhas, e webhook de entrada genérico com validação de assinatura e idempotência.
**Nenhuma integração externa está ativa.** Não há credencial real, endpoint de cliente nem Edge Function
implantada.

### Migrations (aplicar sobre 100–1020, uma única vez)

- `20261212001030_integracoes_schema.sql`: tabelas `api_keys`, `api_usage_log`, `api_rate_windows`,
  `webhook_endpoints`, `webhook_deliveries`, `inbound_sources`, `inbound_events`, com constraints de
  formato, escopo e consistência de status.
- `20261212001040_integracoes_rls_gestao.sql`: RLS nas 7 tabelas, leitura restrita à permissão
  `integrations.view`, colunas de segredo fora dos grants de cliente, auditoria somente com nomes de
  campos e RPCs de gestão (`create_api_key`, `revoke_api_key`, `create_webhook_endpoint`,
  `update_webhook_endpoint`, `set_webhook_endpoint_status`, `rotate_webhook_secret`,
  `requeue_webhook_delivery`, `create_inbound_source`, `rotate_inbound_secret`, `set_inbound_source_status`).
- `20261212001050_webhooks_saida_fila.sql`: enfileiramento por evento (gatilhos em oportunidades,
  chamados e tarefas), `claim_webhook_deliveries` e `complete_webhook_delivery` (somente `service_role`).
- `20261212001060_api_publica_webhook_entrada.sql`: `integrations_api_authorize`, RPCs `api_v1_*`,
  `get_inbound_source_secret` e `ingest_inbound_event` (somente `service_role`).

Arquivo único para o SQL Editor: `06_crm_etapa07_incremental.sql` (entre `begin;` e `commit;`).

### Rotas (interface)

| Rota | Quem acessa | Função |
|---|---|---|
| `/crm/integracoes` | `integrations.view` | Chaves de API, webhooks de saída, webhooks de entrada, uso recente |
| `/crm/integracoes/chaves/nova` | `integrations.configure` | Cria chave; a chave completa aparece uma única vez |
| `/crm/integracoes/webhooks/novo` | `integrations.configure` | Cria webhook; o segredo de assinatura aparece uma única vez |
| `/crm/integracoes/webhooks/:id` | `integrations.view` | Resumo, entregas, reenvio, desativação e rotação de segredo |
| `/crm/integracoes/webhooks/:id/editar` | `integrations.configure` | Edita URL e eventos |
| `/crm/integracoes/entrada/nova` | `integrations.configure` | Cria fonte de entrada; o segredo aparece uma única vez |

### API pública v1 (somente leitura)

- Endpoints: `POST /rest/v1/rpc/api_v1_companies`, `api_v1_contacts`, `api_v1_opportunities`,
  `api_v1_tickets`, com corpo `{ "p_id", "p_limit", "p_offset" }` (limite entre 1 e 100).
- Autenticação: cabeçalho `x-api-key` com a chave completa (`crmk_` + 48 hex). Sem a chave, a chamada
  é recusada como `invalid`.
- Escopos: `companies:read`, `contacts:read`, `opportunities:read`, `tickets:read`. Chave sem o escopo
  recebe `forbidden_scope`.
- Limite de taxa por chave (padrão 60 por minuto, máximo 1000), com janela por minuto. Excedido:
  `rate_limited`.
- Registro de uso em `api_usage_log` (recurso, resultado, sem corpo de requisição).
- Erros são devolvidos no corpo como `{ "error": "<código>" }` com HTTP 200, porque não há gateway
  na frente da API. Ver limitações.

### Webhooks de saída

- Eventos: `opportunity.stage_changed`, `opportunity.won`, `opportunity.lost`, `ticket.created`,
  `ticket.state_changed`, `task.completed`.
- Assinatura: cabeçalho `X-CRM-Signature: t=<unix>,v1=<hex>`, HMAC-SHA256 de `t.corpo`, tolerância de
  300 s. Outros cabeçalhos: `X-CRM-Delivery-Id`, `X-CRM-Event-Id`, `X-CRM-Event-Type`.
- Entrega: timeout de 10 s, redirecionamentos não seguidos, somente `https` (localhost e faixas privadas
  são recusados).
- Retry com backoff de 1 min, 5 min, 30 min, 2 h e 12 h; máximo de 6 tentativas, depois `dead`.
  Reenvio manual de `dead` ou `cancelled` (endpoint ativo).
- Após 10 falhas consecutivas o endpoint é desativado (`disabled_reason = failures`), a auditoria
  registra o evento e as entregas pendentes são canceladas. Desativação manual usa `manual`.
  Reativar zera o contador.
- Idempotência: uma entrega por evento e endpoint (`event_key` único).

### Webhook de entrada genérico

- URL de referência: `/functions/v1/inbound-webhook/<tenant_uuid>/<source_key>` (Edge Function
  **não implantada** nesta etapa).
- `source_key`: `^[a-z0-9-]{3,40}$`. Segredo `whsec_` + 64 hex, exibido uma vez.
- Cabeçalho `X-CRM-Event-Id` obrigatório (1 a 200 caracteres). Corpo até 64 KB (413 acima disso).
- Resultados: `202` aceito, `200` duplicado (mesmo ID externo no tenant), `404` fonte inexistente ou
  desativada, `401` assinatura inválida.

### Regras de segurança

- Chave de API guardada somente como SHA-256 com prefixo de 12 caracteres; a chave completa não é
  gravada nem consultável depois da criação.
- Segredos de assinatura (webhook e fonte de entrada) ficam em coluna sem grant para `authenticated`
  e `anon`; só `service_role` lê. **Limitação:** estão em texto na tabela, porque a assinatura HMAC
  exige o segredo original. Migrar para Supabase Vault está pendente.
- Auditoria registra somente nomes de campos alterados, nunca URL, segredo, chave ou corpo de evento.
  Verificado pelo teste de banco e pelo ponta a ponta (sem `crmk_`, `whsec_` ou `https://` nos registros).
- Todas as tabelas têm `tenant_id` e RLS. Leitura exige `is_active_member` e `integrations.view`.
  Gestão exige `integrations.configure` (somente administrador na matriz atual).
- Todas as RPCs de gestão são `security definer`, validam o tenant no banco e não confiam no
  `tenant_id` do cliente.

### Como testar

```bash
# Banco: aplica migrations e roda pgTAP (inclui 07_integracoes.sql: 127 testes)
scripts/test-db.sh --local

# Unitários do frontend (inclui integrações e núcleo de webhooks)
cd web && npx vitest run

# Tipos e build
cd web && npx tsc --noEmit && npm run build

# Ponta a ponta de integrações (local, PostgREST + proxy + Vite; requer JWT_SECRET de teste)
JWT_SECRET=<segredo-de-teste-local> scripts/e2e-integracoes-local-run.sh
```

### Roteiro de validação manual (projeto de homologação)

1. Como administrador, abra `/crm/integracoes` e crie uma chave com dois escopos e limite de 3 por minuto.
   Copie a chave e confirme que ela não aparece de novo ao sair da tela.
2. Chame `api_v1_companies` com a chave via `x-api-key`; depois repita o pedido até receber `rate_limited`.
3. Revogue a chave e confirme que a mesma chamada retorna `revoked`.
4. Crie um webhook `https` para um endereço de teste seu, com o evento `ticket.created`. Copie o segredo.
5. Abra um chamado novo e confirme que a entrega aparece como pendente no detalhe do webhook.
6. Como vendedor, confirme que `/crm/integracoes` mostra "Sem permissão".
7. Como leitor, confirme que as telas de criação e edição mostram "Sem permissão".
8. Em 390 px, confira `/crm/integracoes` e o detalhe de um webhook sem rolagem horizontal.

**Não execute este roteiro com URL de terceiros sem autorização.** A entrega real ainda não foi exercitada.

### Limitações desta etapa

- **Edge Functions não implantadas**: `webhook-dispatcher` (entrega HTTP) e `inbound-webhook` (entrada)
  estão escritas e cobertas por testes unitários do núcleo, mas não foram executadas em HTTP real.
  Não há entrega ao vivo validada.
- **Segredos de assinatura em texto na tabela**: ver regras de segurança. Recomendado Supabase Vault.
- **Erros da API com HTTP 200**: sem gateway, a API devolve o código de erro no corpo. Clientes precisam
  ler o campo `error`. Um gateway com códigos HTTP reais fica para uma etapa futura.
- **API somente leitura**: não há escrita pela API pública.
- **Sem provedor de integração ativo**: nenhum endpoint, credencial ou fornecedor externo foi
  configurado. Decisões de provedor continuam pendentes, como na Etapa 05.
- **Limite de taxa por janela fixa**: sem contabilização entre instâncias além do banco.
- **Dispatcher sem agendamento**: o job que chama `webhook-dispatcher` precisa ser configurado no
  projeto de homologação, o que ainda não foi feito.

## Etapa 08 — Relatórios e dashboard

Entrega desta etapa: painel comercial com indicadores de vendas, funil, suporte, tarefas e conversas;
relatórios por aba com filtros de período, responsável, etapa e situação; gráficos de barras acessíveis;
exportação CSV auditada. Não há tabela nova nem política alterada.

### Migrations (aplicar sobre 100–1060, uma única vez)

- `20261212001070_relatorios_dashboard.sql`:
  - Índices de apoio (`tickets`, `whatsapp_conversations`, `whatsapp_messages`, `opportunities`).
  - Funções de agregação `*_core` (SQL, `SECURITY INVOKER`): `report_sales_core`, `report_tickets_core`,
    `report_tasks_core`, `report_conversations_core`. Elas leem as tabelas de negócio e o RLS existente
    filtra as linhas pelo usuário que chama (tenant, escopo own/team/tenant e permissão de módulo).
  - Funções públicas (plpgsql, `SECURITY INVOKER`): `report_sales`, `report_tickets`, `report_tasks`,
    `report_conversations` (exigem `reports.view`) e `report_dashboard` (exige `dashboard.view`).
  - `register_report_export`: registra a exportação na auditoria. É a **única** função de relatório
    `SECURITY DEFINER`, porque `record_audit` não é executável por `authenticated`; a guarda
    `reports.export` roda dentro dela, antes de qualquer escrita.

Nenhuma política existente foi removida, enfraquecida ou recriada. `anon` não executa nenhuma função
de relatório. Arquivo único para o SQL Editor: `07_crm_etapa08_incremental.sql` (entre `begin;` e `commit;`).

### Rotas (interface)

| Rota | Quem acessa | Função |
|---|---|---|
| `/crm/painel` | `dashboard.view` | Indicadores de vendas, suporte, tarefas e conversas; filtros de período e responsável |
| `/crm/relatorios` | `reports.view` | Abas por módulo (Vendas, Suporte, Tarefas, Conversas) e exportação |

Abas e seções só aparecem para quem tem o módulo de origem (`pipeline`, `support`, `activities`, `inbox`).
Sem o módulo, a seção mostra "Sem permissão para ver …" e nenhum dado.

### Regras de cálculo

- **Período (America/Sao_Paulo):** intervalo fechado de datas. "Últimos N dias" inclui hoje.
- **Data de referência:** vendas usam `won_at` (ganhas), `lost_at` (perdidas) ou `created_at` (abertas).
  Chamados usam `created_at`. Tarefas usam `due_at` (ou `created_at` sem prazo). Conversas usam
  `created_at`; mensagens, a data de ocorrência.
- **Previsão ponderada:** soma de `valor × probabilidade` das oportunidades abertas.
- **Conversão:** ganhas ÷ (ganhas + perdidas), no período.
- **SLA vencido:** chamado aberto com `sla_due_at` no passado.
- **Taxa de resolução (chamados):** resolvidos e fechados ÷ total do período.
- **Conclusão (tarefas):** concluídas ÷ (concluídas + canceladas).
- **Vencidas:** tarefas pendentes com prazo no passado.

### Exportação

- Exporta a tabela exibida na aba (vendas por responsável ou por etapa; suporte, tarefas ou conversas
  por responsável).
- Ordem: 1) `register_report_export` grava na auditoria `report.exported` com `{"rows": N}`; 2) só então
  o arquivo é baixado. Se a auditoria falhar, nenhum arquivo é gerado.
- Formato: separador `;`, quebra CRLF, números com vírgula decimal, BOM UTF-8 (abre com acentos no Excel).
- Proteção contra injeção de fórmula: textos que começam com `=`, `+`, `-`, `@` ou tabulação recebem apóstrofo.
- Nome do arquivo: `relatorio-<aba>-<início>-<fim>.csv`, só com caracteres seguros.

### Gráficos

Barras horizontais em HTML e CSS (`components/charts/BarList.tsx`), sem biblioteca nova. Cada linha tem
rótulo e valor em texto, e a barra é decorativa (`aria-hidden`). A informação não depende de cor nem de
leitura visual da largura. Os cartões de indicador usam `<strong>` com rótulo em texto.

### Como testar

```bash
# Banco: aplica migrations e roda pgTAP (inclui 08_relatorios.sql: 88 testes)
scripts/test-db.sh --local

# Unitários do frontend (inclui relatórios: períodos, CSV, formatação)
cd web && npx vitest run

# Tipos e build
cd web && npx tsc --noEmit && npm run build

# Ponta a ponta de relatórios (local; PostgREST + proxy + Vite; requer JWT_SECRET de teste)
JWT_SECRET=<segredo-de-teste-local> scripts/e2e-relatorios-local-run.sh
```

### Roteiro de validação manual (projeto de homologação)

1. Como administrador, abra `/crm/painel`. Confira "Valor em aberto" e "Previsão ponderada" contra o funil.
2. Troque o período para "Últimos 7 dias" e confirme que os números mudam.
3. Em `/crm/relatorios`, aba Vendas, agrupe por etapa e depois por responsável.
4. Clique em "Exportar CSV", abra o arquivo no Excel e confira o cabeçalho e os acentos.
5. Em "Administração", na auditoria, confirme que aparece `report.exported` com só a quantidade de linhas.
6. Entre como vendedor: `/crm/relatorios` mostra "Sem permissão"; o painel mostra só as próprias vendas.
7. Entre como suporte: o painel mostra os chamados e "Sem permissão" para o funil.
8. Em 390 px, abra `/crm/painel` e `/crm/relatorios` e confira que não há rolagem horizontal.

### Limitações desta etapa

- **Exportação só em CSV.** Não há PDF nem agendamento de envio.
- **Sem comparação entre períodos** e sem metas.
- **Auditoria de exportação** registra só nome e quantidade de linhas. Quem exportou está no registro
  (`actor_id`), mas o conteúdo exportado não é guardado.
- **Aviso de build**: o Vite emite aviso de tamanho de bloco (não bloqueante). Não foi tratado nesta etapa.
- **Volume**: as consultas não foram medidas com grandes volumes. A tela limita as tabelas por responsável
  e etapa, não há paginação nos relatórios.
- **Funções `*_core` executáveis por `authenticated`**: são necessárias porque as funções públicas são
  `SECURITY INVOKER`. Chamadas diretas continuam sob RLS, mas não verificam a permissão do módulo `reports`.
  A verificação de módulo fica nas funções públicas.

## Etapa 09 — Segurança, LGPD e auditoria

Entrega desta etapa: revisão de RLS, RBAC, funções `SECURITY DEFINER` e grants; trilha de auditoria
consultável e exportável; direitos do titular (exportação, exclusão lógica e anonimização) com registro;
consentimento e base legal por contato; retenção e expurgo configuráveis; controle de inatividade da
sessão, política de senha e cabeçalhos de segurança no que o frontend controla.

### Migrations (aplicar sobre 100–1070, uma única vez)

- `20261212001080_seguranca_grants_auditoria.sql`:
  - **Grants:** revoga `EXECUTE` de `PUBLIC` e `anon` em todas as funções de `public`, exceto `api_v1_*`
    (API pública com `x-api-key`). `authenticated` e `service_role` recebem de volta **exatamente** o que
    já tinham antes (o loop registra o privilégio antes de revogar). Sem isso, `authenticated` perderia
    helpers usados em checks, como `valid_tags`.
  - **Política RESTRICTIVE em `audit_logs`** (`audit_logs_titular_admin`): eventos `lgpd.*`,
    `contact.consent*`, `privacy.*` e `retention.*` só aparecem para administradores. As políticas por
    entidade existentes (contatos, empresas etc.) liberam a linha a quem vê o registro; a restrictive se
    soma (AND) a elas, sem alterá-las.
  - `audit_search` (`SECURITY INVOKER`, paginação, filtros de período, ação, entidade e responsável; exige
    `administration.admin`), `audit_actions` e `register_privacy_export` (`SECURITY DEFINER` com guarda
    interna; grava só o tipo e a quantidade).
- `20261212001090_lgpd_titular_consentimento.sql`:
  - Colunas `deleted_at` e `anonymized_at` em `contacts` (sem grant de escrita para o cliente).
  - `contact_consents` (uma linha por contato e finalidade: `comercial`, `marketing`, `atendimento`; base
    legal `consentimento`, `execucao_contrato`, `legitimo_interesse`, `obrigacao_legal`; origem).
  - `lgpd_requests`: registro de cada ato (exportação, exclusão lógica, anonimização), com justificativa
    de 10 a 500 caracteres e contagens.
  - Funções: `record_contact_consent`, `lgpd_export_contact`, `lgpd_delete_contact`,
    `lgpd_anonymize_contact`. A guarda `lgpd_guard` exige administrador, justificativa, contato do próprio
    tenant e, quando aplicável, contato ainda não anonimizado. `lgpd_guard` não é executável pelo cliente.
  - Trigger de conversas: a identificação da conversa continua protegida; há uma exceção **somente** para
    a troca de telefone feita dentro de `lgpd_anonymize_contact`, controlada por uma variável de transação
    que a própria função encerra antes de retornar.
- `20261212001100_retencao_expurgo.sql`:
  - `retention_policies` (prazo de 30 a 3650 dias para `mensagens_whatsapp` e `uso_api`).
  - `set_retention_policy` e `run_retention` (`SECURITY DEFINER`, exigem administrador). O expurgo troca
    o texto das mensagens antigas por `[expurgada por retenção]` e apaga registros de uso da API antigos.
    **A auditoria não entra no expurgo**: é imutável por trigger e por desenho.

Arquivo único para o SQL Editor: `08_crm_etapa09_incremental.sql` (entre `begin;` e `commit;`).

### Rotas e menu (somente administrador)

| Rota | Função |
|---|---|
| `/crm/auditoria` | Trilha com filtros (período, ação, entidade, responsável), paginação e exportação CSV |
| `/crm/privacidade` | Localizar titular; consentimentos; exportar JSON, excluir logicamente ou anonimizar, com justificativa; histórico de atos; retenção e expurgo |

Os itens "Auditoria" e "Privacidade (LGPD)" aparecem só para `administration.admin`. Quem não tem a
permissão vê "Sem permissão" na rota direta.

### Regras de segurança implementadas

- Auditoria: grava nomes de campos e contagens. Não grava valores anteriores ou novos, e-mail, telefone,
  token, senha, segredo ou texto de mensagem. A exportação CSV traz o mesmo conteúdo da tela.
- Direitos do titular exigem administrador do próprio tenant. Vendedora, gestor, leitura, suporte e
  marketing não exportam, excluem, anonimizam nem registram consentimento de contato que não seja seu.
- Anonimização: remove nome, sobrenome, e-mail, telefone, WhatsApp, cargo, departamento, anotações e
  etiquetas; marca o contato como inativo; troca o texto das mensagens e o telefone das conversas.
  Contato anonimizado não aceita novos registros. A exclusão lógica não apaga a linha.
- **Limitação conhecida:** texto livre de chamados, oportunidades e tarefas **não** é tratado
  automaticamente. A exportação os inclui para revisão do encarregado.
- Políticas de senha (frontend, `validatePassword`): mínimo de 8 caracteres, máximo de 72, letras e
  números, e recusa de senha que contenha a parte inicial do e-mail. O Auth do Supabase aplica o mínimo
  de 8 caracteres no servidor; o restante é controlado pelo frontend.
- Sessão: encerramento automático após 30 minutos sem atividade (`useIdleSignOut`), com aviso na tela de
  entrada. A expiração do token é configurada no projeto Supabase (JWT expiry).
- Cabeçalhos: Content-Security-Policy aplicada no build (`<meta>` gerado pelo plugin do Vite; não vale no
  servidor de desenvolvimento). `web/public/_headers` traz a CSP completa, `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` e HSTS, para hospedagens que
  leem esse arquivo (Netlify e Cloudflare Pages). `frame-ancestors` e HSTS só funcionam como cabeçalho HTTP.
- `anon` não executa nenhuma função de `public` fora da API v1. Nenhuma tabela pública está sem RLS.

### Revisão de segurança (resultado)

| Verificação | Resultado |
|---|---|
| Tabelas públicas sem RLS | 0 |
| Funções `SECURITY DEFINER` sem `search_path` fixo | 0 |
| Funções executáveis por `anon` fora de `api_v1_*` | 0 (antes: 36) |
| Privilégios de tabela para `anon` | 0 |
| Políticas com `using (true)` | 2, ambas de catálogo (`roles`, `role_permissions`), somente leitura |
| Escrita direta pelo cliente em `contact_consents`, `lgpd_requests`, `retention_policies` | negada |
| Alteração ou exclusão de `audit_logs` pelo cliente | negada (grant e trigger) |

### Testes desta etapa

```bash
# Banco: aplica todas as migrations e roda pgTAP (inclui 09_seguranca_lgpd.sql: 79 testes)
DATABASE_URL=postgresql://postgres@localhost:5432/postgres ./scripts/test-db.sh --local
# Unitários do frontend (inclui validação de senha, auditoria, LGPD e controle de sessão)
cd web && npm test
# Tipos e build de produção
cd web && npx tsc --noEmit && npm run build
# Ponta a ponta de segurança, LGPD e auditoria (local, PostgREST + proxy + Vite; requer JWT_SECRET de teste)
JWT_SECRET=... ./scripts/e2e-seguranca-local-run.sh
# Cabeçalhos e CSP no build de produção (requer vite build + vite preview em 4173)
PREVIEW_URL=http://127.0.0.1:4173 node scripts/e2e-csp-local.cjs
```

Mutação de RLS (cada uma em transação com rollback; banco restaurado depois, confirmado por consulta):

- `contact_consents_select` com `using (true)`: **3 falhas** detectadas.
- Remoção de `audit_logs_titular_admin`: **3 falhas** detectadas.
- `grant insert on contact_consents to authenticated`: **1 falha** detectada.
- `grant update on retention_policies to authenticated`: **1 falha** detectada.

### Correções feitas durante a validação

- **Revogação ampla quebrava checks**: a primeira versão de `080` revogava `PUBLIC` e tirava de `authenticated`
  o EXECUTE de funções como `valid_tags`. Três suítes de banco (04, 05 e 06) falharam. Corrigido com o
  registro do privilégio anterior e sua devolução exata.
- **Eventos LGPD visíveis a quem via a contato**: a política de cadastros liberava a auditoria de contatos a
  qualquer usuário com acesso ao contato, incluindo anonimização e consentimento. Corrigido com a política
  RESTRICTIVE, sem alterar as políticas existentes.
- **Exceção do trigger válida até o fim da transação**: a troca de telefone na anonimização deixava o
  flag ligado depois da função. Agora a função o encerra antes de retornar.
- **Testes com premissas erradas**: falta de contexto de usuário em dois blocos, contagem de plano e
  asserções que assumiam zero linhas quando já havia registros. Corrigidos na suíte, não no código.
- **Consentimento de segunda contato sem fixture**: a asserção de isolamento passava mesmo com a política
  aberta. Adicionado registro para a segunda contato; a mutação passou a ser detectada.

### Limitações desta etapa

- **Texto livre não é anonimizado** em chamados, oportunidades e tarefas (ver acima).
- **Retenção cobre só mensagens do WhatsApp e uso da API.** Entregas de webhook e demais registros
  operacionais não são expurgados pela retenção.
- **Prazo de inatividade é fixo** (30 minutos) e não é configurável por conta.
- **CSP sem `unsafe-inline` para estilos.** Estilos aplicados pelo React (propriedade `style`) passam; um
  atributo `style` escrito como HTML bruto seria bloqueado. Verificado no build de produção pelo E2E de CSP.
- **HSTS, `frame-ancestors` e `Permissions-Policy` dependem da hospedagem** que lê `_headers`. Não foram
  testados em um host real.
- **Expurgo manual**: o botão executa o expurgo na hora. Não há agendamento (depende do provedor de
  agendamento escolhido na etapa de automações e infraestrutura).
- **Exportação de auditoria limitada a 1000 linhas** por ato; a tela avisa quando houver corte.
- **Edge Functions e projeto hospedado** continuam não validados por esta etapa, como nas anteriores.

### Validação manual (projeto de homologação, depois da aplicação do SQL)

1. Como administrador: abrir `/crm/auditoria`, filtrar por ação, exportar CSV e confirmar que não há
   e-mail, telefone nem texto de mensagem no arquivo.
2. Como vendedora: confirmar que "Auditoria" e "Privacidade (LGPD)" não aparecem no menu e que a rota
   direta mostra "Sem permissão".
3. Em `/crm/privacidade`, localizar um contato de teste, registrar um consentimento e conferir a tabela.
4. Exportar os dados com justificativa curta (deve bloquear) e com justificativa válida (deve baixar JSON).
5. Anonimizar o contato de teste e confirmar o resumo. Tentar registrar consentimento nele (deve sumir o
   formulário). Conferir na auditoria que só aparecem contagens.
6. Definir retenção de 90 dias, tentar 10 (deve recusar) e executar o expurgo.
7. No cadastro, testar as senhas: `12345678` (só números: deve recusar); `ana.silva2026` com o e-mail
   `ana.silva@exemplo.com` (contém a parte inicial do e-mail: deve recusar); `Forte2026x` (deve aceitar).
8. Ficar 30 minutos sem interação: a sessão deve encerrar e a tela de entrada mostrar o aviso.
9. Confirmar os cabeçalhos da resposta no host real (`curl -I`) ou nas ferramentas do navegador.

## Etapa 10 — Testes e qualidade

### O que foi entregue

- Suíte consolidada `scripts/test-all.sh` e documentação de como rodá-la (seção "Suíte completa").
- Testes de banco com asserções novas: visibilidade de contatos entre empresas (suíte 03) e remoção de
  vínculos governada pela policy (suíte 01).
- Mutações de RLS: 14, com verificação de restauração (`scripts/rls-mutations.sh`).
- Lint (`eslint` com typescript-eslint, react-hooks) e verificação de tipos sem erros.
- Testes unitários novos: contrato das chamadas RPC (`rpcContracts.test.ts`), rótulos e datas
  (`labels.test.ts`) e armazenamento do navegador (`storage.test.ts`).
- Acessibilidade automatizada com axe-core (WCAG 2.1 A e AA) e checagem de rolagem horizontal em 390,
  768 e 1280 px, nas telas públicas e nas 20 telas do aplicativo.

### Migrations

Nenhuma migration nova. `09_crm_etapa10_incremental.sql` contém só comentários e um `begin;`/`commit;`
vazio. Não altera o banco, e aplicá-lo não tem efeito.

### Cobertura dos fluxos críticos

| Fluxo | Onde é verificado |
|---|---|
| Autenticação (login, cadastro, senha, sessão e inatividade) | unitários `validation`, `session`; ponta a ponta fundação (29) |
| Convites (criação, aceite único, expiração) | pgTAP `02_invitations_guards` (24); ponta a ponta fundação |
| Isolamento entre empresas | pgTAP 01, 03 a 09 com dois tenants; mutações de RLS; ponta a ponta segurança (40) |
| Permissões por papel (admin, gestor, vendedor, marketing, suporte, leitura) | pgTAP 01 e 04 a 09; `rbac.test.ts`; ponta a ponta de cada módulo |
| Funil e oportunidades | pgTAP 04 (69); `funnel`, `funnelMath`; ponta a ponta funil (63) |
| Suporte | pgTAP 05 (112); `tickets`; ponta a ponta suporte (39) |
| WhatsApp (webhook, idempotência, conversas) | pgTAP 05; `webhookCore`, `conversations`; ponta a ponta suporte |
| Automações e tarefas | pgTAP 06 (108); `flows`, `tasks`; ponta a ponta tarefas (41) |
| Integrações (chaves, webhooks, assinatura, entrada) | pgTAP 07 (127); `integrations`, `integrationsCore`; ponta a ponta integrações (52) |
| Relatórios e exportação | pgTAP 08 (88); `reports`; ponta a ponta relatórios (44) |
| LGPD e auditoria | pgTAP 09 (79); `audit`, `lgpd`; ponta a ponta segurança (40) |
| Acessibilidade e responsividade | varredura axe em 69 telas (3 larguras) |

### Números desta rodada (`scripts/test-all.sh`, uma execução)

| Etapa | Resultado |
|---|---|
| Tipos (`tsc --noEmit`) | código 0 |
| Lint (`eslint .`) | código 0, 0 problemas |
| Unitários (`vitest run --coverage`) | 197 de 197 em 20 arquivos; cobertura de linhas 52,34% (1229 de 2348), ramos 87,57% |
| Build de produção | código 0 |
| pgTAP (9 suítes) | 726 ok, 0 not ok |
| Mutações de RLS | 14 de 14 detectadas e restauradas |
| Ponta a ponta | fundação 29/29, cadastros 55/55, funil 63/63, suporte 39/39, tarefas 41/41, integrações 52/52, relatórios 44/44, segurança 40/40 |
| Acessibilidade e responsividade | 4/4 verificações; 69 telas; 0 violações axe; 0 telas com rolagem horizontal |
| CSP (checagem separada) | 2/2 |

A cobertura de linhas é baixa porque os módulos de I/O (chamadas ao Supabase em `companies.ts`,
`contacts.ts`, `users.ts` e outros) são cobertos pelos ponta a ponta, não pelos unitários.

### Defeitos encontrados nesta etapa e correções com prova

- **Duas mutações de RLS não detectadas.** Em `contacts_select` aberta, a suíte 03 não provava a
  visibilidade entre empresas. Acrescentadas 3 asserções (admin A, vendedor A e admin B). A mutação de
  "grant delete em memberships" era inválida: o grant já existe na migration base 200, de forma
  intencional, porque a tela de usuários remove vínculos direto. Foi trocada pela mutação que afrouxa a
  policy `memberships_delete`, com 2 asserções na suíte 01. Resultado: 14 de 14.
- **Banco de teste não recriava** quando havia um PostgREST de execução anterior conectado. `test-db.sh`
  agora encerra essas sessões antes do `drop database`.
- **Erros de lint reais:** literal de BOM em `csvWithBom` (trocado por `\uFEFF`); efeitos com
  dependências de objeto que mudavam a cada render, em `DashboardPage`, `ReportsPage`, `AuditPage` e
  `PrivacyPage`; três diretivas `eslint-disable` sem efeito.
- **Rolagem horizontal no tablet (768 px):** o filtro de datas de previsão em oportunidades ocupava
  923 px. Corrigido em `.field-pair` (`app.css`) com quebra de linha. A varredura passou a provar isso.
- **Contrato de RPC:** `rpcContracts.test.ts` confere, contra as migrations, cada chamada `db.rpc` do
  frontend. Mutação de teste: renomear um parâmetro (`p_report` para `p_relatorio`) fez 2 testes falharem.
- **Vulnerabilidades de produção:** `react-router-dom` 6.28.0 foi atualizado para 7.18.5, e
  `@supabase/auth-js` foi fixado em 2.70.0 por `overrides`. `npm audit --omit=dev` passou a 0. A versão
  7.18.8 foi descartada por ter sido publicada na mesma data, em violação da regra de duas semanas.

### Dependências e pendências de qualidade

- `npm audit` completo (inclui ferramentas de desenvolvimento): 16 avisos, 12 moderados e 4 críticos,
  todos em `vite`, `vitest`, `@vitest/coverage-v8`, `tinypool`, `vite-node`, `@vitest/mocker`, `esbuild`
  e `typescript-eslint`. Não afetam a aplicação em produção. As versões de correção pedidas pelo
  `npm audit` são **majores** (`vite` 8, `vitest` 5), e não foram aplicadas nesta etapa.
- Foram aplicados os patches disponíveis na mesma linha: `vite` 5.4.21 e `vitest` / `@vitest/coverage-v8`
  2.1.9. Eles não zeram o alerta, porque a faixa vulnerável cobre toda a linha.
- `typescript-eslint` 8.76.0 corrige os avisos moderados, mas foi publicada em 2026-12-14. Pela regra das
  duas semanas, só pode ser usada a partir de 2026-12-28. Não foi usada.
- **Decisão pendente:** migrar `vite` para 8 e `vitest` para 5, e `typescript-eslint` para 8.76.0 depois de
  28/12/2026. Isso exige nova rodada completa da suíte.

### Limitações desta etapa

- Nada foi testado contra o projeto hospedado `crm-independente`, que segue sem aplicação desta etapa.
- Edge Functions de webhook não foram implantadas nem exercitadas em HTTP real.
- Nenhum provedor de WhatsApp ou de integração está ativo; os testes usam o núcleo com entradas assinadas
  localmente.
- Navegadores: só Chromium, em viewports de 390, 768 e 1280 px. Sem Safari nem Firefox e sem aparelhos reais.
- Acessibilidade: axe cobre apenas as regras que pode checar automaticamente. Leitor de tela e
  navegação por teclado completa não foram verificados manualmente.
- Carga: não há teste de volume.

## Etapa 11 — Implantação

Roteiro completo, reproduzível do zero (banco, Auth, variáveis por nome, publicação, Edge Functions,
agendamento, checklists, rollback, monitoramento e limites): **[docs/implantacao.md](docs/implantacao.md)**.

### Nota de correção sobre a publicação

Uma versão anterior desta seção afirmava que o site publicado estava em branco. Essa afirmação foi feita a
partir do build local, sem verificar o site no ar. O site publicado já carregava com as correções de base e
roteador, e a recarga de rota profunda foi conferida no ar sem 404. A correção de caminho foi feita na origem
(`vite.config.ts`, `main.tsx`, `config.ts`) e está no código.

### O que foi entregue

- **Caminho de publicação na origem:** `vite.config.ts` define `PRODUCTION_BASE_PATH = '/crm-independente/'`
  no build e no preview (desenvolvimento e testes locais continuam na raiz). `main.tsx` usa o mesmo caminho
  como `basename` do roteador.
- **Links de e-mail e de convite** (confirmação de cadastro, redefinição de senha e convite) são montados
  com `appUrl()` em `src/lib/config.ts`, que inclui o caminho de publicação. Antes, usavam só a origem.
- **Rotas profundas no GitHub Pages:** `404.html` é copiado da casca do aplicativo no build, e
  `public/.nojekyll` impede o processamento Jekyll.
- **Dispatcher de webhooks protegido:** `webhook-dispatcher` exige o cabeçalho `x-dispatch-token` com o
  segredo `DISPATCH_TOKEN` (comparação em tempo constante). Antes, qualquer POST acionava a entrega. A chave
  `anon` pública não autoriza o disparo.
- **Agendamento documentado** (pg_cron + pg_net + Vault), sem valores no repositório e sem migration.
- **Testes novos:** publicação simulada (7 verificações), CSP no caminho de produção (2), URLs de e-mail e
  convite (4 unitários) e autorização do dispatcher (6 unitários).

### Defeitos encontrados e corrigidos

1. **Caminho de publicação na origem.** Reproduzido no build local antes da correção: 2 de 7 verificações
   passavam, com `/assets/index-*.js` e `.css` respondendo 404 quando o site é servido em `/crm-independente/`.
   Causa: `vite.config.ts` sem `base` e `BrowserRouter` sem `basename`. Após a correção: 7 de 7 no build local.
2. **Links de e-mail e de convite sem o caminho de publicação.** Ao clicar, o usuário cairia na raiz do domínio.
   Corrigido com `appUrl()`, coberto por testes de `buildAppUrl`.
3. **Recarga de rota profunda daria 404.** Corrigido com `404.html` no build.
4. **Dispatcher sem autenticação do chamador.** Corrigido com `DISPATCH_TOKEN` e testes de autorização.
5. **Checagem instável no funil (visto 1 vez em 2 rodadas).** A verificação do badge "Ganha" lia a tela
   antes do recarregamento dos dados. O teste agora aguarda o badge atualizado. Repetido 3 vezes seguidas:
   63/63 em todas. O aviso de sucesso ainda aparece antes do recarregamento (`setNotice` antes de
   `await load(true)`); isso não está errado, mas vale ajustar numa etapa futura.

### Cabeçalhos HTTP: o que realmente vale

- O arquivo `web/public/_headers` **não é aplicado pelo GitHub Pages** (a documentação consultada não
  descreve esse recurso). Está no pacote por compatibilidade com outras hospedagens, mas não é a proteção
  ativa.
- A proteção ativa é a **CSP em `<meta>`**, gerada no build. Ela não cobre `frame-ancestors` (o navegador
  ignora essa diretiva em `<meta>`), então **proteção contra clickjacking não está ativa** no GitHub Pages.
- Verifique o que é realmente entregue com `curl -sI https://dcrmacedo.github.io/crm-independente/`.

### Limites e custos (confirmados na documentação consultada, em 2026-12-18)

- Supabase (plano gratuito): banco 500 MB, armazenamento 1 GB, egress 5 GB, 50.000 MAU, 500.000
  invocações de Edge Functions.
- GitHub Pages: site até 1 GB; soft limit de 100 GB de banda por mês e de 10 builds por hora (não se aplica a
  workflow personalizado); tempo de deploy de 10 minutos.
- **Não confirmados** (verificar no painel): backups diários no plano gratuito e a regra de pausa de projetos
  gratuitos por inatividade. Por isso a exportação do passo 9 do runbook é obrigatória antes de mudanças com dados.

### Números desta rodada (`scripts/test-all.sh`, uma execução)

| Etapa | Resultado |
|---|---|
| Tipos (`tsc --noEmit`) | código 0 |
| Lint (`eslint .`) | código 0 |
| Unitários (`vitest run --coverage`) | 207 de 207 em 21 arquivos; linhas 52,61% (1239 de 2355) |
| Build de produção | código 0 |
| pgTAP (9 suítes) | 726 ok, 0 not ok |
| Mutações de RLS | 14 de 14 detectadas e restauradas |
| Ponta a ponta | fundação 29, cadastros 55, funil 63, suporte 39, tarefas 41, integrações 52, relatórios 44, segurança 40 (363 verificações, 0 falhas) |
| Acessibilidade e responsividade | 4 verificações; 69 telas; 0 violações axe; 0 telas com rolagem horizontal |
| Publicação simulada (/crm-independente/) | 7 de 7 |
| CSP do build de produção | 2 de 2 |
| Auditoria de dependências de produção (`npm audit --omit=dev`) | 0 vulnerabilidades |

Migrations nesta etapa: nenhuma. `10_crm_etapa11_incremental.sql` tem só comentários entre `begin;` e `commit;`.

### Não validado nesta etapa

- **Nada foi aplicado no projeto Supabase hospedado.** Nenhuma Edge Function foi implantada e nenhum
  agendamento foi criado. Tudo foi testado localmente.
- **Publicação real** não foi executada: o teste simula o GitHub Pages em localhost.
- **Cabeçalhos entregues pelo host** não foram verificados em produção (ver a seção acima).
- **Dispatcher:** a autorização foi testada em unitário, não por HTTP real contra a função implantada.
- **Monitoramento:** sem alertas automáticos. Depende de decisão de provedor de notificação.
- **Dependências de desenvolvimento:** `npm audit` completo continua com 16 avisos, todos em ferramentas de
  build e de teste (inalterado nesta etapa; a correção exige versões principais, decisão pendente desde a
  Etapa 10).
- **WhatsApp:** o provedor continua sem decisão; `whatsapp-webhook` não foi implantado.

## Etapa 12 — Homologação e evolução

Documentos desta etapa:

- **[docs/homologacao.md](docs/homologacao.md):** critérios de aceite de todos os módulos (autenticação,
  empresas, contatos, funil, suporte, conversas e WhatsApp, tarefas, automações, integrações, painel e
  relatórios, auditoria e LGPD, usuários e configurações, transversal), cada um com a prova e o status.
- **[docs/pendencias-e-evolucao.md](docs/pendencias-e-evolucao.md):** pendências e decisões abertas, com
  recomendação e esforço estimado, e o plano de evolução priorizado em blocos.

### O que a homologação encontrou e corrigiu

Cinco defeitos, cada um com teste que falhava antes da correção:

1. **Número de 11 dígitos que começa com 0** (prefixo de tronco) recebia +55. Corrigido na migration 1110.
2. **Número internacional digitado com "+"** perdia o código do país no formulário e era gravado como
   brasileiro. Corrigido: o "+" é preservado no formulário e no banco.
3. **Restrição de `contacts.whatsapp`** rejeitava o "+", então o contato não era salvo. Corrigido na migration 1110.
4. **Regra de senha** dizia recusar a "parte inicial do e-mail", mas só recusava o nome inteiro. Corrigido.
5. **Teste instável do funil** lia o badge antes do recarregamento. O roteiro agora aguarda o badge atualizado.

### Migration nova desta etapa

- `supabase/migrations/20261212001110_whatsapp_e164_correcoes.sql`: substitui a função `to_e164` (regras 1 e 2)
  e troca a restrição `contacts_whatsapp_check` por uma que aceita "+" opcional. Não altera tabelas com dados,
  policies, grants nem as funções que usam `to_e164`. Está em `11_crm_etapa12_incremental.sql`.

### Testes novos

- `supabase/tests/10_homologacao_regras.sql` (12 asserções): regras de `to_e164`.
- `scripts/e2e-homologacao-local.cjs` (13 verificações): edição de empresa e de contato salvando, telefone
  com "+" e com máscara, senha recusada no cadastro, redefinição e configurações renderizando.
- Unitários: `validators.test.ts` (3, normalização do WhatsApp), `conversations.test.ts` (regras do
  envio), `validation.test.ts` (3, senha e e-mail), e a checagem de publicação e CSP de etapas anteriores.

### Números desta rodada (`scripts/test-all.sh`, uma execução, todas as etapas passaram)

| Etapa | Resultado |
|---|---|
| Tipos (`tsc --noEmit`) e lint (`eslint .`) | código 0 e 0 problemas |
| Unitários (`vitest run --coverage`) | 213 de 213, em 21 arquivos; linhas 52,81% (1249 de 2365) |
| Build de produção | código 0 |
| pgTAP (10 suítes) | 738 ok, 0 not ok (fundação 44, convites 24, cadastros 75, funil 69, suporte/WhatsApp 112, tarefas/automações 108, integrações 127, relatórios 88, segurança/LGPD 79, regras de telefone 12) |
| Mutações de RLS | 14 de 14 detectadas e restauradas |
| Ponta a ponta | fundação 29, cadastros 55, funil 63, suporte 39, tarefas 41, integrações 52, relatórios 44, segurança 40, homologação 13 (376 verificações, 0 falhas) |
| Acessibilidade e responsividade | 4 verificações; 69 telas; 0 violações axe; 0 telas com rolagem horizontal |
| Publicação simulada (`/crm-independente/`) | 7 de 7 |
| CSP do build de produção | 2 de 2 |
| `npm audit --omit=dev` (produção) | 0 vulnerabilidades |
| `npm audit` completo (inclui desenvolvimento) | 16 avisos, inalterados (decisão D-5) |

### Não validado nesta etapa

- **Login real, confirmação de e-mail, redefinição de senha por e-mail e logout:** exigem o GoTrue real do
  projeto hospedado (checklist do `docs/implantacao.md`, seção 7). Não foram executados nesta etapa.
- **Edge Functions e agendamento:** não implantados. O dispatcher foi testado só em unitário.
- **WhatsApp com provedor real:** não há provedor (decisão D-1).
- **Lembretes enviados por canal:** não implementados (decisão D-3).
- **Volume:** não medido (P2-2).
- **Leitor de tela:** axe foi executado; a verificação com leitor de tela é manual (P2-5).

## Limitações conhecidas (desta fatia)

- **MFA não implementado.** A spec pede MFA opcional/obrigatório; fica para uma fatia seguinte.
- **Convites não são enviados por e-mail pelo sistema.** O administrador copia o link exibido e envia
  pelo canal que preferir.
- **Membros são identificados pelo nome do perfil.** O e-mail fica apenas em `auth.users`, que não é
  exposto ao cliente.
- **Fluxos autenticados validados apenas contra PostgREST local** (não contra um projeto Supabase hospedado).

## Status de verificação

| Item | Situação |
|---|---|
| Migrations aplicam em Postgres 16 limpo | verificado |
| Testes pgTAP (738 testes: fundação 44, convites 24, cadastros 75, funil 69, suporte/WhatsApp 112, tarefas/automações 108, integrações 127, relatórios 88, segurança/LGPD/auditoria 79, regras de telefone 12) | 738/738 |
| Mutação na regra de escopo é detectada pelos testes | verificado |
| Mutações de RLS (14 mutações, banco recriado a cada uma, restauração conferida) | verificado: 14/14 |
| Suíte completa (`scripts/test-all.sh`): tipos, lint, unitários, build, pgTAP, mutações, 8 ponta a ponta, acessibilidade | verificado: todas as etapas passaram |
| Auditoria de dependências de produção (`npm audit --omit=dev`) | verificado: 0 vulnerabilidades |
| Testes unitários do frontend (213, em 21 arquivos) | 213/213 |
| Build de produção e verificação de tipos | passando |
| Telas de login em desktop e celular (sem overflow horizontal, sem erros de console) | verificado |
| Fluxos autenticados (empresas, administração, convites, aceite, equipes, auditoria, mobile) contra PostgREST local | verificado: 29/29 |
| Suporte e WhatsApp (UI e API, dois tenants, quatro papéis, 390 px) contra PostgREST local | verificado: 39/39 |
| Tarefas e automações (UI e API, dois tenants, quatro papéis, 390 px) contra PostgREST local | verificado: 41/41 |
| Integrações e API pública (UI e API, chaves, webhooks, entrada, dois tenants, 390 px) contra PostgREST local | verificado: 52/52 |
| Relatórios e dashboard (números da tela iguais ao banco por papel, exportação auditada, 390 px) contra PostgREST local | verificado: 44/44 |
| Regressão: fundação 29/29, cadastros 55/55, funil 63/63, suporte 39/39, tarefas 41/41, integrações 52/52, relatórios 44/44 | verificado |
| Segurança, LGPD e auditoria (UI e API, dois tenants, quatro papéis, 390 px, sem erros de console) contra PostgREST local | verificado: 40/40 |
| CSP e cabeçalhos no build de produção (`vite preview` em /crm-independente/, sem violação de script-src ou style-src) | verificado: 2/2 |
| Publicação simulada do GitHub Pages em /crm-independente/ (assets, rota direta, recarga, 404, sem erros) | verificado: 7/7 |
| Bundle `08_crm_etapa09_incremental.sql` aplicado em base limpa 100–1070 e suíte 09 executada sobre ele | verificado: 79/79 |
| Mutação de RLS em suporte e conversas detectada | verificado: 5 falhas |
| Mutação de RLS em tarefas e fluxos detectada | verificado: 3 falhas |
| Mutação de RLS em integrações (`webhook_endpoints` sem `has_permission`; `api_keys` com `using (true)`) | verificado: 1 e 2 falhas, restaurado |
| Mutação de RLS em segurança/LGPD: `contact_consents` com `using (true)`; remoção da política RESTRICTIVE de auditoria; `insert` direto em consentimentos; `update` direto em retenção | verificado: 3, 3, 1 e 1 falhas, restaurado |
| Mutação em relatórios: guarda de permissão removida de `report_sales`; `opportunities_select` com `using (true)` | verificado: 6 e 8 falhas, restaurado |
| Edge Functions de webhook (saída e entrada) implantadas e exercitadas em HTTP real | **não verificado** |
| Relatórios com volume grande (milhares de oportunidades) | **não verificado** |
| Projeto Supabase hospedado (GoTrue real, e-mails de confirmação, MFA) | **não verificado** |

Os fluxos autenticados dependem de PostgREST/GoTrue. Não foi possível executá-los neste ambiente.
Antes de publicar, rode a verificação manual listada abaixo em um projeto de homologação.

### Correções feitas na validação ponta a ponta

- **Rota protegida recarregada redirecionava para /empresas**: o guarda de rota decidia antes de
  carregar os vínculos. Agora espera a primeira resposta de vínculos e de permissões.
- **Aceite de convite não concluía** quando o objeto de sessão mudava: o efeito cancelava a primeira
  chamada e a segunda não executava. Agora há uma única tentativa por visita.
- **Remoção de membro de equipe** só refletia após recarregar. O estado local é atualizado na confirmação.
- **Celular**: a regra que escondia "Trocar empresa" foi removida; no celular o botão continua disponível.

### Checklist manual de homologação

1. Criar conta, confirmar e-mail, criar empresa; confirmar que o criador é administrador.
2. Como administrador, gerar convite; copiar o link; aceitar com outro usuário com o mesmo e-mail.
3. Confirmar que o convidado aparece na lista e que o link não funciona uma segunda vez.
4. Logado como vendedor: o item "Administração" não aparece e a rota direta mostra "sem acesso".
5. Tentar rebaixar o último administrador pela tela: deve aparecer a mensagem da regra.
6. Abrir a empresa em outra conta sem vínculo: nenhum dado deve aparecer.
7. Verificar a tela de auditoria como administrador e confirmar que não há e-mail nem token nos registros.
8. Repetir os passos principais em um celular real (menu lateral, tabelas em blocos).
