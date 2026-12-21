// Operacao do dia para o Painel: vendas, orcamentos, WhatsApp, entregas e
// estoque. SERVER-ONLY. So le; nenhum numero daqui entra em DRE ou caixa.

import { supabaseAdmin } from '@/lib/supabase';
import { lerTudo } from '@/lib/ler-tudo';
import type { OperacaoDia } from './tipos';
import { arred2, dataBRT, limitesPeriodoUtc, somarDias } from './datas';
import { STATUS_NAO_VENDA } from './cmv';

type Row = Record<string, any>;

// Pedido de entrega confirmado que ainda nao saiu por inteiro.
const STATUS_ENTREGA_ABERTA = ['pagamento_ok', 'separacao', 'entrega_pendente', 'entrega_parcial', 'em_rota'];

async function contar(q: PromiseLike<{ count: number | null; error: { message: string } | null }>): Promise<number> {
  const { count, error } = await q;
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export async function operacaoDia(hoje: string): Promise<OperacaoDia> {
  const ontem = somarDias(hoje, -1);
  const inicioSemana = somarDias(hoje, -6);          // 7 dias contando hoje
  const { inicioUtc, fimUtc } = limitesPeriodoUtc(inicioSemana, hoje);
  const cabecalho = { count: 'exact' as const, head: true };

  const [pedidos, contatosIa, fila, entregas, parciais, aguardandoTotal, semData, produtos] = await Promise.all([
    lerTudo<Row>(() => supabaseAdmin.from('orcamentos')
      .select('id, total, status, criado_em').neq('status', 'cancelado')
      .gte('criado_em', inicioUtc).lt('criado_em', fimUtc)),
    lerTudo<Row>(() => supabaseAdmin.from('cliente_contatos')
      .select('cliente_id, data').like('chave', 'ia:%')
      .gte('data', inicioUtc).lt('data', fimUtc)),
    lerTudo<Row>(() => supabaseAdmin.from('atendimento_fila')
      .select('cliente_id, telefone, status, criado_em')
      .gte('criado_em', inicioUtc).lt('criado_em', fimUtc)),
    lerTudo<Row>(() => supabaseAdmin.from('orcamentos')
      .select('id, status, data_entrega').eq('tipo_entrega', 'entrega')
      .in('status', [...STATUS_ENTREGA_ABERTA, 'completo'])
      .gte('data_entrega', somarDias(hoje, -60)).lte('data_entrega', somarDias(hoje, 1))),
    lerTudo<Row>(() => supabaseAdmin.from('entregas_parciais')
      .select('id, entregue_em').eq('status', 'entregue')
      .gte('entregue_em', inicioUtc).lt('entregue_em', fimUtc)),
    contar(supabaseAdmin.from('atendimento_fila').select('id', cabecalho).eq('status', 'aberto')),
    contar(supabaseAdmin.from('orcamentos').select('id', cabecalho).eq('tipo_entrega', 'entrega')
      .in('status', STATUS_ENTREGA_ABERTA).is('data_entrega', null)),
    lerTudo<Row>(() => supabaseAdmin.from('produtos')
      .select('id, estoque_atual').eq('ativo', true).eq('tipo_estoque', 'estocavel').is('estoque_compartilhado_com', null)),
  ]);

  // ----- vendas e orcamentos -----
  const ehVenda = (p: Row) => !STATUS_NAO_VENDA.includes(String(p.status));
  const doDia = (p: Row, d: string) => dataBRT(String(p.criado_em)) === d;
  const vendas = pedidos.filter(ehVenda);
  const soma = (l: Row[]) => arred2(l.reduce((a, p) => a + (Number(p.total) || 0), 0));
  const vHoje = vendas.filter(p => doDia(p, hoje));
  const vOntem = vendas.filter(p => doDia(p, ontem));
  const abertos = pedidos.filter(p => p.status === 'orcamento');

  // ----- WhatsApp: cliente distinto por dia (IA respondeu ou foi pra fila) -----
  const porDia = new Map<string, Set<string>>();
  const marcar = (d: string, quem: string | null) => {
    if (!quem) return;
    if (!porDia.has(d)) porDia.set(d, new Set());
    porDia.get(d)!.add(quem);
  };
  for (const c of contatosIa) marcar(dataBRT(String(c.data)), c.cliente_id ? `c:${c.cliente_id}` : null);
  for (const f of fila) marcar(dataBRT(String(f.criado_em)), f.cliente_id ? `c:${f.cliente_id}` : f.telefone ? `t:${f.telefone}` : null);
  let semana = 0;
  for (const s of porDia.values()) semana += s.size;

  // ----- entregas -----
  const abertas = entregas.filter(e => e.status !== 'completo');
  const feitas = entregas.filter(e => e.status === 'completo');
  const parciaisDoDia = (d: string) => parciais.filter(p => p.entregue_em && dataBRT(String(p.entregue_em)) === d).length;

  return {
    vendas: {
      hoje: soma(vHoje), pedidos_hoje: vHoje.length,
      ontem: soma(vOntem), pedidos_ontem: vOntem.length,
      semana: soma(vendas), pedidos_semana: vendas.length,
    },
    orcamentos: {
      criados_hoje: abertos.filter(p => doDia(p, hoje)).length,
      abertos_7d: abertos.length,
      valor_abertos_7d: soma(abertos),
    },
    whatsapp: {
      hoje: porDia.get(hoje)?.size ?? 0,
      ontem: porDia.get(ontem)?.size ?? 0,
      semana,
      aguardando_7d: fila.filter(f => f.status === 'aberto').length,
      aguardando_total: aguardandoTotal,
    },
    entregas: {
      feitas_hoje: feitas.filter(e => e.data_entrega === hoje).length + parciaisDoDia(hoje),
      para_hoje: abertas.filter(e => e.data_entrega === hoje).length,
      atrasadas: abertas.filter(e => e.data_entrega < hoje).length,
      sem_data: semData,
      amanha: abertas.filter(e => e.data_entrega === somarDias(hoje, 1)).length,
      feitas_semana: feitas.filter(e => e.data_entrega >= inicioSemana && e.data_entrega <= hoje).length + parciais.length,
    },
    estoque: {
      estocaveis: produtos.length,
      zerados: produtos.filter(p => (Number(p.estoque_atual) || 0) <= 0).length,
    },
  };
}
