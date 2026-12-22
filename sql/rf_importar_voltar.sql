-- Volta a rf_importar para a versão anterior à v2 (cópia exata da que estava no banco em 22/12/2026).
-- Não altera dados: só troca a função de novo.

create or replace function public.rf_importar(p_token text, p_dados jsonb, p_substituir boolean default false)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'extensions', 'pg_temp'
as $function$
declare sid uuid; fid uuid; quem text := rf_sessao_login(p_token);
        completo boolean := exists (select 1 from rf_autorizacoes where matricula = quem and acesso_servidores);
begin
  if p_substituir and not completo then raise exception 'Só quem tem acesso à aba Servidores pode substituir uma ficha.'; end if;
  if coalesce(p_dados->>'matricula', '') = '' or coalesce(p_dados->>'periodo_inicio', '') = '' or coalesce(p_dados->>'periodo_fim', '') = '' then
    raise exception 'Dados da ficha incompletos.';
  end if;
  insert into rf_servidores(matricula, nome, unidade)
  values (p_dados->>'matricula', coalesce(p_dados->>'nome', ''), p_dados->>'unidade')
  on conflict (matricula) do update set
    nome = case when completo then excluded.nome else rf_servidores.nome end,
    unidade = case when completo then excluded.unidade else rf_servidores.unidade end
  returning id into sid;

  if p_substituir then
    insert into rf_auditoria(matricula, acao, detalhe) values (quem, 'ficha_substituir', (p_dados->>'matricula') || ' ' || (p_dados->>'periodo_inicio'));
    delete from rf_folhas where servidor_id = sid
      and periodo_inicio = (p_dados->>'periodo_inicio')::date and periodo_fim = (p_dados->>'periodo_fim')::date;
  end if;

  insert into rf_folhas(enviado_por, servidor_id, periodo_inicio, periodo_fim, jornada, total_minutos, excedente_minutos, arquivo_nome)
  values (quem, sid, (p_dados->>'periodo_inicio')::date, (p_dados->>'periodo_fim')::date, p_dados->>'jornada',
          coalesce((p_dados->>'total_min')::int, 0), coalesce((p_dados->>'excedente_min')::int, 0), p_dados->>'arquivo')
  returning id into fid;

  insert into rf_folha_dias(folha_id, dia, rotulo, tipo, batidas, minutos)
  select fid, (x->>'data')::date, x->>'rotulo', x->>'tipo', coalesce(x->'batidas', '[]'::jsonb), coalesce((x->>'minutos')::int, 0)
  from jsonb_array_elements(coalesce(p_dados->'dias', '[]'::jsonb)) x;

  return jsonb_build_object('folha_id', fid);
end $function$;
