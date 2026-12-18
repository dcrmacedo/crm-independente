-- Etapa 12 (homologação): correções da normalização de telefone (to_e164).
-- Defeitos encontrados na homologação, com testes em supabase/tests/10_homologacao_regras.sql:
--   1. Número de 10 ou 11 dígitos que começa com 0 (prefixo de tronco) recebia +55 (ex.: 01199999000 -> +5501199999000).
--      Agora o ramo brasileiro exige primeiro dígito de 1 a 9.
--   2. Número internacional digitado com "+" perdia o DDI no formulário (que grava só dígitos) e caía na regra
--      do Brasil. Agora um valor que já começa com "+" é mantido como E.164 (ex.: +14155550100). Para isso a
--      restrição contacts_whatsapp_check passa a aceitar "+" opcional (antes aceitava só dígitos).
-- Regra mantida, aprovada pelo David: número sem "+" e com 10 ou 11 dígitos é brasileiro (+55).
-- Só substitui a função. Não altera tabelas, policies, grants nem as funções que a usam.
create or replace function public.to_e164(p_digits text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_digits is null then null
    when p_digits ~ '^\+[1-9][0-9]{7,14}$' then p_digits
    when p_digits ~ '^[1-9][0-9]{9,10}$' then '+55' || p_digits
    when p_digits ~ '^[1-9][0-9]{7,14}$' then '+' || p_digits
    else null
  end
$$;

-- A restrição de contacts.whatsapp aceitava só dígitos e rejeitava o "+" gravado pelo formulário.
-- Troca a restrição pela versão com "+" opcional. Os valores já existentes continuam válidos.
alter table public.contacts drop constraint if exists contacts_whatsapp_check;
alter table public.contacts add constraint contacts_whatsapp_check
  check (whatsapp is null or whatsapp ~ '^\+?[0-9]{8,15}$');
