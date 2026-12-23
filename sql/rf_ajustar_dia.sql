-- rf_ajustar_dia: ajuste manual de um dia de uma ficha já salva (corrigir os horários ou remover o dia).
-- Cria SÓ uma função nova. Não altera nenhuma tabela nem nenhum dado já gravado: só age quando alguém usar
-- o botão "Ajustar" na tela, e cada uso fica registrado em rf_auditoria (quem, quando, antes e depois).
--
-- Regras:
--  * Exige a sessão (token) e a senha de quem está ajustando, igual à exclusão de fichas (rf_confere_senha).
--  * Ajustar: troca as batidas e as horas do dia. As batidas vão em pares (entrada, saída), em HH:MM.
--  * Remover: apaga só aquele dia da ficha. Uma ficha precisa ficar com pelo menos 1 dia
--    (para tirar o último dia, exclua a ficha).
--  * As horas da ficha passam a ser a soma dos dias que ficaram, e a ficha volta para "Novas"
--    (precisa ser exportada de novo, já que mudou).
--  * Auditoria: acao = 'dia_ajustar' ou 'dia_remover'; detalhe = matrícula, data, antes -> depois.
--
-- Para consultar os ajustes feitos:
--   select quando, matricula as quem, acao, detalhe from rf_auditoria
--   where acao in ('dia_ajustar', 'dia_remover') order by quando desc;
--
-- Para desfazer a instalação (só tira a função; os ajustes já feitos continuam como estão):
--   drop function if exists public.rf_ajustar_dia(text, uuid, date, jsonb, boolean, text);

create or replace function public.rf_ajustar_dia(p_token text, p_folha uuid, p_dia date, p_batidas jsonb, p_remover boolean, p_senha text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'extensions', 'pg_temp'
as $function$
declare
  m text := rf_sessao(p_token);
  e text; v_mat text; n_dias int; v_total int;
  antes record; v_min int := 0; v_b jsonb; i int; t_ini int; t_fim int; v_txt text;
  fmt_b text; fmt_a text;
begin
  e := rf_confere_senha(m, p_senha);
  if e is not null then return jsonb_build_object('ok', false, 'erro', e); end if;

  -- trava a ficha até o fim, para dois ajustes ao mesmo tempo não se atropelarem
  select s.matricula into v_mat from rf_folhas f join rf_servidores s on s.id = f.servidor_id where f.id = p_folha for update of f;
  if v_mat is null then return jsonb_build_object('ok', false, 'erro', 'Ficha não encontrada (pode ter sido excluída).'); end if;

  select d.batidas, d.minutos into antes from rf_folha_dias d where d.folha_id = p_folha and d.dia = p_dia order by d.id limit 1;
  if not found then return jsonb_build_object('ok', false, 'erro', 'Este dia não está mais na ficha. Atualize a tela.'); end if;
  fmt_a := coalesce((select string_agg(x, ' ') from jsonb_array_elements_text(coalesce(antes.batidas, '[]'::jsonb)) x), '')
           || ' (' || lpad((antes.minutos / 60)::text, 2, '0') || ':' || lpad((antes.minutos % 60)::text, 2, '0') || ')';

  if coalesce(p_remover, false) then
    select count(*) into n_dias from rf_folha_dias where folha_id = p_folha;
    if n_dias <= 1 then return jsonb_build_object('ok', false, 'erro', 'Este é o único dia da ficha. Para tirá-lo, exclua a ficha.'); end if;
    delete from rf_folha_dias where folha_id = p_folha and dia = p_dia;
    insert into rf_auditoria(matricula, acao, detalhe)
      values (m, 'dia_remover', v_mat || ' ' || to_char(p_dia, 'DD/MM/YYYY') || ': ' || fmt_a || ' -> removido');
  else
    -- batidas: lista de HH:MM em pares, cada saída depois da sua entrada e cada par depois do anterior
    v_b := coalesce(p_batidas, '[]'::jsonb);
    if jsonb_typeof(v_b) <> 'array' or jsonb_array_length(v_b) = 0 or jsonb_array_length(v_b) % 2 <> 0 or jsonb_array_length(v_b) > 12 then
      return jsonb_build_object('ok', false, 'erro', 'Informe os horários em pares (entrada e saída).');
    end if;
    t_fim := -1;
    for i in 0 .. jsonb_array_length(v_b) - 1 loop
      v_txt := v_b->>i;
      if v_txt is null or v_txt !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
        return jsonb_build_object('ok', false, 'erro', 'Horário inválido: ' || coalesce(v_txt, '(vazio)') || '. Use HH:MM.');
      end if;
      t_ini := split_part(v_txt, ':', 1)::int * 60 + split_part(v_txt, ':', 2)::int;
      if i % 2 = 0 then
        if t_ini < t_fim then return jsonb_build_object('ok', false, 'erro', 'Cada entrada precisa ser depois da saída anterior.'); end if;
        t_fim := t_ini;
      else
        if t_ini <= t_fim then return jsonb_build_object('ok', false, 'erro', 'Cada saída precisa ser depois da sua entrada.'); end if;
        v_min := v_min + (t_ini - t_fim); t_fim := t_ini;
      end if;
    end loop;
    update rf_folha_dias set batidas = v_b, minutos = v_min where folha_id = p_folha and dia = p_dia;
    fmt_b := (select string_agg(x, ' ') from jsonb_array_elements_text(v_b) x)
             || ' (' || lpad((v_min / 60)::text, 2, '0') || ':' || lpad((v_min % 60)::text, 2, '0') || ')';
    insert into rf_auditoria(matricula, acao, detalhe)
      values (m, 'dia_ajustar', v_mat || ' ' || to_char(p_dia, 'DD/MM/YYYY') || ': ' || fmt_a || ' -> ' || fmt_b);
  end if;

  select coalesce(sum(minutos), 0) into v_total from rf_folha_dias where folha_id = p_folha;
  update rf_folhas set total_minutos = v_total, exportada_em = null where id = p_folha;
  return jsonb_build_object('ok', true, 'minutos', v_min, 'total_folha', v_total);
end $function$;

grant execute on function public.rf_ajustar_dia(text, uuid, date, jsonb, boolean, text) to anon, authenticated;
