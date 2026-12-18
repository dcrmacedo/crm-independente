# Pendências, decisões abertas e plano de evolução (pós-homologação)

Consolida tudo o que ficou aberto nas etapas 1 a 12. Cada item tem uma ID, a situação atual, uma
recomendação e uma estimativa de esforço. As estimativas são de ordem de grandeza, em dias de trabalho de
uma pessoa, e não são medidas. Os itens da homologação que citam estas IDs estão em `docs/homologacao.md`.

Legenda de esforço: **P** pequeno (até 0,5 dia), **M** médio (1 a 2 dias), **G** grande (3 a 5 dias).

---

## A. Decisões que dependem do David

| ID | Decisão | Situação | Recomendação | Esforço |
|---|---|---|---|---|
| D-1 | **Provedor do WhatsApp:** API oficial da Meta direta, ou provedor parceiro oficial. | Aberta desde a Etapa 5. Bloqueia envio e recebimento reais (W5). | Se houver quem mantenha o webhook e a verificação de negócio na Meta, ir direto à API oficial: o núcleo, a idempotência e a Edge Function já existem. Caso contrário, provedor parceiro: menos operação, custo mensal e dependência. Decidir antes de implantar o `whatsapp-webhook`. | Decisão: P. Adaptador: G |
| D-2 | **Permissões do gestor no suporte:** hoje ele vê e exclui chamados, mas não cria nem edita. | Aberta desde a Etapa 6 (S3). | Permitir que o gestor crie e edite chamados do próprio escopo (equipe). Assim ele acompanha o atendimento do time sem precisar de outro papel. Migration incremental e testes de escopo. | P |
| D-3 | **Canal de lembretes de tarefa:** notificação no sistema, e-mail, ou ambos. | Aberta desde a Etapa 6 (T4). Hoje os lembretes são gravados e não são enviados. | Começar com notificação dentro do sistema (sem custo, sem novo provedor). E-mail só depois, com o mesmo provedor de e-mail do Auth. | M |
| D-4 | **Hospedagem com cabeçalhos HTTP** (para `frame-ancestors`, `X-Frame-Options` e HSTS explícito). | Aberta desde a Etapa 11. No GitHub Pages o `_headers` não é aplicado. | Se clickjacking for risco aceitável para o uso atual (sistema interno, sem páginas públicas), manter o GitHub Pages e registrar o risco. Se não for, trocar a hospedagem estática por uma que aceite cabeçalhos. | Decisão: P. Migração: M |
| D-5 | **Atualização das ferramentas de desenvolvimento** (`vite` 8, `vitest` 5, `typescript-eslint` 8.76.0). | Aberta desde a Etapa 10 (X9). `npm audit` mostra 16 avisos, todos em ferramentas de build e teste; a produção está com 0. `typescript-eslint` 8.76.0 só pode ser usada a partir de 28/12/2026. | Fazer em um ciclo dedicado, depois de 28/12/2026. A rodada completa da suíte valida. Não há risco em produção enquanto isso. | M |
| D-6 | **Retenção e expurgo:** prazo padrão e se o expurgo roda sozinho. | Configurável na Etapa 9. Hoje o expurgo é manual (botão). | Definir o prazo com base em obrigação legal ou contratual e agendar o expurgo com o mesmo padrão do dispatcher (pg_cron). | P (decisão) + P (agendamento) |

## B. Pendências técnicas

| ID | Pendência | Origem | Recomendação | Esforço |
|---|---|---|---|---|
| P0-1 | **Implantar as Edge Functions** `webhook-dispatcher` e `inbound-webhook`, e agendar o dispatcher. | Etapas 7 e 11. Hoje só existem no repositório. | Implantar seguindo `docs/implantacao.md`, seção 5 e 6, em um projeto de homologação antes de produção. Verificar com HTTP real (I4 e I5). | P |
| P0-2 | **Verificação manual no projeto hospedado** (login, confirmação de e-mail, redefinição, logout, publicação no ar). | Etapa 2 e 12 (A2, A3, A4, A6, X5). | Rodar o checklist do `docs/implantacao.md`, seção 7. É a verificação que falta antes de uso real. | P |
| P0-3 | **Segredos de assinatura de webhook no Vault.** Hoje os segredos de assinatura ficam em texto na tabela e só o `service_role` lê. | Etapa 7 (limitação). | Mover para o Vault, lendo por RPC restrita. O `DISPATCH_TOKEN` já está fora do banco. | M |
| P0-4 | **Backups e exportação periódica.** Não está confirmado que o plano gratuito tenha backups diários. | Etapa 11 (limites). | Confirmar no painel. Enquanto isso, exportação semanal com `db dump` guardada fora do repositório. | P |
| P1-1 | **Fila das automações com retry, backoff e registro de falhas definitivas.** Hoje a falha é registrada, mas não há reprocessamento automático. | Etapa 6 (AU4). | Reaproveitar o padrão da fila de entregas dos webhooks (Etapa 7): tabela, reserva por lote, tentativas com backoff e limite. | G |
| P1-2 | **Duplicidade concorrente de contatos.** Dois cadastros simultâneos com o mesmo e-mail podem passar, porque a checagem é por trigger. | Etapa 3 (C7). | Índice único parcial por tenant quando a regra estiver ativa, ou trava na checagem. Testar com duas sessões. | M |
| P1-3 | **Chave de duplicidade do WhatsApp usa texto, não o número normalizado.** `+5511…` e `11…` não são duplicados entre si. | Verificado nesta etapa: a checagem compara `c.whatsapp = p_whatsapp`. | Comparar pela forma normalizada (E.164), com teste nas duas formas. | P |
| P1-4 | **Texto de ajuda do WhatsApp** não diz que o "+" é necessário para outros países. | Etapa 12 (D2). | Acrescentar no texto de ajuda do campo: "Para outro país, comece com +". | P |
| P1-5 | **Alertas de falha** (entrega de webhook, cron parado, erro de Edge Function). Hoje não há alerta automático. | Etapa 11 (monitoramento). | Depois de D-3, enviar alertas pelo canal escolhido. Até lá, revisar os logs após cada deploy. | M |
| P1-6 | **Aviso de sucesso aparece antes do recarregamento** da oportunidade (ordem em `run`). | Etapa 12 (D5). Só cosmético. | Recarregar antes de mostrar o aviso. | P |
| P2-1 | **Verificação de login real e logout** em teste automático. Precisa de um GoTrue local ou de um projeto de homologação dedicado. | Etapas 2 e 12 (P2-5). | Montar um projeto de homologação separado, com usuários de teste, e rodar os roteiros contra ele. | G |
| P2-2 | **Teste de volume** (listas e relatórios com milhares de registros). | Etapas 8 e 12 (R4). | Gerar uma base sintética em homologação e medir tempo de resposta das telas e dos relatórios. Ajustar índices se necessário. | M |
| P2-3 | **Teste de inatividade de 30 minutos** com tempo simulado. | Etapa 9 (A5). | Simular o relógio no teste, sem esperar. | P |
| P2-4 | **Pesquisa por nome e por e-mail** em empresas e contatos, sem verificação dedicada. | Etapa 12 (E3 e C3). | Acrescentar dois casos no roteiro de cadastros. | P |
| P2-5 | **Acessibilidade com leitor de tela e teclado** (além do axe). | Etapas 10 e 12 (X3). | Teste manual com um leitor de tela em cada módulo principal. | M |
| P2-6 | **Anexos, base de conhecimento, saúde do cliente e importação de dados.** Itens da especificação que não foram implementados. | Etapa 1 e planos seguintes. | Tratar como novas etapas, cada uma com escopo próprio. Nenhuma está em andamento. | G (cada) |

---

## C. Plano de evolução pós-homologação (priorizado)

A ordem leva em conta risco e dependência. Itens de um mesmo bloco podem andar em paralelo.

**Bloco 0: antes de dados reais de clientes.** Sem este bloco, o sistema pode ser usado em homologação, mas
não para operação real.
1. P0-2: verificação manual no projeto hospedado. Sem ela, login e e-mail não têm prova.
2. P0-4: backup e exportação confirmados.
3. P0-1: implantar as Edge Functions em homologação e agendar o dispatcher.
4. P0-3: segredos de webhook no Vault.

**Bloco 1: operação com o WhatsApp.**
5. D-1: decisão do provedor. Bloqueia o resto deste bloco.
6. Adaptador e Edge Function do WhatsApp, com teste de HTTP real.
7. P1-3 e P1-4: normalização da duplicidade e texto de ajuda do WhatsApp.
8. D-2: permissões do gestor no suporte.

**Bloco 2: confiabilidade.**
9. P1-1: fila das automações com retry.
10. P1-2: duplicidade concorrente.
11. P1-5: alertas de falha.

**Bloco 3: lembretes e acabamento.**
12. D-3: lembretes por canal, começando pela notificação no sistema.
13. P1-6, P2-3, P2-4: acabamentos e testes de lacuna.

**Bloco 4: qualidade de longo prazo.**
14. D-5: ferramentas de desenvolvimento atualizadas, depois de 28/12/2026.
15. P2-1 e P2-2: login real automatizado e teste de volume.
16. D-4: decisão de hospedagem e cabeçalhos.
17. P2-5: acessibilidade com leitor de tela.

**Bloco 5: novos módulos** (P2-6), um por vez, cada um com a mesma rotina de etapa: migrations incrementais,
testes, README e aprovação.

---

## D. Limpeza pendente (fora do produto)

- `/home/claude/outputs/stage/` e `README-pacote.md`, de etapas anteriores. A remoção foi bloqueada pela
  verificação de segurança; não foram removidos sem autorização.
