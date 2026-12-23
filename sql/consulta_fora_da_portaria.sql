-- SÓ LEITURA (não altera nada). Rode no SQL Editor do Supabase.
-- Quem está na escala sem os dias da portaria, e de onde veio cada um.
--
-- Pistas usadas:
--   rf_escala.atualizado_em = última vez que a linha mudou. A carga inicial gravou quase todos no mesmo
--     momento ("lote"); quem tem horário diferente foi adicionado ou editado depois.
--   rf_auditoria 'escala_salvar' = "Adicionar servidor" ou "Editar" pelo site (detalhe começa com a matrícula).
--   rf_auditoria.matricula = quem fez a ação (usuário logado; 'SQL' = feito direto no banco).

-- 1) Resumo: uma linha por pessoa fora da portaria
with lote as (   -- minutos em que 5+ linhas foram gravadas juntas = carga em lote (planilha/portaria), não digitação
  select date_trunc('minute', atualizado_em) m
  from rf_escala group by 1 having count(*) >= 5
)
select e.matricula,
       e.nome,
       e.unidade,
       e.escala_texto,
       e.comp_dez, e.comp_jan,
       case when e.portaria_periodo like 'MANUAL %' then 'compensação já marcada à mão' else 'compensação NÃO marcada' end as situacao,
       to_char(e.atualizado_em at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') as ultima_alteracao,
       to_char(a.primeiro at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') as primeiro_salvar_no_site,
       a.vezes as vezes_salvo_no_site,
       a.quem as feito_por,
       case
         when date_trunc('minute', e.atualizado_em) in (select m from lote) and a.primeiro is null
           then 'Carga inicial: estava na planilha e não casou com a portaria'
         when a.primeiro is not null and nullif(trim(e.area), '') is null and nullif(trim(e.secao), '') is null
           then 'Provavelmente ADICIONADO à mão pelo site (sem área/seção da planilha)'
         when a.primeiro is not null
           then 'Salvo pelo site (adicionado ou editado)'
         else 'Alterado direto no banco (SQL), fora do site'
       end as origem_provavel
from rf_escala e
left join lateral (
  select min(quando) primeiro, count(*) vezes, string_agg(distinct matricula, ', ') quem
  from rf_auditoria
  where acao = 'escala_salvar' and rf_norm(split_part(detalhe, ' ', 1)) = rf_norm(e.matricula)
) a on true
where e.portaria_periodo is null or e.portaria_periodo like 'MANUAL %'
order by origem_provavel, e.nome;

-- 2) Momentos em que a escala foi gravada (o maior grupo é a carga inicial)
select to_char(date_trunc('minute', atualizado_em) at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') as quando,
       count(*) as linhas,
       count(*) filter (where portaria_periodo is null or portaria_periodo like 'MANUAL %') as fora_da_portaria
from rf_escala
group by date_trunc('minute', atualizado_em)
order by date_trunc('minute', atualizado_em);

-- 3) Histórico completo, na auditoria, de cada pessoa fora da portaria
select split_part(a.detalhe, ' ', 1) as servidor, a.acao,
       to_char(a.quando at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') as quando,
       a.matricula as feito_por, a.detalhe
from rf_auditoria a
join rf_escala e on rf_norm(split_part(a.detalhe, ' ', 1)) = rf_norm(e.matricula)
where e.portaria_periodo is null or e.portaria_periodo like 'MANUAL %'
order by servidor, a.quando;
