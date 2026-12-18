-- Homologação (Etapa 12): regras puras que nenhum outro teste cobria.
-- to_e164 é a regra de telefone do WhatsApp: 10 ou 11 dígitos sem DDI recebem +55.
begin;
set search_path to public, extensions;
select plan(12);

select is(public.to_e164('11999990001'), '+5511999990001', '11 dígitos sem DDI recebem +55');
select is(public.to_e164('1199999000'), '+551199999000', '10 dígitos (fixo) sem DDI recebem +55');
select is(public.to_e164('5511999990001'), '+5511999990001', 'número com DDI 55 sem "+" recebe o "+"');
select is(public.to_e164('+14155550100'), '+14155550100', 'número internacional com "+" é mantido (EUA)');
select is(public.to_e164('+5511999990001'), '+5511999990001', 'número brasileiro já em E.164 é mantido');
select is(public.to_e164('14155550100'), '+5514155550100', 'sem "+", 11 dígitos são brasileiros (regra aprovada)');
select is(public.to_e164('(11) 99999-0001'), null, 'máscara não é aceita pelo banco (o formulário grava só dígitos)');
select is(public.to_e164('119999'), null, 'número curto demais é recusado');
select is(public.to_e164('01199999000'), null, 'número de 11 dígitos que começa com 0 (prefixo de tronco) é recusado');
select is(public.to_e164('+1234'), null, '"+" com número curto demais é recusado');
select is(public.to_e164(null), null, 'nulo continua nulo');
select is(public.to_e164(''), null, 'vazio é recusado');

select * from finish();
rollback;
