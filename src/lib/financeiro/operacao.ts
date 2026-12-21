// Operacao do dia para o Painel: vendas, orcamentos, WhatsApp, entregas e
// estoque. SERVER-ONLY. So le; nenhum numero daqui entra em DRE ou caixa.

import { supabaseAdmin } from '@/lib/supabase';
import { lerTudo } from '@/lib/ler-tudo';
import type { FunilWhatsApp, OperacaoDia } from './tipos';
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

  const [pedidos, mensagens, entregas, parciais, semData, produtos] = await Promise.all([
    lerTudo<Row>(() => supabaseAdmin.from('orcamentos')
      .select('id, total, status, criado_em, clientes ( telefone )').neq('status', 'cancelado')
      .gte('criado_em', inicioUtc).lt('criado_em', fimUtc)),
    // Toda mensagem de ENTRADA no WhatsApp gera uma linha aqui (o webhook
    // registra mesmo quando o robo nao responde). As puladas por nao serem
    // entrada ou nao serem WhatsApp ficam de fora.
    lerTudo<Row>(() => supabaseAdmin.from('automacao_envios')
      .select('telefone, criado_em').eq('momento', 'resposta').not('telefone', 'is', null)
      .not('motivo', 'like', 'direcao %').not('motivo', 'like', 'tipo %')
      .gte('criado_em', inicioUtc).lt('criado_em', fimUtc)),
    lerTudo<Row>(() => supabaseAdmin.from('orcamentos')
      .select('id, status, data_entrega').eq('tipo_entrega', 'entrega')
      .in('status', [...STATUS_ENTREGA_ABERTA, 'completo'])
      .gte('data_entrega', somarDias(hoje, -60)).lte('data_entrega', somarDias(hoje, 1))),
    lerTudo<Row>(() => supabaseAdmin.from('entregas_parciais')
      .select('id, entregue_em').eq('status', 'entregue')
      .gte('entregue_em', inicioUtc).lt('entregue_em', fimUtc)),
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

  // ----- WhatsApp: telefone distinto por dia e o funil contato -> orcamento -> compra -----
  // Chave = 8 ultimos digitos: o mesmo numero chega com e sem 55 e nono digito.
  const chaveTel = (t: unknown): string | null => {
    const d = String(t ?? '').replace(/\D/g, '');
    return d.length >= 8 ? d.slice(-8) : null;
  };
  const telDoPedido = (p: Row): string | null => {
    const c = Array.isArray(p.clientes) ? p.clientes[0] : p.clientes;
    return chaveTel(c?.telefone);
  };
  const contatosDe = (filtro: (d: string) => boolean): Set<string> => {
    const s = new Set<string>();
    for (const m of mensagens) {
      const k = chaveTel(m.telefone);
      if (k && filtro(dataBRT(String(m.criado_em)))) s.add(k);
    }
    return s;
  };
  const funil = (filtro: (d: string) => boolean): FunilWhatsApp => {
    const contatos = contatosDe(filtro);
    const orcaram = new Set<string>();
    const compraram = new Set<string>();
    for (const p of pedidos) {
      const k = telDoPedido(p);
      if (!k || !contatos.has(k) || !filtro(dataBRT(String(p.criado_em)))) continue;
      orcaram.add(k);                       // todo pedido nasce como orcamento
      if (ehVenda(p)) compraram.add(k);
    }
    return { contatos: contatos.size, orcaram: orcaram.size, compraram: compraram.size };
  };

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
      hoje: funil(d => d === hoje),
      ontem: contatosDe(d => d === ontem).size,
      semana: funil(() => true),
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
