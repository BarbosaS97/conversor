-- rf_importar v2: relançamento sem alterar o que já foi salvo.
-- Troca SÓ a função rf_importar (mesmo nome e mesmos parâmetros: as permissões continuam as mesmas).
-- Não altera nenhuma tabela nem nenhum dado já gravado. Para voltar à versão anterior: rf_importar_voltar.sql
--
-- O que muda:
--  * Dia que já existe para o servidor (em qualquer ficha): não é gravado de novo; o salvo fica como está.
--    Se as horas forem diferentes, a função devolve o aviso (salvo x novo) para a tela mostrar.
--  * Ficha sem nenhum dia novo: não é criada ("nada novo").
--  * Mesmo período de uma ficha já salva: os dias novos são acrescentados a ela (a ficha volta para "Novas").
--  * Horas da ficha = soma só dos dias realmente gravados.
--  * Nome e unidade do servidor: só preenchidos quando estão vazios; nunca sobrescritos.
--  * Matrícula: servidor novo é gravado em maiúsculas; o já existente é achado mesmo se estiver em minúsculas.
--  * "Substituir": igual a antes (só o mesmo período, só quem tem a aba Servidores, registrado na auditoria).

create or replace function public.rf_importar(p_token text, p_dados jsonb, p_substituir boolean default false)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'extensions', 'pg_temp'
as $function$
declare
  quem text := rf_sessao_login(p_token);
  completo boolean := exists (select 1 from rf_autorizacoes where matricula = quem and acesso_servidores);
  m text := rf_norm(p_dados->>'matricula');
  v_nome text := nullif(btrim(coalesce(p_dados->>'nome', '')), '');
  v_uni text := nullif(btrim(coalesce(p_dados->>'unidade', '')), '');
  v_ini date; v_fim date;
  sid uuid; fid uuid; existente uuid;
  v_dias jsonb; n_novos int; min_novos int; v_rep jsonb;
begin
  if p_substituir and not completo then raise exception 'Só quem tem acesso à aba Servidores pode substituir uma ficha.'; end if;
  if m = '' or coalesce(p_dados->>'periodo_inicio', '') = '' or coalesce(p_dados->>'periodo_fim', '') = '' then
    raise exception 'Dados da ficha incompletos.';
  end if;
  v_ini := (p_dados->>'periodo_inicio')::date;
  v_fim := (p_dados->>'periodo_fim')::date;

  -- servidor: acha o já cadastrado (mesmo se a matrícula estiver em minúsculas) e o trava até o fim,
  -- para dois envios ao mesmo tempo não gravarem o mesmo dia duas vezes
  select id into sid from rf_servidores where rf_norm(matricula) = m order by criado_em limit 1 for update;
  if sid is null then
    insert into rf_servidores(matricula, nome, unidade) values (m, coalesce(v_nome, ''), v_uni)
    on conflict (matricula) do nothing returning id into sid;
    if sid is null then select id into sid from rf_servidores where matricula = m for update; end if;
  else
    update rf_servidores
       set nome = case when btrim(nome) = '' and v_nome is not null then v_nome else nome end,
           unidade = case when coalesce(btrim(unidade), '') = '' and v_uni is not null then v_uni else unidade end
     where id = sid
       and ((btrim(nome) = '' and v_nome is not null) or (coalesce(btrim(unidade), '') = '' and v_uni is not null));
  end if;

  if p_substituir then
    insert into rf_auditoria(matricula, acao, detalhe) values (quem, 'ficha_substituir', m || ' ' || v_ini);
    delete from rf_folhas where servidor_id = sid and periodo_inicio = v_ini and periodo_fim = v_fim;
  end if;

  -- dias da ficha (um por data), cada um com as horas já salvas para o servidor (da ficha enviada primeiro), se houver
  select coalesce(jsonb_agg(jsonb_build_object('dia', n.dia, 'rotulo', n.rotulo, 'tipo', n.tipo, 'batidas', n.batidas,
                                               'minutos', n.minutos, 'salvo', s.minutos) order by n.dia), '[]'::jsonb)
    into v_dias
  from (select distinct on ((x->>'data')::date) (x->>'data')::date as dia, x->>'rotulo' as rotulo, x->>'tipo' as tipo,
               coalesce(x->'batidas', '[]'::jsonb) as batidas, coalesce((x->>'minutos')::int, 0) as minutos
        from jsonb_array_elements(coalesce(p_dados->'dias', '[]'::jsonb)) x
        where coalesce(x->>'data', '') <> ''
        order by (x->>'data')::date) n
  left join lateral (select d.minutos from rf_folha_dias d join rf_folhas f on f.id = d.folha_id
                     where f.servidor_id = sid and d.dia = n.dia order by f.criado_em limit 1) s on true;

  select count(*), coalesce(sum((e->>'minutos')::int), 0) into n_novos, min_novos
  from jsonb_array_elements(v_dias) e where e->>'salvo' is null;
  select coalesce(jsonb_agg(jsonb_build_object('dia', e->>'dia', 'salvo', (e->>'salvo')::int, 'novo', (e->>'minutos')::int)), '[]'::jsonb) into v_rep
  from jsonb_array_elements(v_dias) e where e->>'salvo' is not null;

  if n_novos = 0 then
    return jsonb_build_object('folha_id', null, 'nada_novo', true, 'gravados', 0, 'minutos', 0, 'acrescentou', false, 'repetidos', v_rep);
  end if;

  select id into existente from rf_folhas where servidor_id = sid and periodo_inicio = v_ini and periodo_fim = v_fim;
  if existente is not null then
    -- mesmo período já salvo: só acrescenta os dias novos; os já salvos ficam como estão
    fid := existente;
    update rf_folhas set total_minutos = total_minutos + min_novos, exportada_em = null where id = fid;
    insert into rf_auditoria(matricula, acao, detalhe)
      values (quem, 'ficha_acrescentar', m || ' ' || v_ini || ' a ' || v_fim || ': ' || n_novos || ' dia(s) novo(s)');
  else
    insert into rf_folhas(enviado_por, servidor_id, periodo_inicio, periodo_fim, jornada, total_minutos, excedente_minutos, arquivo_nome)
    values (quem, sid, v_ini, v_fim, p_dados->>'jornada', min_novos, coalesce((p_dados->>'excedente_min')::int, 0), p_dados->>'arquivo')
    returning id into fid;
  end if;

  insert into rf_folha_dias(folha_id, dia, rotulo, tipo, batidas, minutos)
  select fid, (e->>'dia')::date, e->>'rotulo', e->>'tipo', e->'batidas', (e->>'minutos')::int
  from jsonb_array_elements(v_dias) e where e->>'salvo' is null;

  return jsonb_build_object('folha_id', fid, 'nada_novo', false, 'gravados', n_novos, 'minutos', min_novos,
                            'acrescentou', existente is not null, 'repetidos', v_rep);
end $function$;
