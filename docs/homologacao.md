# Homologação e aceite (Etapa 12)

Este documento lista os critérios de aceite de todos os módulos, a prova de cada um e o resultado desta
rodada. Cada item tem um dos status abaixo. Nenhum item foi marcado como aprovado sem prova.

| Status | Significado |
|---|---|
| **AUTOMÁTICO: passou** | Verificado por um roteiro ou suíte, e a rodada final passou. |
| **PARCIAL** | Parte do critério tem prova automática; o resto depende de verificação manual. |
| **MANUAL** | Não há prova automática neste ambiente. Depende do projeto hospedado, de e-mail real ou de tela real. |
| **NÃO IMPLEMENTADO** | Está fora do que foi construído até aqui (ver a seção de pendências). |
| **DECISÃO PENDENTE** | Depende de uma decisão do David, listada na seção de pendências. |

Provas usadas: **pgTAP** (suítes em `supabase/tests`), **unitários** (Vitest, em `web/src`),
**ponta a ponta** (roteiros em `scripts/e2e-*-local.cjs`, com PostgREST e Chromium locais),
**mutação de RLS** (`scripts/rls-mutations.sh`), **acessibilidade e responsividade** (`scripts/e2e-a11y-local.cjs`).

---

## 1. Autenticação e acesso

| ID | Critério de aceite | Prova | Status |
|---|---|---|---|
| A1 | Cadastro recusa senha curta, sem letra e número, acima de 72 caracteres ou com a parte inicial do e-mail. | Ponta a ponta "homologação: lacunas" (senha curta; senha com parte do e-mail); unitários `validation.test.ts` (3 casos novos) | AUTOMÁTICO: passou |
| A2 | Login com conta confirmada entra no painel; senha errada mostra erro genérico. | Não há GoTrue real neste ambiente. | MANUAL |
| A3 | Confirmação de cadastro: o e-mail chega e o link abre o site publicado (caminho `/crm-independente/`). | Link montado por `appUrl()` com teste unitário (`config.test.ts`). E-mail real: não validado. | PARCIAL |
| A4 | Redefinição de senha: o link abre `/redefinir-senha` e troca a senha. | Rota renderiza sem sessão (ponta a ponta "homologação"). Envio e troca reais dependem de e-mail. | PARCIAL |
| A5 | Sessão encerra após 30 minutos de inatividade, com aviso na tela de entrada. | Unitários `session.test.ts`. Não há ponta a ponta (levaria 30 minutos). | PARCIAL |
| A6 | Logout encerra a sessão e volta para a entrada. | Depende do GoTrue real. | MANUAL |
| A7 | Convite: gera link único, aceita uma vez, recusa e-mail divergente com mensagem genérica. | Ponta a ponta fundação (convite gera link; token não funciona de novo; e-mail divergente recusado). | AUTOMÁTICO: passou |
| A8 | Usuário sem vínculo não vê dados e é redirecionado para empresas. | Ponta a ponta fundação ("usuário sem vínculo não vê empresas"). | AUTOMÁTICO: passou |

## 2. Empresas

| ID | Critério de aceite | Prova | Status |
|---|---|---|---|
| E1 | Cadastrar com CNPJ válido; recusar CNPJ inválido antes de enviar; recusar duplicado no banco. | Ponta a ponta cadastros: "CNPJ com dígito errado é recusado", "CNPJ duplicado na conta é recusado pelo banco" | AUTOMÁTICO: passou |
| E2 | Editar e persistir no banco. | Ponta a ponta homologação: "edição de empresa persiste no banco" e "detalhe mostra o nome editado" | AUTOMÁTICO: passou |
| E3 | Pesquisar por nome, CNPJ ou e-mail; filtrar por situação; estado vazio claro. | Ponta a ponta cadastros: pesquisa por CNPJ, estado vazio, filtro por situação. Pesquisa por nome e e-mail sem verificação dedicada. | PARCIAL |
| E4 | Desativar exige confirmação, mantém histórico e não apaga fisicamente. | Ponta a ponta cadastros: "desativar exige confirmação", "exclusão lógica", "histórico da empresa desativada" | AUTOMÁTICO: passou |
| E5 | Vendedor vê só as próprias empresas; gestor vê a equipe; leitura não cria. | Ponta a ponta cadastros (escopos) e API | AUTOMÁTICO: passou |

## 3. Contatos

| ID | Critério de aceite | Prova | Status |
|---|---|---|---|
| C1 | Contato sem empresa é permitido; contato com empresa vinculada aparece no detalhe. | Ponta a ponta cadastros ("contato cadastrado com empresa vinculada"); pgTAP 03 | AUTOMÁTICO: passou |
| C2 | Editar e persistir no banco. | Ponta a ponta homologação: "edição de contato persiste no banco" | AUTOMÁTICO: passou |
| C3 | Pesquisar por nome, e-mail ou telefone; filtrar por tag. | Ponta a ponta cadastros: pesquisa por telefone, filtro por tag. Pesquisa por e-mail sem verificação dedicada. | PARCIAL |
| C4 | E-mail duplicado na conta é recusado com mensagem clara. | Ponta a ponta cadastros: "e-mail duplicado na conta é recusado com mensagem clara" | AUTOMÁTICO: passou |
| C5 | WhatsApp: número brasileiro sem DDI recebe +55; número com "+" mantém o código do país. | Ponta a ponta homologação (WhatsApp internacional com "+" e brasileiro com máscara); pgTAP 10 (12 casos de `to_e164`); unitários `validators.test.ts` e `conversations.test.ts`. **Defeitos corrigidos nesta etapa, ver seção 9.** | AUTOMÁTICO: passou |
| C6 | Tags normalizadas em kebab-case; duplicidade de telefone e WhatsApp por critério configurável. | Ponta a ponta cadastros ("tags normalizadas para kebab-case"). Critérios de duplicidade: pgTAP 03. | AUTOMÁTICO: passou |
| C7 | Duplicidade concorrente (dois cadastros ao mesmo tempo com o mesmo e-mail). | Não testado. A checagem é por trigger, sem índice único. | NÃO IMPLEMENTADO (ver pendência P1-4) |

## 4. Funil e oportunidades

| ID | Critério de aceite | Prova | Status |
|---|---|---|---|
| F1 | Funil padrão por conta, com etapas ordenadas e probabilidade por etapa. | Ponta a ponta funil: "funil padrão criado no tenant A com 4 etapas ordenadas" | AUTOMÁTICO: passou |
| F2 | Criar oportunidade com valor, responsável e origem; arrastar e soltar (e seletor acessível) persiste; histórico de etapas. | Ponta a ponta funil (criação, arrastar, seletor, histórico) | AUTOMÁTICO: passou |
| F3 | Ganho e perda: perda exige motivo; reabrir devolve a probabilidade da etapa. | Ponta a ponta funil (ganho, perda sem motivo recusada, reabrir) | AUTOMÁTICO: passou |
| F4 | Desativar é lógico; DELETE físico é negado para usuários autenticados. | Ponta a ponta funil ("DELETE físico por authenticated é negado") | AUTOMÁTICO: passou |
| F5 | Só administrador configura funis; vendedor só vê as próprias oportunidades. | Ponta a ponta funil (escopos, configuração de funis) | AUTOMÁTICO: passou |
| F6 | Isolamento entre contas: oportunidade de outra conta não aparece nem por URL direta. | Ponta a ponta funil; pgTAP 04 | AUTOMÁTICO: passou |

## 5. Suporte (chamados)

| ID | Critério de aceite | Prova | Status |
|---|---|---|---|
| S1 | Abrir chamado ligado a empresa e contato; alterar situação; nota interna; histórico de alterações. | Ponta a ponta suporte (criação, situação, nota interna, histórico) | AUTOMÁTICO: passou |
| S2 | Nenhum DELETE físico de chamado pelo cliente. | Ponta a ponta suporte ("DELETE físico é recusado") | AUTOMÁTICO: passou |
| S3 | Permissões do gestor no suporte (hoje: vê e exclui; não cria nem edita). | Matriz de permissões atual. | DECISÃO PENDENTE (P1-1) |

## 6. Conversas e WhatsApp

| ID | Critério de aceite | Prova | Status |
|---|---|---|---|
| W1 | Conversa ligada a contato e empresa; mensagem recebida aparece na conversa. | Ponta a ponta suporte ("lista a conversa do WhatsApp", "vê a mensagem recebida"); pgTAP 05 | AUTOMÁTICO: passou |
| W2 | Resposta só dentro da janela de 24 horas; fora dela, bloqueada. | Ponta a ponta suporte ("janela de 24 horas aberta", "enfileira resposta dentro da janela") | AUTOMÁTICO: passou |
| W3 | Envio com idempotência por chave de envio (repetir não duplica). | Ponta a ponta suporte ("mesma client_key devolve a mesma mensagem") | AUTOMÁTICO: passou |
| W4 | Entrada de webhook do WhatsApp: assinatura verificada, idempotência por ID externo. | Núcleo com testes unitários (`webhookCore.test.ts`, 8) e pgTAP 05. Edge Function não implantada. | PARCIAL |
| W5 | Envio e recebimento com provedor real. | Nenhum provedor ativo. | NÃO IMPLEMENTADO (decisão de provedor, P0-1) |

## 7. Tarefas

| ID | Critério de aceite | Prova | Status |
|---|---|---|---|
| T1 | Criar, concluir, reabrir; visões de abertas e concluídas; prioridade. | Ponta a ponta tarefas | AUTOMÁTICO: passou |
| T2 | Vendedor só vê as próprias tarefas; leitura vê a conta e não altera. | Ponta a ponta tarefas (escopos, leitura, API) | AUTOMÁTICO: passou |
| T3 | Lembretes são gravados com a tarefa. | pgTAP 06 (lembretes). | AUTOMÁTICO: passou |
| T4 | Lembretes chegam ao usuário por canal (notificação, e-mail). | Não há canal de envio. | NÃO IMPLEMENTADO (decisão de canal, P2-1) |

## 8. Automações

| ID | Critério de aceite | Prova | Status |
|---|---|---|---|
| AU1 | Criar em rascunho, simular sem gravar, ativar; cópia nasce em rascunho. | Ponta a ponta tarefas (automações: criar, simulação, ativar, duplicar) | AUTOMÁTICO: passou |
| AU2 | Gatilho real cria tarefa com origem "automação" e registra a execução. | Ponta a ponta tarefas ("admin cria chamado urgente", "automação cria tarefa", "execução registrada") | AUTOMÁTICO: passou |
| AU3 | Editar fluxo com execuções cria nova versão; execuções antigas mantêm a versão de origem. | Ponta a ponta tarefas ("editar fluxo com execuções cria nova versão") | AUTOMÁTICO: passou |
| AU4 | Falha de ação é registrada e pode ser reenviada, com retry e backoff automáticos. | Falha é registrada. Não há fila com retry automático. | PARCIAL (P1-2) |

## 9. Integrações e API

| ID | Critério de aceite | Prova | Status |
|---|---|---|---|
| I1 | Chave de API: escopo obrigatório; exibida uma vez; revogável; limite de requisições. | Ponta a ponta integrações (exibição única, escopo ausente negado, limite de 2 por minuto, revogação) | AUTOMÁTICO: passou |
| I2 | API pública não expõe outras contas nem campos de observação. | Ponta a ponta integrações (API: tenant e campos) | AUTOMÁTICO: passou |
| I3 | Webhook de saída: assinatura HMAC, entrega, reenvio, desativação após falhas. | Ponta a ponta integrações (entregas, reenvio, desativação); unitários `integrationsCore.test.ts` | AUTOMÁTICO: passou |
| I4 | Entrega HTTP real a um endpoint externo. | Não executada: sem endpoint de teste nem Edge Function implantada. | MANUAL |
| I5 | Dispatcher só é acionado pelo agendador (exige `DISPATCH_TOKEN`). | Unitários (6 casos de autorização). Chamada HTTP contra a função implantada: não executada. | PARCIAL |
| I6 | Webhook de entrada: fonte inexistente responde 404; segredo da fonte não é legível pelo cliente; assinatura verificada. | Ponta a ponta integrações (entrada) | AUTOMÁTICO: passou |

## 10. Painel e relatórios

| ID | Critério de aceite | Prova | Status |
|---|---|---|---|
| R1 | Indicadores do painel (valor aberto, previsão ponderada, conversão) iguais aos do banco. | Ponta a ponta relatórios ("igual ao do banco" nos três indicadores) | AUTOMÁTICO: passou |
| R2 | Relatório de vendas só para quem tem o módulo; vendedor vê o próprio painel. | Ponta a ponta relatórios e pgTAP 08 | AUTOMÁTICO: passou |
| R3 | Exportação CSV com BOM, cabeçalho em português, sem títulos de negócio nem contatos; exportação registrada na auditoria, só com a quantidade de linhas. | Ponta a ponta relatórios (exportação e auditoria) | AUTOMÁTICO: passou |
| R4 | Relatórios com volume grande (milhares de oportunidades). | Não testado. | NÃO IMPLEMENTADO (não medido, P2-6) |

## 11. Auditoria, privacidade e LGPD

| ID | Critério de aceite | Prova | Status |
|---|---|---|---|
| L1 | Trilha de auditoria consultável com filtro por ação; CSV sem e-mail nem telefone. | Ponta a ponta segurança (tabela, filtro, CSV) | AUTOMÁTICO: passou |
| L2 | Auditoria nunca grava valores sensíveis (só nomes de campos). | Ponta a ponta cadastros, funil, integrações e segurança; unitários `audit.test.ts` | AUTOMÁTICO: passou |
| L3 | Exportação, consentimento, anonimização e retenção do titular funcionam e ficam registrados. | Ponta a ponta segurança (privacidade e retenção); pgTAP 09 (79) | AUTOMÁTICO: passou |
| L4 | Anonimização preserva o histórico e impede novo consentimento. | Ponta a ponta segurança ("anonimizado não aceita novo consentimento") | AUTOMÁTICO: passou |
| L5 | Vendedora e leitura não veem auditoria nem privacidade; administrador vê. | Ponta a ponta segurança (interface e banco). Gestor não verificado nesse ponto. | AUTOMÁTICO: passou |

## 12. Usuários, administração e configurações

| ID | Critério de aceite | Prova | Status |
|---|---|---|---|
| U1 | Listar membros, convidar, criar equipes e vincular membros. | Ponta a ponta fundação e cadastros (equipes, membros, convite) | AUTOMÁTICO: passou |
| U2 | Usuário comum não altera o próprio papel; o último administrador não pode ser rebaixado. | Ponta a ponta cadastros (API) e fundação | AUTOMÁTICO: passou |
| U3 | Perfil: e-mail é somente leitura; nome é editável. | Ponta a ponta cadastros ("e-mail do perfil é somente leitura") | AUTOMÁTICO: passou |
| U4 | Tela de configurações carrega para o administrador. | Ponta a ponta homologação (renderiza). Conteúdo da tela não verificado item a item. | PARCIAL |

## 13. Transversal: isolamento, segurança e publicação

| ID | Critério de aceite | Prova | Status |
|---|---|---|---|
| X1 | Nenhuma conta lê dados de outra (RLS em todas as tabelas de negócio). | pgTAP (738 asserções em 10 suítes) e mutações de RLS (14 de 14 detectadas e restauradas) | AUTOMÁTICO: passou |
| X2 | Sem rolagem horizontal em 390, 768 e 1280 px, em todas as telas. | Varredura de 69 telas (`e2e-a11y-local.cjs`) | AUTOMÁTICO: passou |
| X3 | Acessibilidade: nenhuma violação séria ou crítica (axe, WCAG 2.1 AA). | Varredura de 69 telas: 0 violações | AUTOMÁTICO: passou (leitor de tela não verificado) |
| X4 | Site publicado: rota direta, recarga de rota profunda e assets respondem. | Simulação do GitHub Pages em `/crm-independente/` (7 verificações) | AUTOMÁTICO: passou (simulado) |
| X5 | Site publicado no ar hoje: rotas e assets. | Verificado pelo David na publicação. Não repetido aqui. | MANUAL |
| X6 | Política de conteúdo (CSP) ativa no build de produção. | Checagem de CSP no build de produção (2 verificações) | AUTOMÁTICO: passou |
| X7 | Cabeçalhos HTTP do host (HSTS, `frame-ancestors`, `X-Frame-Options`). | `_headers` não é aplicado pelo GitHub Pages. Clickjacking não tem proteção ativa. | NÃO IMPLEMENTADO (P2-2) |
| X8 | Dependências de produção sem vulnerabilidades conhecidas. | `npm audit --omit=dev`: 0 vulnerabilidades | AUTOMÁTICO: passou |
| X9 | Dependências de desenvolvimento sem vulnerabilidades conhecidas. | `npm audit`: 16 avisos, todos em ferramentas de build e teste | DECISÃO PENDENTE (P2-3) |

---

## 14. Defeitos encontrados na homologação desta etapa

Cada defeito tem um teste que falhava antes da correção e passa depois.

| # | Defeito | Como foi encontrado | Correção | Prova |
|---|---|---|---|---|
| D1 | Número de 11 dígitos que começa com 0 (prefixo de tronco) recebia +55 (`01199999000` virava `+5501199999000`). | pgTAP 10, caso novo (falhou antes). | Migration 1110: o ramo brasileiro exige primeiro dígito de 1 a 9. | pgTAP 10 (caso 9); unitário `conversations.test.ts` |
| D2 | Número internacional digitado com "+" perdia o código do país: o formulário gravava só dígitos, e `+14155550100` virava `+5514155550100`. | pgTAP 10 (caso 4, falhou antes); roteiro de homologação. | Migration 1110 mantém o "+" no banco; formulário preserva o "+" (`normalizeWhatsapp`). | pgTAP 10 (casos 4 e 5); unitários `validators.test.ts` (3); roteiro (passa) |
| D3 | A restrição de `contacts.whatsapp` (só dígitos) rejeitava o número com "+", então o contato não era salvo. | Roteiro de homologação ("WhatsApp internacional" falhou com o contato não criado). | Migration 1110 troca a restrição por uma que aceita "+" opcional. | Roteiro de homologação (passa); migration aplica sem erro na reconstrução |
| D4 | Regra de senha dizia recusar a "parte inicial do e-mail", mas só recusava o nome inteiro. `david123x` com `david.teste@…` passava. | Roteiro de homologação ("senha com parte do e-mail é recusada"). | Regra passa a recusar também a primeira parte antes de `. _ + -`. | Unitários `validation.test.ts` (3 casos); roteiro (passa) |
| D5 | Checagem do funil lia o badge "Ganha" antes do recarregamento (teste instável, falhou 1 vez em 2 rodadas). | Suíte completa. | O roteiro aguarda o badge atualizado. Repetido 3 vezes: 63/63 em todas. | Roteiro de funil (3 execuções) |
| D6 | Caminho de publicação na origem (`/crm-independente/`). Reproduzido no build local. | Simulação do GitHub Pages (Etapa 11). | Correção feita na Etapa 11. O site no ar já carregava, e a recarga de rota profunda foi conferida sem 404 (confirmado pelo David). | Simulação (7 de 7) e conferência no ar |

Observação sobre D1 e D2: a regra de +55 para número sem DDI foi aprovada pelo David. Números com 10 ou 11
dígitos **sem** "+" continuam sendo brasileiros. Para outro país, a instrução na tela deve ser usar o "+".
Essa instrução ainda não aparece no texto de ajuda do campo: ver P1-3.

---

## 15. Como reproduzir esta homologação

```bash
JWT_SECRET=<segredo-de-teste-local> bash scripts/test-all.sh
```

O resumo fica em `coverage/test-all-summary.txt`. Os roteiros de homologação das lacunas estão em
`scripts/e2e-homologacao-local.cjs`. A verificação manual (itens MANUAL e PARCIAL) segue o
`docs/implantacao.md`, seção 7, no projeto hospedado.
