'use client'; // v3 - auth + redesign

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabaseBrowser } from '@/lib/supabase-client';
import CalculadoraFerroModal from './CalculadoraFerroModal';
import { tabelaSapataDoCatalogo } from '@/lib/sapata';
import { parseNomeFerragem, precoFerragemPorMetro } from '@/lib/ferragem-preco';
import CalculadoraMadeiraModal from './CalculadoraMadeiraModal';
// Laje sob medida saiu de linha em 12/2026 (so avulsos: tela, trelica, lajota,
// isopor). A calculadora nao e mais aberta; os helpers ficam pra reabrir e
// imprimir pedidos antigos com laje_detalhes.
import { AVISO_LAJE, LARGURA_VIGOTA_M, calcularVigotas, ehVigota, type DetalhesLaje } from './CalculadoraLajeModal';
import FinanceiroTab from './FinanceiroTab';
import { SeletorParcelas } from '@/components/financeiro/Comuns';
import ClienteProfile from './ClienteProfile';
import BuscaEndereco from './BuscaEndereco';
import MapaEntregas from './MapaEntregas';
import Sidebar, { type AbaKey } from './Sidebar';
import EditarClienteEndereco from './EditarClienteEndereco';
import TipoProfissional from './TipoProfissional';
import ContatosCliente from './ContatosCliente';
import AssistenteTecnico from './AssistenteTecnico';
import { montarAvisoEntrega, PERIODO_LABEL, type PeriodoEntrega } from '@/lib/aviso-entrega';
import QRCode from 'qrcode';
import { documentoNotas, folhaCliente, folhaMotorista, linkMapa, type DadosNotaEntrega } from '@/lib/notas-entrega';
import SeletorPeriodo from './SeletorPeriodo';
import { Menu, LogOut } from 'lucide-react';
import { TAGS_VALIDAS } from '@/lib/tags';

interface Produto {
  id: string;
  nome: string;
  vendavel?: boolean;          // false = so estoque (ferro em metro)
  foto_url?: string | null;
  medidas?: string | null;
  preco: number;
  preco_custo: number;
  estoque: number;
  estoque_minimo: number
  abaixo_minimo: boolean;
  unidade: string;
  categoria: string;
  codigo?: string;
  fator_conversao?: number;
  unidade_armazenamento?: string;
  estoque_armazenamento?: number;
  estoque_compartilhado_com?: string | null;
  tipo_estoque?: 'estocavel' | 'sob_demanda';
  total_vendido?: number;
  ultima_atualizacao_custo?: string | null;
  // Batch C — controle de estoque de ferro
  tipo_ferro?: string | null;
  baixa_estoque_em_produto_id?: string | null;
  baixa_estoque_fator?: number | null;
  metros_reservados?: number;
}

interface ItemOrcamento {
  produto: Produto;
  quantidade: number;
  avulso?: boolean;
  preco_custom?: number;
  obs?: string;
  // Identidade do item quando ele veio de um pedido existente aberto para
  // edicao (orcamento_itens.id no banco). Faz o PATCH casar item-a-item e
  // ATUALIZAR no lugar em vez de apagar+reinserir — sem isso o DELETE quebra
  // a FK de entregas_parciais_itens (NO ACTION) e zera quantidade_entregue.
  // Ausente em itens novos adicionados durante a edicao.
  orcamento_item_id?: string;
  // Quanto ja foi entregue deste item (entrega parcial). Carregado na edicao
  // pra UI/validacao; a checagem autoritativa acontece no backend.
  quantidade_entregue?: number;
  // Detalhamento por tipo de ferro pra item gerado pela calculadora de
  // ferragem. Persiste em ferragem_consumo (Batch B). Opcional — itens
  // normais e avulsos manuais nao tem.
  detalhamento_ferro?: Array<{ tipo_ferro: string; metros: number }>;
  // Batch D — laje. A linha tem id sintetico (pra dois ambientes com o mesmo
  // kit nao se fundirem numa linha so), mas guarda o produto_id real aqui pra
  // nao perder preco/CMV e a baixa de estoque dos casados.
  produto_id_real?: string;
  laje_detalhes?: DetalhesLaje;
}

interface OrcamentoItem {
  id: string;
  produto_id: number | null;
  produto_nome: string;
  quantidade: number;
  quantidade_entregue?: number;
  unidade: string;
  preco_unitario: number;
  preco_custo?: number;
  subtotal: number;
  // Batch D — dados tecnicos do ambiente (so em itens de kit de laje). Vem do
  // GET como array (relacao 1-N no Postgrest), na pratica 0 ou 1 registro.
  laje_detalhes?: DetalhesLaje[] | null;
  // Batch B — detalhamento por tipo de ferro (so em itens da calculadora de
  // ferragem). Vem do GET como array (relacao 1-N). Sem isto, reabrir o pedido
  // pra editar perderia o consumo de ferro ao salvar.
  ferragem_consumo?: Array<{ tipo_ferro: string; metros: number }> | null;
}

interface EntregaParcial {
  id: string;
  numero_entrega: number;
  data_entrega: string | null;
  // 'programada' = viagem combinada (nao conta como entregue); 'entregue' = feita
  status?: 'programada' | 'entregue';
  entregue_em?: string | null;
  observacoes: string | null;
  criado_em: string;
  entregas_parciais_itens: Array<{
    id: string;
    orcamento_item_id: string;
    quantidade: number;
    orcamento_itens?: { produto_nome: string; unidade: string } | null;
  }>;
}

// Motivos de orcamento perdido. Tem que bater com o CHECK chk_motivo_perda.
const MOTIVOS_PERDA: Array<{ valor: string; rotulo: string }> = [
  { valor: 'concorrente', rotulo: 'Comprou em outro deposito' },
  { valor: 'preco', rotulo: 'Achou caro' },
  { valor: 'desistiu', rotulo: 'Desistiu / adiou a obra' },
  { valor: 'outro', rotulo: 'Outro motivo' },
];

interface OrcamentoDetalhe {
  id: string;
  // Perdido = status 'cancelado' + motivo (ver supabase-orcamento-perdido.sql).
  perdido_em?: string | null;
  motivo_perda?: string | null;
  motivo_sem_data?: string | null;
  codigo: string;
  tipo_entrega: string;
  valor_frete: number;
  subtotal: number;
  total: number;
  desconto_percentual?: number | null;
  desconto_valor?: number | null;
  status: string;
  observacoes: string | null;
  criado_em: string;
  atualizado_em: string;
  data_entrega: string | null;
  periodo_entrega?: string | null;
  data_retirada?: string | null;
  data_entrega_original: string | null;
  reagendamentos: number;
  motorista_id?: string | null;
  forma_pagamento?: string | null;
  status_pagamento?: string | null;
  valor_pago?: number | null;
  condicao_pagamento?: string | null;
  vencimento?: string | null;
  entregue_sem_pagamento?: boolean | null;
  endereco_id: string | null;
  clientes: {
    id: string;
    nome: string;
    telefone: string;
    cep: string | null;
    endereco: string | null;
    bairro: string | null;
    cidade: string | null;
    estado: string | null;
    numero: string | null;
    complemento: string | null;
    recebedor: string | null;
  } | null;
  endereco_completo: {
    id: string;
    cep: string | null;
    rua: string | null;
    numero: string | null;
    complemento: string | null;
    bairro: string | null;
    cidade: string | null;
    estado: string | null;
    lat: number | null;
    lng: number | null;
  } | null;
  orcamento_itens: OrcamentoItem[];
    fonte?: string | null;
}

interface EnderecoClienteUI {
  id: string;
  apelido: string | null;
  cep: string | null;
  rua: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  estado: string | null;
  is_padrao: boolean;
}

interface EnderecoNovoForm {
  apelido: string;
  cep: string;
  rua: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  estado: string;
}

const ENDERECO_NOVO_VAZIO: EnderecoNovoForm = {
  apelido: '',
  cep: '',
  rua: '',
  numero: '',
  complemento: '',
  bairro: '',
  cidade: '',
  estado: '',
};

interface OrcamentoSalvo {
  id: string;
  // Perdido = status 'cancelado' + motivo (ver supabase-orcamento-perdido.sql).
  perdido_em?: string | null;
  motivo_perda?: string | null;
  // Por que a entrega confirmada esta sem data (quadro "sem data" da aba Entregas).
  motivo_sem_data?: string | null;
  codigo: string;
  tipo_entrega: string;
  valor_frete: number;
  subtotal: number;
  total: number;
  status: string;
  observacoes: string | null;
  criado_em: string;
  data_entrega: string | null;
  data_retirada?: string | null;
  fonte?: string | null;
  motorista_id?: string | null;
  motorista_nome?: string | null;
  reagendamentos?: number;
  resumo_itens?: string;
  bling_pedido_id?: string | null;
  forma_pagamento?: string | null;
  status_pagamento?: string | null;
  valor_pago?: number | null;
  condicao_pagamento?: string | null;
  vencimento?: string | null;
  entregue_sem_pagamento?: boolean | null;
  clientes: { id: string; nome: string; telefone: string; cidade: string | null; estado: string | null; endereco?: string | null; numero?: string | null; bairro?: string | null; recebedor?: string | null } | null;
  endereco_completo?: {
    id: string;
    cep: string | null;
    rua: string | null;
    numero: string | null;
    complemento: string | null;
    bairro: string | null;
    cidade: string | null;
    estado: string | null;
    lat: number | null;
    lng: number | null;
  } | null;
}

interface EntregaRota {
  parada?: number;
  id: string;
  codigo: string;
  cliente_nome: string;
  cliente_telefone: string;
  endereco: string;
  cep: string;
  numero: string;
  complemento: string;
  recebedor: string;
  bairro: string;
  cidade: string;
  status: string;
  total: number;
  a_cobrar?: number;
  forma_pagamento?: string;
  itens_resumo: string;
  falta_resumo?: string;
  // O que vai NESTA viagem: 'programada' (viagem #N do dia), 'restante'
  // (ja houve entrega, vai o que falta) ou 'completa' (pedido todo).
  carga_tipo?: 'programada' | 'restante' | 'completa';
  viagem_numero?: number | null;
  viagem_id?: string | null;
  // Viagem ja entregue nesse dia (o pedido segue aberto com o resto).
  viagem_entregue?: boolean;
  data_entrega: string | null;
  observacoes: string;
  motorista_id?: string | null;
  aviso_rota_em?: string | null;
  periodo_entrega?: string | null;
  confirmacao_status?: string | null;
  confirmacao_enviada_em?: string | null;
  leva_id?: string | null;
  leva_numero?: number | null;
  distancia_km?: number | null;
  lat?: number | null;
  lng?: number | null;
}

interface Motorista {
  id: string;
  nome: string;
  telefone?: string | null;
  veiculo?: string | null;
  ativo: boolean;
}

interface ClienteListaItem {
  id: string;
  nome: string;
  telefone: string;
  qtd_compras: number;
  ultima_compra: string | null;
  total_gasto: number;
  tags: string[];
  bairro_exibicao?: string | null;
  cidade_exibicao?: string | null;
}

interface RotaResponse {
  data?: string;
  total_entregas?: number;
  total?: number;
  distancia_total_km?: number;
  duracao_total_min?: number;
  tempo_estimado_min?: number;
  rota_otimizada: EntregaRota[];
  maps_url: string | null;
  entregas?: EntregaRota[];
  mensagem?: string;
}



// Label resumido pra o picker e o display read-only do endereco
// selecionado. Apelido > rua, fallback "Sem rua".
function formatarEnderecoUI(e: {
  apelido?: string | null;
  rua?: string | null;
  numero?: string | null;
  bairro?: string | null;
  is_padrao?: boolean;
}): string {
  const label = e.apelido || e.rua || 'Sem rua';
  const parts = [label, e.numero, e.bairro].filter(Boolean);
  const base = parts.join(' · ');
  return e.is_padrao ? `${base} (padrão)` : base;
}

// Tabela de parcelas no cartao. 2x e 3x dividem o valor a vista (sem
// acrescimo, "3x sem juros"). 4x-6x dividem o valor com acrescimo. 1x
// no cartao some — PIX/dinheiro ja cobre "a vista". Helper usado pelo
// PDF de impressao, preview do form, e modal de detalhe do pedido.
function montarParcelasCartao(valorAVista: number, acrescimo: number) {
  const valorComAcrescimo = valorAVista * (1 + acrescimo);
  return {
    valorAVista,
    valorComAcrescimo,
    semJuros: [2, 3].map(n => ({ n, valor: valorAVista / n })),
    comAcrescimo: [4, 5, 6].map(n => ({ n, valor: valorComAcrescimo / n })),
  };
}

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatarTelefoneBR(tel: string | null | undefined): string {
  if (!tel) return '—';
  const d = String(tel).replace(/\D/g, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return String(tel);
}

function formatarDataBR(d: string | null | undefined): string {
  if (!d) return '—';
  const dt = new Date(d.length === 10 ? `${d}T12:00:00` : d);
  if (isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('pt-BR');
}

const PESO_MEDIO_KG: Record<string, number> = {
  saco: 50, unidade: 5, barra: 15, metro: 10, rolo: 20, 'm³': 800, kg: 1, milheiro: 2500,
};

const STATUS_LABELS: Record<string, string> = {
  orcamento: 'Orçamento',
  entrega_pendente: 'Entrega Pendente',
  entrega_parcial: 'Entrega Parcial',
  retirada_pendente: 'Retirada Pendente',
  em_rota: 'Em Rota',
  completo: 'Completo',
  ocorrencia: 'Ocorrência',
  cancelado: 'Cancelado',
};

// Status de venda fechada (o cliente confirmou): o detalhe manda o RECIBO em
// vez do orcamento.
const STATUS_VENDA_CONFIRMADA = ['entrega_pendente', 'entrega_parcial', 'retirada_pendente', 'em_rota', 'completo'];

const STATUS_COLORS: Record<string, string> = {
  orcamento: 'bg-gray-100 text-gray-700',
  entrega_pendente: 'bg-orange-100 text-orange-800',
  entrega_parcial: 'bg-indigo-100 text-indigo-800',
  retirada_pendente: 'bg-purple-100 text-purple-800',
  em_rota: 'bg-blue-100 text-blue-800',
  completo: 'bg-green-200 text-green-900',
  ocorrencia: 'bg-red-100 text-red-800',
  cancelado: 'bg-gray-200 text-gray-600',
};

// Estado do pagamento. Derivado da tabela `pagamentos` pelo trigger no
// Postgres — nao se escreve isso na mao. Pra mudar, registre o dinheiro
// em POST /api/pagamentos.
const STATUS_PAGAMENTO_LABELS: Record<string, string> = {
  pendente: '⏳ Pgto Pendente',
  parcial: '⚠️ Pgto Parcial',
  completo: '✅ Pago',
};
const STATUS_PAGAMENTO_COLORS: Record<string, string> = {
  pendente: 'bg-yellow-100 text-yellow-800',
  parcial: 'bg-orange-100 text-orange-800',
  completo: 'bg-green-100 text-green-800',
};

// Combinado comercial — isso sim e escolhido pelo atendente.
const CONDICAO_PAGAMENTO_LABELS: Record<string, string> = {
  a_vista: '💰 À vista',
  na_entrega: '🚚 Na entrega',
  prazo: '📅 A prazo',
};
const ACRESCIMO_CARTAO = 0.08;
const CAPACIDADE_CAMINHAO_M3 = 10;

// Detecta itens de ferragem montados (que precisam ir para o ferreiro).
// Madeira nunca conta, mesmo quando o nome inclui "viga"/"caibro".
const FERRAGEM_EXCLUSOES = ['cambara', 'cambará', 'pinus', 'madeira', 'caibro', 'prancha', 'ripao', 'ripão', 'tabua', 'tábua', 'sarrafo', 'pontalete', 'madeirit'];
function ehItemFerro(item: { produto_nome?: string | null; produto_id?: string | number | null }): boolean {
  const nome = (item.produto_nome || '').toLowerCase();
  if (!nome) return false;
  if (FERRAGEM_EXCLUSOES.some(e => nome.includes(e))) return false;
  // Sinal forte: peca montada pela calculadora sempre tem "barras" (4/6/8 barras)
  if (nome.includes('barras')) return true;
  // Sapata: tipico de ferragem (madeira ja foi filtrada acima)
  if (nome.includes('sapata')) return true;
  // Item avulso (produto_id null) com palavra-chave de ferro montado
  const isAvulso = item.produto_id == null;
  if (isAvulso && (nome.includes('ferro') || nome.includes('viga') || nome.includes('coluna') || nome.includes('estribo'))) return true;
  return false;
}

// === Impressao da ordem de producao de ferragem (folha do ferreiro) ===
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => (({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c]));
}

// A calculadora embute espacamento e observacao no nome do item, separados
// por " • ". Aqui separamos pra destacar cada parte na folha do ferreiro.
function parseNomeFerro(nome: string): { main: string; estribo: string | null; obs: string | null } {
  const parts = (nome || '').split(' • ');
  let estribo: string | null = null;
  let obs: string | null = null;
  const mainParts: string[] = [];
  for (const p of parts) {
    const t = p.trim();
    if (/^estribo/i.test(t)) estribo = t.replace(/^estribo\s*/i, '').trim();
    else if (/^obs:/i.test(t)) obs = t.replace(/^obs:\s*/i, '').trim();
    else if (t) mainParts.push(t);
  }
  return { main: mainParts.join(' • '), estribo, obs };
}

function imprimirOrdensFerragem(pedidos: Array<Record<string, unknown>>): void {
  if (!pedidos || pedidos.length === 0) return;
  const win = window.open('', '_blank');
  if (!win) { alert('Permita pop-ups para imprimir a ordem de produção.'); return; }

  const ordens = pedidos.map(f => {
    const cliente = (f.clientes as Record<string, unknown>) || {};
    const itens = (f.orcamento_itens as Array<Record<string, unknown>>) || [];
    const itensFerro = itens.filter(it => ehItemFerro({
      produto_nome: it.produto_nome as string | null,
      produto_id: it.produto_id as string | number | null | undefined,
    }));
    const lista = itensFerro.length > 0 ? itensFerro : itens;
    // Sapata vai em unidades: nao soma nos metros das pecas.
    const ehSapataIt = (it: Record<string, unknown>) => /sapata/i.test(String(it.produto_nome || ''));
    const totalPecas = lista.filter(it => !ehSapataIt(it)).reduce((acc, it) => acc + (Number(it.quantidade) || 0), 0);
    const totalSapatas = lista.filter(ehSapataIt).reduce((acc, it) => acc + (Number(it.quantidade) || 0), 0);
    const prazoRaw = (f.data_entrega || f.data_retirada) as string | null;
    let prazo = '—';
    if (prazoRaw) {
      const d = new Date(prazoRaw + 'T00:00:00');
      const curta = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
      const dow = d.toLocaleDateString('pt-BR', { weekday: 'long' });
      prazo = curta + ' - ' + dow.charAt(0).toUpperCase() + dow.slice(1);
    }
    const tipoPrazo = (f.tipo_entrega as string) === 'retirada' ? 'Retirada' : 'Entrega';

    const linhas = lista.map(it => {
      const { main, estribo, obs } = parseNomeFerro((it.produto_nome as string) || '');
      const qtd = Number(it.quantidade) || 0;
      const unidade = (it.unidade as string) || '';
      return `<tr>
        <td class="chk"></td>
        <td class="desc">
          <div class="main">${escapeHtml(main)}</div>
          ${estribo ? `<span class="tag estribo">Estribo ${escapeHtml(estribo)}</span>` : (ehSapataIt(it) ? '' : '<span class="tag alerta">SEM ESPAÇAMENTO — CONFERIR</span>')}
          ${obs ? `<span class="tag obs">Obs: ${escapeHtml(obs)}</span>` : ''}
        </td>
        <td class="qtd">${qtd % 1 === 0 ? qtd : qtd.toFixed(2)} ${escapeHtml(unidade)}</td>
      </tr>`;
    }).join('');

    return `<section class="ordem">
      <div class="cab">
        <div class="cab-cli">
          <div class="codigo">${escapeHtml((f.codigo as string) || '')}</div>
          <div class="cliente">${escapeHtml((cliente.nome as string) || 'Cliente')}</div>
          <div class="tel">${escapeHtml((cliente.telefone as string) || '')}</div>
        </div>
        <div class="prazo">
          <div class="prazo-label">${tipoPrazo}</div>
          <div class="prazo-data">${prazo}</div>
        </div>
      </div>
      <table>
        <thead><tr><th class="chk">Feito</th><th>Peça a produzir</th><th class="qtd">Qtd</th></tr></thead>
        <tbody>${linhas}</tbody>
      </table>
      <div class="rodape">${lista.length} tipo(s) de peça • ${totalPecas % 1 === 0 ? totalPecas : totalPecas.toFixed(2)}m no total${totalSapatas > 0 ? ` • ${totalSapatas} sapata(s)` : ''}</div>
    </section>`;
  }).join('');

  const geradoEm = new Date().toLocaleString('pt-BR');
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
    <title>Ordem de Produção — Ferragem</title>
    <style>
      /* A4 de verdade. Sem isto o navegador usava o padrao dele (Carta). */
      @page { size: A4 portrait; margin: 12mm; }
      * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      body { font-family: Arial, Helvetica, sans-serif; color:#000; margin:0; padding:16px; }
      .top { display:flex; justify-content:space-between; align-items:baseline; border-bottom:3px solid #000; padding-bottom:8px; margin-bottom:16px; }
      .top h1 { font-size:20px; margin:0; }
      .top .data { font-size:12px; }
      /* O pedido PODE quebrar entre paginas: com page-break-inside:avoid, um
         pedido maior que o resto da folha ia inteiro pra proxima e deixava a
         primeira pagina em branco (14/10). O que nao quebra e cada linha, e o
         cabecalho fica grudado na tabela. */
      .ordem { border:2px solid #000; border-radius:8px; padding:12px 14px; margin-bottom:14px; }
      .cab { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:10px; break-after:avoid; page-break-after:avoid; }
      tr { break-inside:avoid; page-break-inside:avoid; }
      thead { display:table-header-group; }
      .codigo { font-family:monospace; font-size:13px; font-weight:bold; }
      .cliente { font-size:19px; font-weight:bold; line-height:1.1; }
      .tel { font-size:12px; }
      .prazo { text-align:center; border:2px solid #000; border-radius:6px; padding:4px 12px; min-width:140px; }
      .prazo-label { font-size:10px; text-transform:uppercase; letter-spacing:.5px; }
      .prazo-data { font-size:15px; font-weight:bold; }
      table { width:100%; border-collapse:collapse; }
      th, td { border-bottom:1px solid #999; text-align:left; padding:8px 6px; vertical-align:top; }
      th { font-size:11px; text-transform:uppercase; border-bottom:2px solid #000; }
      th.chk, td.chk { width:44px; text-align:center; }
      td.chk::before { content:''; display:inline-block; width:22px; height:22px; border:2px solid #000; border-radius:3px; margin-top:2px; }
      th.qtd, td.qtd { width:96px; text-align:right; font-weight:bold; white-space:nowrap; }
      .main { font-size:15px; font-weight:600; }
      .tag { display:inline-block; font-size:13px; font-weight:bold; margin-top:4px; margin-right:6px; padding:2px 8px; border-radius:4px; }
      .tag.estribo { background:#000; color:#fff; }
      .tag.obs { border:2px solid #000; }
      .tag.alerta { background:#000; color:#fff; }
      .rodape { margin-top:8px; font-size:12px; text-align:right; color:#333; }
      @media print { body { padding:0; } }
    </style></head><body>
    <div class="top"><h1>Ordem de Produção — Ferragem</h1><div class="data">Gerado em ${geradoEm}<br>${pedidos.length} pedido(s)</div></div>
    ${ordens}
    <script>window.onload=function(){window.focus();window.print();};</script>
  </body></html>`;

  win.document.write(html);
  win.document.close();
}


export default function OrcamentoApp() {  // Auth state
  const [user, setUser] = useState<any>(null);
  const [userProfile, setUserProfile] = useState<{nome: string, papel: string} | null>(null);

  useEffect(() => {
    supabaseBrowser.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
      if (session?.user) {
        supabaseBrowser
          .from('usuarios')
          .select('nome, papel')
          .eq('id', session.user.id)
          .single()
          .then(({ data }) => { if (data) setUserProfile(data); });
      }
    });
    const { data: { subscription } } = supabaseBrowser.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);

  const handleSignOut = async () => {
    await supabaseBrowser.auth.signOut();
    window.location.href = '/login';
  };

  const papelUsuario = userProfile?.papel ?? 'atendente';
  const nomeUsuario = userProfile?.nome ?? user?.email ?? '';
  const abasVisiveis: readonly AbaKey[] =
    papelUsuario === 'motorista'
      ? ['entregas']
      : papelUsuario === 'atendente'
      ? ['produtos', 'orcamento', 'historico', 'clientes', 'ferragens', 'entregas', 'financeiro']
      : ['produtos', 'orcamento', 'historico', 'clientes', 'ferragens', 'entregas', 'financeiro'];
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [loading, setLoading] = useState(true);
  
  
  const [itens, setItens] = useState<ItemOrcamento[]>([]);
  // === CALCULADORA DE FERRO STATES ===
  const [showCalculadoraFerro, setShowCalculadoraFerro] = useState(false);
  const [showCalculadoraMadeira, setShowCalculadoraMadeira] = useState(false);
  const [busca, setBusca] = useState('');
  const [categoriaSelecionada, setCategoriaSelecionada] = useState('Todas');
  const [abaAtiva, setAbaAtiva] = useState<AbaKey>('produtos');
  // Aba fora do papel (ex.: motorista so ve Entregas, mas o app abre em
  // Catalogo) -> vai pra primeira aba permitida.
  useEffect(() => {
    if (userProfile && !abasVisiveis.includes(abaAtiva)) setAbaAtiva(abasVisiveis[0]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userProfile, abaAtiva]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [tipoEntrega, setTipoEntrega] = useState<'retirada' | 'entrega'>('retirada');
  const [cepDestino, setCepDestino] = useState('');
  const [nomeCliente, setNomeCliente] = useState('');
  const [whatsappCliente, setWhatsappCliente] = useState('');
  const [erroFrete, setErroFrete] = useState('');
  const [enderecoViaCEP, setEnderecoViaCEP] = useState('');
  const [salvandoOrcamento, setSalvandoOrcamento] = useState(false);
  const [descontoCustom, setDescontoCustom] = useState<number>(0); // sempre em %; valor efetivo aplicado
  // Frete opcional (dez/2026): o deposito nao cobra de todos. 0 = sem frete.
  // So vale quando tipoEntrega='entrega'. A sugestao vem de /api/frete
  // (custo real de uma viagem dedicada, pela distancia).
  const [valorFrete, setValorFrete] = useState<number>(0);
  const [freteSugestao, setFreteSugestao] = useState<{ frete_sugerido: number; custo_estimado: number; distancia_km: number; duracao_min: number; dentro_area: boolean; dentro_raio_gratis: boolean } | null>(null);
  const [calculandoFrete, setCalculandoFrete] = useState(false);
  const [erroSugestaoFrete, setErroSugestaoFrete] = useState('');
  const [descontoModo, setDescontoModo] = useState<'pct' | 'valor'>('pct');
  const [descontoValorInput, setDescontoValorInput] = useState<number>(0); // valor em R$ quando modo=valor
  const [mostrarSimulador, setMostrarSimulador] = useState(false);
  const [orcamentoSalvo, setOrcamentoSalvo] = useState<{ codigo: string; id?: string } | null>(null);
  const [orcamentos, setOrcamentos] = useState<OrcamentoSalvo[]>([]);
  const [loadingHistorico, setLoadingHistorico] = useState(false);
  const [buscaHistorico, setBuscaHistorico] = useState('');
  const [filtroStatus, setFiltroStatus] = useState('');
  const [filtroDataDe, setFiltroDataDe] = useState<string>('');
  const [filtroDataAte, setFiltroDataAte] = useState<string>('');
  const [paginaHistorico, setPaginaHistorico] = useState(1);
  const [totalOrcamentos, setTotalOrcamentos] = useState(0);
  const [dataEntrega, setDataEntrega] = useState('');
  // Manha/tarde da entrega (08/11/2026). Obrigatorio quando tem data.
  const [periodoEntrega, setPeriodoEntrega] = useState<PeriodoEntrega | ''>('');
  const [dataRetirada, setDataRetirada] = useState('');
  const [fonteVenda, setFonteVenda] = useState('');
  const [statusPedidoForm, setStatusPedidoForm] = useState('orcamento');
  const [condicaoPagamentoForm, setCondicaoPagamentoForm] = useState('a_vista');
  const [vencimentoForm, setVencimentoForm] = useState('');
  // Registro de recebimento no detalhe do pedido.
  const [pgtoValor, setPgtoValor] = useState('');
  const [pgtoMetodo, setPgtoMetodo] = useState('pix');
  // Credito exige o numero de parcelas: a taxa da maquininha depende dele.
  const [pgtoParcelas, setPgtoParcelas] = useState<number | null>(null);
  const [formaPagamentoForm, setFormaPagamentoForm] = useState('');
  const [orcamentoDetalhe, setOrcamentoDetalhe] = useState<OrcamentoDetalhe | null>(null);
  const [mostrarDetalhe, setMostrarDetalhe] = useState(false);
  const [loadingDetalhe, setLoadingDetalhe] = useState(false);
  // Perfil de cliente (modal). Quando setado, renderiza <ClienteProfile>.
  const [clienteProfileId, setClienteProfileId] = useState<string | null>(null);
  // Aba Clientes
  const [clientesLista, setClientesLista] = useState<ClienteListaItem[]>([]);
  const [clientesBusca, setClientesBusca] = useState('');
  const [clientesOrdem, setClientesOrdem] = useState('ultima_compra');
  const [clientesPagina, setClientesPagina] = useState(1);
  const [clientesTotal, setClientesTotal] = useState(0);
  const [clientesTotalPages, setClientesTotalPages] = useState(1);
  const [clientesLoading, setClientesLoading] = useState(false);
  // Feature 2: filtros da aba Clientes
  const [clientesTagsFiltro, setClientesTagsFiltro] = useState<Set<string>>(new Set());
  const [clientesMinValor, setClientesMinValor] = useState('');
  const [clientesMaxValor, setClientesMaxValor] = useState('');
  const [editandoId, setEditandoId] = useState<string | null>(null);
  // Feature 8 - Address detail fields
  const [numeroEndereco, setNumeroEndereco] = useState('');
  const [complementoEndereco, setComplementoEndereco] = useState('');
  const [recebedor, setRecebedor] = useState('');
  // Picker de enderecos (Step 3). enderecosDoCliente carrega via lookup
  // do telefone (modal de criacao) ou ao abrir editar. enderecoIdSelecionado
  // null = caller cai no fallback do backend (is_padrao) ou em endereco_novo
  // quando modoEndereco='novo'.
  const [enderecosDoCliente, setEnderecosDoCliente] = useState<EnderecoClienteUI[]>([]);
  // Editar nome/endereco do cliente: 'form' (aba Orcamento) ou 'detalhe' (pedido aberto).
  const [editandoCliente, setEditandoCliente] = useState<'form' | 'detalhe' | null>(null);
  // Venda fechada pela IA (/?lancar=<caso>): o orcamento abre preenchido e,
  // ao salvar, o caso do kanban e marcado como lancado.
  const [casoLancarId, setCasoLancarId] = useState<string | null>(null);
  // Aviso "saiu para entrega" pelo sistema (GHL), sem abrir o WhatsApp.
  const [avisando, setAvisando] = useState<Set<string>>(new Set());
  // Confirmacao do cliente no inicio do dia + filtro por periodo (08/11/2026).
  const [filtroPeriodoDia, setFiltroPeriodoDia] = useState<'todos' | PeriodoEntrega | 'sem'>('todos');
  const [pedindoConfirmacao, setPedindoConfirmacao] = useState(false);
  // Teto de entregas por periodo (configuracoes.entregas_capacidade_periodo). So admin muda.
  const [capacidadePeriodo, setCapacidadePeriodo] = useState<number | null>(null);
  const [avisados, setAvisados] = useState<Set<string>>(new Set());
  // Pedreiro/empreiteiro: o orcamento aplica sozinho o desconto profissional
  // (configuracoes.desconto_profissional_pct). A atendente pode tirar.
  const [clienteProfissional, setClienteProfissional] = useState<'pedreiro' | 'empreiteiro' | null>(null);
  const [descontoProfissionalPct, setDescontoProfissionalPct] = useState(0); // 0 = desligado (padrao)
  const [descontoProfAplicado, setDescontoProfAplicado] = useState(false);
  const [profissionaisVista, setProfissionaisVista] = useState(false);
  const [copiouLista, setCopiouLista] = useState(false);
  const [casoLancarAviso, setCasoLancarAviso] = useState<string | null>(null);
  const casoLancarLido = useRef(false);
  const [enderecoIdSelecionado, setEnderecoIdSelecionado] = useState<string | null>(null);
  const [modoEndereco, setModoEndereco] = useState<'existente' | 'novo'>('existente');
  const [enderecoNovoForm, setEnderecoNovoForm] = useState<EnderecoNovoForm>(ENDERECO_NOVO_VAZIO);
  // enderecoResolvido espelha a logica de salvarEGerarOrcamento — true
  // quando algum dos 4 caminhos consegue resolver um endereco pro PATCH/
  // POST (Fix 3 do bug ORD-4Z9EPS8/ORD-CCDQAIB).
  // Campos separados pra o form de cliente novo / sem enderecos cadastrados.
  // Substituem o enderecoViaCEP concatenado da UI legacy (Step 4 Tarefa 2).
  const [ruaDestino, setRuaDestino] = useState('');
  const [bairroDestino, setBairroDestino] = useState('');
  const [cidadeDestino, setCidadeDestino] = useState('');
  const [estadoDestino, setEstadoDestino] = useState('');
  const [apelidoEndereco, setApelidoEndereco] = useState('');

  // Espelha a logica de salvarEGerarOrcamento: true quando o submit
  // vai conseguir resolver um endereco. Pra tipo_entrega='entrega'
  // bloqueia o botao Salvar quando nao resolveria — evita criar pedido
  // com endereco_id NULL (Fix 3 do bug ORD-4Z9EPS8/ORD-CCDQAIB).
  // Retirada nao precisa de endereco — sempre true.
  const enderecoResolvido = useMemo(() => {
    if (tipoEntrega !== 'entrega') return true;
    if (enderecoIdSelecionado && modoEndereco === 'existente') return true;
    if (
      enderecosDoCliente.length > 0 &&
      modoEndereco === 'novo' &&
      enderecoNovoForm.rua.trim() &&
      enderecoNovoForm.numero.trim()
    ) return true;
    if (ruaDestino.trim() && numeroEndereco.trim()) return true;
    return false;
  }, [
    tipoEntrega, enderecoIdSelecionado, modoEndereco, enderecosDoCliente,
    enderecoNovoForm, ruaDestino, numeroEndereco,
  ]);

  // O <select> do endereco mostra a primeira opcao quando o valor nao bate
  // com nenhuma (enderecoIdSelecionado null ou de fora da lista). A tela
  // parecia ter endereco escolhido, mas o estado estava vazio e o form dizia
  // "Informe o endereco de entrega antes de salvar" (ORD-A9RJ6H9, 07/10).
  // Buscas assincronas (telefone, enderecos) chegando fora de ordem deixavam
  // o estado assim. Garante que o que aparece e o que vai ser salvo.
  useEffect(() => {
    if (modoEndereco !== 'existente' || enderecosDoCliente.length === 0) return;
    if (enderecoIdSelecionado && enderecosDoCliente.some(e => e.id === enderecoIdSelecionado)) return;
    const padrao = enderecosDoCliente.find(e => e.is_padrao) ?? enderecosDoCliente[0];
    setEnderecoIdSelecionado(padrao.id);
  }, [modoEndereco, enderecosDoCliente, enderecoIdSelecionado]);

  // Sub-picker pra trocar endereco no modal de detalhe (Tarefa 6).
  // State separado do picker do form pra nao colidir quando ambos abertos.
  const [mostrarTrocaEndereco, setMostrarTrocaEndereco] = useState(false);
  const [enderecosDetalhe, setEnderecosDetalhe] = useState<EnderecoClienteUI[]>([]);
  const [trocandoEndereco, setTrocandoEndereco] = useState(false);
  const [observacoes, setObservacoes] = useState('');
  // Feature 7 - Address search
  const [buscaEndereco, setBuscaEndereco] = useState('');
  const [sugestoesEndereco, setSugestoesEndereco] = useState<Array<{place_id: string; description: string}>>([]);
  const [mostrandoSugestoes, setMostrandoSugestoes] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Levas state
  // A leva nao aparece na interface: ela e criada por baixo dos panos quando o
  // usuario manda as entregas selecionadas para a rota. O que ele ve e o
  // prompt de motorista; o que fica registrado e a leva com quem levou o que.
  const [mostrarModalRota, setMostrarModalRota] = useState(false);
  const [motoristaRota, setMotoristaRota] = useState('');
  const [revertendoStatus, setRevertendoStatus] = useState<string | null>(null);
  const [entregasSelecionadas, setEntregasSelecionadas] = useState<string[]>([]);
  const [buscandoEndereco, setBuscandoEndereco] = useState(false);
  // Feature 9 - Reschedule
  const [mostrarReagendar, setMostrarReagendar] = useState(false);
  const [novaDataEntrega, setNovaDataEntrega] = useState('');
  const [novoPeriodoEntrega, setNovoPeriodoEntrega] = useState<PeriodoEntrega | ''>('');
  const [reagendandoId, setReagendandoId] = useState<string | null>(null);
  // Entregas state
  const [entregasDia, setEntregasDia] = useState<EntregaRota[]>([]);
  const [selecionadas, setSelecionadas] = useState<string[]>([]);
  // Set memoizado para o MapaEntregas (state nativo continua array — refatorar
  // pra Set quebraria JSON.stringify do fetch e ~10 callsites internas).
  const selecionadasSet = useMemo(() => new Set(selecionadas), [selecionadas]);
  const [rotaGerada, setRotaGerada] = useState<RotaResponse | null>(null);
  const [loadingDia, setLoadingDia] = useState(false);
  const [loadingRota, setLoadingRota] = useState(false);
  const [expandedDia, setExpandedDia] = useState<string[]>([]);
  const [dataEntregas, setDataEntregas] = useState('');
  // Visualizacao da aba Entregas: lista (padrao) ou mapa. Persistida em localStorage.
  const [vistaEntregas, setVistaEntregas] = useState<'lista' | 'mapa'>('lista');
  const [entregasEmRota, setEntregasEmRota] = useState<EntregaRota[]>([]);
  const [entregasCompletas, setEntregasCompletas] = useState<EntregaRota[]>([]);
  // Uniao das 3 listas do dia (pendentes inclui parcial) — fonte do mapa,
  // que precisa exibir entregas de todos os status, nao so pendentes.
  const entregasMapa = useMemo(
    () => [...entregasDia, ...entregasEmRota, ...entregasCompletas],
    [entregasDia, entregasEmRota, entregasCompletas],
  );
  const [loadingCompleto, setLoadingCompleto] = useState<string | null>(null);
  // Ao concluir uma entrega com saldo em aberto, a atendente precisa registrar
  // a cobranca (ou marcar que foi entregue sem pagamento) antes de fechar.
  const [cobrancaEntrega, setCobrancaEntrega] = useState<EntregaRota | null>(null);
  const [cobrancaValor, setCobrancaValor] = useState('');
  const [cobrancaMetodo, setCobrancaMetodo] = useState('pix');
  const [cobrancaParcelas, setCobrancaParcelas] = useState<number | null>(null);
  const [cobrancaSalvando, setCobrancaSalvando] = useState(false);
  // Pagamentos do pedido aberto no detalhe (pro admin poder estornar).
  const [pagamentosDetalhe, setPagamentosDetalhe] = useState<{ id: string; valor: number; metodo: string; data_pagamento: string; origem: string }[]>([]);
  const [retiradas, setRetiradas] = useState<OrcamentoSalvo[]>([]);
  const [loadingRetiradas, setLoadingRetiradas] = useState(false);
  // === FERRAGENS STATES ===
  const [ferragens, setFerragens] = useState<Record<string, unknown>[]>([]);
  const [loadingFerragens, setLoadingFerragens] = useState(false);
  // Fila de amarracao: previsao de quando cada pedido de ferragem fica pronto.
  type FerragemFila = {
    capacidade_m_dia: number;
    fila: { id: string; codigo: string; cliente_nome: string; metros: number; data_pronta: string; dias_uteis: number }[];
    resumo: { metros_total: number; pedidos: number; dias_uteis: number; zera_em: string | null };
  };
  const [ferragemFila, setFerragemFila] = useState<FerragemFila | null>(null);
  const [editandoCapacidade, setEditandoCapacidade] = useState(false);
  const [capacidadeInput, setCapacidadeInput] = useState('');
  // Previsao de "se fechar agora, ferragem pronta ~DD/MM" na tela do orcamento.
  const [previsaoFechar, setPrevisaoFechar] = useState<{ data_pronta: string; metros: number; dias_uteis: number } | null>(null);
  const [ferragensProducao, setFerragensProducao] = useState<Record<string, unknown>[]>([]);
  const [loadingFerragensProducao, setLoadingFerragensProducao] = useState(false);
  const [ferragensProntas, setFerragensProntas] = useState<Record<string, unknown>[]>([]);
  const [loadingFerragensProntas, setLoadingFerragensProntas] = useState(false);
  const [marcandoPronta, setMarcandoPronta] = useState<string | null>(null);
  const [voltandoProducao, setVoltandoProducao] = useState<string | null>(null);
  const [passandoAoFerreiro, setPassandoAoFerreiro] = useState<string | null>(null);
  const [voltandoFerragemPendente, setVoltandoFerragemPendente] = useState<string | null>(null);
  const [marcandoRetirado, setMarcandoRetirado] = useState<string | null>(null);
  const [expandedEmRota, setExpandedEmRota] = useState<string[]>([]);
  const [expandedCompleto, setExpandedCompleto] = useState<string[]>([]);

  const printRef = useRef<HTMLDivElement>(null);
  // Motoristas state
  const [motoristas, setMotoristas] = useState<Motorista[]>([]);
  const [mostrarGestaoMotoristas, setMostrarGestaoMotoristas] = useState(false);
  const [novoMotoristaNome, setNovoMotoristaNome] = useState('');
  const [novoMotoristaVeiculo, setNovoMotoristaVeiculo] = useState('');
  const [atribuindoMotorista, setAtribuindoMotorista] = useState<string | null>(null);
  const [mostrarAtribuirMotorista, setMostrarAtribuirMotorista] = useState(false);
  const [entregaSelecionadaId, setEntregaSelecionadaId] = useState<string | null>(null);

  // Estoque management state
  const [mostrarEntrada, setMostrarEntrada] = useState(false);
  const [mostrarAjuste, setMostrarAjuste] = useState(false);
  const [mostrarEditProduto, setMostrarEditProduto] = useState(false);
  const [mostrarNovoProduto, setMostrarNovoProduto] = useState(false);
  const [mostrarHistoricoProduto, setMostrarHistoricoProduto] = useState(false);
  const [produtoSelecionado, setProdutoSelecionado] = useState<Produto | null>(null);
  const [entradaQtd, setEntradaQtd] = useState('');
  const [entradaObs, setEntradaObs] = useState('');
  const [ajusteQtd, setAjusteQtd] = useState('');
  const [ajusteObs, setAjusteObs] = useState('');
  const [editNome, setEditNome] = useState('');
  const [editCodigo, setEditCodigo] = useState('');
  const [editCategoria, setEditCategoria] = useState('');
  const [editPrecoVenda, setEditPrecoVenda] = useState('');
  const [editPrecoCusto, setEditPrecoCusto] = useState('');
  const [editEstoqueMinimo, setEditEstoqueMinimo] = useState('');
  const [editUnidadeVenda, setEditUnidadeVenda] = useState('');
  const [editFatorConversao, setEditFatorConversao] = useState('');
  const [editAtivo, setEditAtivo] = useState(true);
  const [novoNome, setNovoNome] = useState('');
  const [novoCodigo, setNovoCodigo] = useState('');
  const [novoCategoria, setNovoCategoria] = useState('Geral');
  const [novoPrecoVenda, setNovoPrecoVenda] = useState('');
  const [novoPrecoCusto, setNovoPrecoCusto] = useState('');
  const [novoEstoqueInicial, setNovoEstoqueInicial] = useState('');
  const [novoEstoqueMinimo, setNovoEstoqueMinimo] = useState('');
  const [novoUnidade, setNovoUnidade] = useState('unidade');
  const [novoUnidadeVenda, setNovoUnidadeVenda] = useState('unidade');
  const [novoFatorConversao, setNovoFatorConversao] = useState('1');
  const [movimentacoes, setMovimentacoes] = useState<Array<{id:string;tipo:string;quantidade:number;estoque_anterior:number;estoque_novo:number;observacoes:string;criado_em:string}>>([]);
  const [salvandoEstoque, setSalvandoEstoque] = useState(false);
  const [filtroEstoqueBaixo, setFiltroEstoqueBaixo] = useState(false);
  // Batch B Fase 3: edicao inline de preco_custo + modal historico
  const [editandoCustoId, setEditandoCustoId] = useState<string | null>(null);
  const [editandoCustoValor, setEditandoCustoValor] = useState('');
  const [salvandoCustoId, setSalvandoCustoId] = useState<string | null>(null);
  const [toastEstoque, setToastEstoque] = useState<{ tipo: 'sucesso' | 'erro'; msg: string } | null>(null);
  const [historicoCustosOpenId, setHistoricoCustosOpenId] = useState<string | null>(null);
  const [historicoCustosLista, setHistoricoCustosLista] = useState<Array<{ id: string; custo_anterior: number; custo_novo: number; criado_em: string; usuario_nome: string | null }>>([]);
  const [historicoCustosLoading, setHistoricoCustosLoading] = useState(false);
  const [excluindoId, setExcluindoId] = useState<string | null>(null);
  // Seletor de motivo do 'Marcar como perdido' aberto pra este orcamento.
  const [perdaAbertaId, setPerdaAbertaId] = useState<string | null>(null);
  // "Confirmar venda" no detalhe do pedido: data pedida ali mesmo (a
  // atendente esquecia de mudar o status e de por a data) e aviso de recibo.
  const [dataConfirmacao, setDataConfirmacao] = useState('');
  const [periodoConfirmacao, setPeriodoConfirmacao] = useState<PeriodoEntrega | ''>('');
  // Cliente fechou mas ainda vai combinar o dia com o pedreiro.
  const [semDataConfirmacao, setSemDataConfirmacao] = useState(false);
  const [motivoSemDataConfirmacao, setMotivoSemDataConfirmacao] = useState('');
  const [reabrindoEntrega, setReabrindoEntrega] = useState(false);
  // Entregas confirmadas sem data: a aba Entregas lista por dia e elas sumiam.
  const [entregasSemData, setEntregasSemData] = useState<any[]>([]);
  const [confirmandoVenda, setConfirmandoVenda] = useState(false);
  const [vendaConfirmadaId, setVendaConfirmadaId] = useState<string | null>(null);
  const [textoCopiado, setTextoCopiado] = useState(false);
  const [excluindoProdutoId, setExcluindoProdutoId] = useState<string | null>(null);
  // Feature 3 - Logo base64 for print
  const [logoBase64, setLogoBase64] = useState<string>('');
  // Feature 6 - New quote flow
  const [etapaOrcamento, setEtapaOrcamento] = useState<'catalogo' | 'cliente' | 'produtos' | 'revisao'>('catalogo');
  const [modalClienteAberto, setModalClienteAberto] = useState(false);
  const [clienteNomeNovo, setClienteNomeNovo] = useState('');
  const [clienteTelefoneNovo, setClienteTelefoneNovo] = useState('');
  const [clienteNotasNovo, setClienteNotasNovo] = useState('');
  const [clienteNumeroNovo, setClienteNumeroNovo] = useState('');
  // Busca unica de cliente no orcamento (nome OU telefone), igual ao sistema
  // de referencia: um campo, lista de resultados, "+ Cadastrar novo cliente".
  const [buscaClienteForm, setBuscaClienteForm] = useState('');
  const [resultadosClienteForm, setResultadosClienteForm] = useState<any[]>([]);
  const [buscandoClienteForm, setBuscandoClienteForm] = useState(false);
  const [modoNovoCliente, setModoNovoCliente] = useState(false);
  // Busca de produto dentro do orcamento — sem voltar pro catalogo.
  const [buscaProdutoForm, setBuscaProdutoForm] = useState('');
  const [clienteBuscandoNum, setClienteBuscandoNum] = useState(false);
  const [clienteEncontrado, setClienteEncontrado] = useState<{id:string;nome:string;telefone:string;endereco:string|null;bairro:string|null;cidade:string|null;estado:string|null;cep:string|null;numero:string|null;complemento:string|null;recebedor:string|null}|null>(null);
  const [mostrarNotasColapsado, setMostrarNotasColapsado] = useState(false);
  // Feature 5 - Edit motorista
  const [editandoMotoristaId, setEditandoMotoristaId] = useState<string | null>(null);
  const [editandoMotoristaNome, setEditandoMotoristaNome] = useState('');
  const [editandoMotoristaVeiculo, setEditandoMotoristaVeiculo] = useState('');
  const [editandoMotoristaTelefone, setEditandoMotoristaTelefone] = useState('');

  // PDV (Venda Rapida) - fluxo simplificado de balcao
  const [mostrarPDV, setMostrarPDV] = useState(false);
  const [pdvNome, setPdvNome] = useState('');
  const [pdvTelefone, setPdvTelefone] = useState('');
  const [pdvItens, setPdvItens] = useState<Array<{ produto: Produto; quantidade: number; preco_custom?: number }>>([]);
  const [pdvStatusPagamento, setPdvStatusPagamento] = useState<'pago' | 'pendente'>('pago');
  const [pdvFormaPagamento, setPdvFormaPagamento] = useState<'pix' | 'dinheiro' | 'debito' | 'credito'>('pix');
  const [pdvParcelas, setPdvParcelas] = useState<number | null>(null);
  const [pdvBusca, setPdvBusca] = useState('');
  const [salvandoPDV, setSalvandoPDV] = useState(false);

  // Entregas parciais
  const [entregasParciais, setEntregasParciais] = useState<EntregaParcial[]>([]);
  const [mostrarRegistrarParcial, setMostrarRegistrarParcial] = useState(false);
  const [parcialQtds, setParcialQtds] = useState<Record<string, string>>({});
  const [parcialObs, setParcialObs] = useState('');
  const [salvandoParcial, setSalvandoParcial] = useState(false);
  // Mesmo modal pra REGISTRAR uma viagem feita ou PROGRAMAR uma futura.
  const [modoParcial, setModoParcial] = useState<'registrar' | 'programar'>('registrar');
  const [dataParcial, setDataParcial] = useState('');
  const [dataProximaParcial, setDataProximaParcial] = useState('');
  // Programar: data opcional pra uma 2a entrega com TUDO o que sobrar.
  const [dataRestanteParcial, setDataRestanteParcial] = useState('');
  const [acaoViagemId, setAcaoViagemId] = useState<string | null>(null);
  const [marcandoTudoEntregue, setMarcandoTudoEntregue] = useState(false);
  const [entregaParaCancelar, setEntregaParaCancelar] = useState<EntregaParcial | null>(null);
  const [cancelandoParcial, setCancelandoParcial] = useState(false);

  const carregarProdutos = useCallback(() => {
    fetch('/api/produtos')
      .then(r => r.json())
      .then(data => {
        const prods = (data.produtos || []).map((p: Produto) => ({
          ...p,
          estoque: p.estoque,
        }));
        setProdutos(prods);
        setLoading(false);
      })
      .catch(() => { setLoading(false); });
  }, []);

  useEffect(() => {
    carregarProdutos();
  }, [carregarProdutos]);

  const carregarMotoristas = useCallback(async () => {
    try {
      const res = await fetch('/api/motoristas', { cache: 'no-store' });
      const data = await res.json();
      setMotoristas(data.motoristas || []);
    } catch (e) {
      console.error('Erro ao carregar motoristas', e);
    }
  }, []);

  useEffect(() => {
    carregarMotoristas();
  }, [carregarMotoristas]);

  // Feature 3 - Load logo as base64 for print
  useEffect(() => {
    fetch('/logo.png')
      .then(r => r.blob())
      .then(blob => {
        const reader = new FileReader();
        reader.onloadend = () => setLogoBase64(reader.result as string);
        reader.readAsDataURL(blob);
      })
      .catch(() => {});
  }, []);

  const carregarHistorico = useCallback(async () => {
    setLoadingHistorico(true);
    try {
      const params = new URLSearchParams({ limite: '20', pagina: String(paginaHistorico) });
      if (buscaHistorico) params.set('busca', buscaHistorico);
      if (filtroStatus) params.set('status', filtroStatus);
      if (filtroDataDe) params.set('dataDe', filtroDataDe);
      if (filtroDataAte) params.set('dataAte', filtroDataAte);
      const res = await fetch(`/api/orcamentos?${params}`);
      const data = await res.json();
      // Defesa contra duplicacao por id (caso JOIN/agregacao crie linhas repetidas)
      const lista = (data.orcamentos || []) as OrcamentoSalvo[];
      const seenIds = new Set<string>();
      const unicos = lista.filter(o => { if (seenIds.has(o.id)) return false; seenIds.add(o.id); return true; });
      setOrcamentos(unicos);
      setTotalOrcamentos(data.total || 0);
    } catch (e) { console.error('Erro ao carregar historico', e); }
    setLoadingHistorico(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buscaHistorico, filtroStatus, filtroDataDe, filtroDataAte, paginaHistorico]);

  useEffect(() => {
    if (abaAtiva === 'historico') carregarHistorico();
  }, [abaAtiva, carregarHistorico]);

  // Restaura/persiste a preferencia de vista da aba Entregas
  useEffect(() => {
    const v = localStorage.getItem('do_vista_entregas');
    if (v === 'mapa' || v === 'lista') setVistaEntregas(v);
  }, []);
  useEffect(() => {
    localStorage.setItem('do_vista_entregas', vistaEntregas);
  }, [vistaEntregas]);

  // ===== Aba Clientes =====
  const carregarClientes = useCallback(async () => {
    setClientesLoading(true);
    try {
      const params = new URLSearchParams({ page: String(clientesPagina), limit: '50' });
      if (clientesBusca.trim()) params.set('search', clientesBusca.trim());
      params.set('ordem', clientesOrdem);
      if (clientesTagsFiltro.size > 0) params.set('tags', Array.from(clientesTagsFiltro).join(','));
      if (clientesMinValor.trim()) params.set('minValor', clientesMinValor.trim());
      if (clientesMaxValor.trim()) params.set('maxValor', clientesMaxValor.trim());
      const res = await fetch(`/api/clientes?${params}`, { cache: 'no-store' });
      const data = await res.json();
      setClientesLista((data.clientes || []) as ClienteListaItem[]);
      setClientesTotal(data.total || 0);
      setClientesTotalPages(data.total_pages || 1);
    } catch {
      setClientesLista([]);
      setClientesTotal(0);
      setClientesTotalPages(1);
    }
    setClientesLoading(false);
  }, [clientesPagina, clientesBusca, clientesOrdem, clientesTagsFiltro, clientesMinValor, clientesMaxValor]);

  // Busca com debounce de 300ms (tambem dispara ao abrir a aba / trocar pagina)
  useEffect(() => {
    if (abaAtiva !== 'clientes') return;
    const t = setTimeout(() => { carregarClientes(); }, 300);
    return () => clearTimeout(t);
  }, [abaAtiva, carregarClientes]);

  // Reset pagina pra 1 quando filtros mudam (evita ficar em pagina vazia)
  useEffect(() => {
    setClientesPagina(1);
  }, [clientesTagsFiltro, clientesMinValor, clientesMaxValor]);

  // Reset page to 1 when search/filter changes
  useEffect(() => {
    setPaginaHistorico(1);
  }, [buscaHistorico, filtroStatus, filtroDataDe, filtroDataAte]);

  // Produtos vendidos por metro (exceto ferro) entram no orcamento pela
  // Calculadora de Madeira — ficam fora do catalogo direto pra evitar
  // confusao, mas seguem visiveis/editaveis na aba Estoque.
  // Produtos vendidos por metro que sao da calculadora de madeira. Laje fica
  // de fora: "Mt. Linear Viga H8/H12" tambem sao vendidas por metro, mas
  // pertencem ao segmento de laje e tem seu proprio lugar (Batch D).
  const ehProdutoCalculadoraMadeira = (p: Produto) =>
    p.unidade === 'metro' && p.categoria !== 'Ferro' && p.categoria !== 'Laje';
  // Vigota treliçada entra so pela Calculadora de Laje > "Por vigotas", pra
  // sair com qtd x tamanho no papel da fabrica (antes ia por metro, sem medida).
  const ehVigotaLaje = (p: Produto) => p.categoria === 'Laje' && ehVigota(p.nome);
  // Ferro em metro (Ferro 10mm, Ferro 4,2mm) e so estoque: vende-se a barra,
  // o estribo pronto ou a calculadora de ferragem.
  const ehSoEstoque = (p: Produto) => p.vendavel === false;

  const categorias = ['Todas', ...Array.from(new Set(produtos.filter(p => !ehProdutoCalculadoraMadeira(p) && !ehSoEstoque(p) && !ehVigotaLaje(p)).map(p => p.categoria)))];

  const produtosFiltrados = produtos.filter(p => {
    if (ehProdutoCalculadoraMadeira(p) || ehSoEstoque(p) || ehVigotaLaje(p)) return false;
    const matchBusca = p.nome.toLowerCase().includes(busca.toLowerCase());
    const matchCategoria = categoriaSelecionada === 'Todas' || p.categoria === categoriaSelecionada;
    return matchBusca && matchCategoria;
  });

  // /?aba=entregas (atalho da Gestao > Rapido no celular).
  useEffect(() => {
    const aba = new URLSearchParams(window.location.search).get('aba');
    if (aba && (['produtos', 'orcamento', 'historico', 'clientes', 'ferragens', 'entregas', 'financeiro'] as string[]).includes(aba)) setAbaAtiva(aba as AbaKey);
  }, []);
  useEffect(() => {
    if (casoLancarLido.current || loading || produtos.length === 0) return;
    const id = new URLSearchParams(window.location.search).get('lancar');
    if (!id) return;
    casoLancarLido.current = true;
    (async () => {
      try {
        const r = await fetch(`/api/atendimento?caso=${encodeURIComponent(id)}`, { cache: 'no-store' });
        const d = await r.json();
        const caso = d?.caso;
        if (!caso) { setCasoLancarAviso('Venda da IA não encontrada.'); return; }
        const dados = (caso.dados || {}) as { itens?: Array<{ produto_id: string | null; quantidade: number; descricao: string; produto_nome: string | null }>; entrega?: string | null; endereco?: string | null; pagamento?: string | null; observacao?: string | null };
        const telefone = String(caso.telefone || caso.clientes?.telefone || '');
        const cli = telefone ? await buscarClientePorTelefoneExato(telefone) : null;
        if (cli) await aplicarClienteEncontrado(cli);
        else { setWhatsappCliente(telefone); setNomeCliente(String(caso.clientes?.nome || '')); }
        const faltando: string[] = [];
        const novos: ItemOrcamento[] = [];
        for (const it of dados.itens || []) {
          const p = it.produto_id ? produtos.find(x => x.id === it.produto_id) : null;
          if (p) novos.push({ produto: p, quantidade: Number(it.quantidade) || 1 });
          else faltando.push(`${it.quantidade}x ${it.descricao}`);
        }
        setItens(novos);
        if (dados.entrega === 'entrega' || dados.entrega === 'retirada') setTipoEntrega(dados.entrega);
        const pag = (dados.pagamento || '').toLowerCase();
        if (/pix/.test(pag)) setFormaPagamentoForm('pix'); else if (/dinheiro/.test(pag)) setFormaPagamentoForm('dinheiro');
        else if (/cart/.test(pag)) setFormaPagamentoForm('credito');
        setObservacoes([
          'Venda fechada pela IA no WhatsApp.',
          dados.observacao || '',
          dados.endereco ? `Endereço informado na conversa: ${dados.endereco}` : '',
          faltando.length ? `CONFERIR (não achei no catálogo): ${faltando.join('; ')}` : '',
        ].filter(Boolean).join(' '));
        setCasoLancarId(String(caso.id));
        setCasoLancarAviso(faltando.length
          ? `Venda da IA carregada. ${faltando.length} item(ns) não bateram com o catálogo — adicione à mão: ${faltando.join('; ')}.`
          : (caso.status !== 'aberto' ? 'Esta venda da IA já foi marcada como lançada/resolvida. Confira antes de salvar de novo.' : null));
        setAbaAtiva('orcamento');
        window.history.replaceState(null, '', window.location.pathname);
      } catch (e) {
        console.error('Erro ao carregar venda da IA', e);
        setCasoLancarAviso('Erro ao carregar a venda da IA.');
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, produtos]);

  useEffect(() => {
    fetch('/api/configuracoes?chave=desconto_profissional_pct', { cache: 'no-store' })
      .then(r => r.json()).then(d => setDescontoProfissionalPct(Number(String(d?.valor ?? '0').replace(',', '.')) || 0))
      .catch(() => {});
  }, []);
  useEffect(() => {
    const id = clienteEncontrado?.id;
    if (!id) { setClienteProfissional(null); return; }
    let vivo = true;
    fetch(`/api/clientes/${id}/tags`, { cache: 'no-store' }).then(r => r.json()).then(d => {
      if (!vivo) return;
      const tags = ((d?.tags ?? []) as Array<{ tag: string }>).map(t => t.tag);
      setClienteProfissional(tags.includes('empreiteiro') ? 'empreiteiro' : tags.includes('pedreiro') ? 'pedreiro' : null);
    }).catch(() => { if (vivo) setClienteProfissional(null); });
    return () => { vivo = false; };
  }, [clienteEncontrado?.id]);
  useEffect(() => {
    if (clienteProfissional && !editandoId && descontoProfissionalPct > 0 && descontoCustom === 0 && !descontoProfAplicado) {
      setDescontoModo('pct');
      setDescontoCustom(descontoProfissionalPct);
      setDescontoProfAplicado(true);
    }
    if (!clienteProfissional && descontoProfAplicado) {
      setDescontoCustom(0);
      setDescontoProfAplicado(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clienteProfissional, editandoId, descontoProfissionalPct]);

  const copiarListaProfissionais = async () => {
    const linhas = clientesLista.map(c => `${c.nome || 'Cliente'} — ${formatarTelefoneBR(c.telefone)}`);
    try { await navigator.clipboard.writeText(linhas.join('\n')); setCopiouLista(true); setTimeout(() => setCopiouLista(false), 2000); } catch { /* sem clipboard */ }
  };

  const adicionarItem = (produto: Produto) => {
    setItens(prev => {
      const existing = prev.find(i => i.produto.id === produto.id);
      if (existing) return prev.map(i => i.produto.id === produto.id ? { ...i, quantidade: i.quantidade + 1 } : i);
      return [...prev, { produto, quantidade: 1 }];
    });
  };

  const PRECO_MEIO_M3 = 120;
  const PRODUTOS_MEIO_M3 = ['areia', 'pedrisco', 'po de pedra', 'pó de pedra', 'pedra brita', 'brita'];
  const isMeioM3Produto = (produto: Produto) => {
    const nome = produto.nome.toLowerCase();
    return produto.unidade === 'm³' &&
      PRODUTOS_MEIO_M3.some(n => nome.includes(n)) &&
      !nome.includes('ensacada');
  };

  // Carrega enderecos do cliente pra alimentar o picker. Falha silenciosa
  // (sem alerta) — o picker cai pro modo 'novo' / fallback automaticamente
  // quando enderecosDoCliente.length === 0.
  // `ajustar` mexe na lista antes de gravar no estado (gravar uma vez so, ja
  // completa — ver editarOrcamento).
  const carregarEnderecosDoCliente = useCallback(async (
    clienteId: string,
    ajustar?: (lista: EnderecoClienteUI[]) => EnderecoClienteUI[],
  ) => {
    try {
      const res = await fetch(`/api/clientes/${clienteId}/enderecos`, { cache: 'no-store' });
      const data = await res.json();
      const brutos = (data?.enderecos || []) as EnderecoClienteUI[];
      const enderecos = ajustar ? ajustar(brutos) : brutos;
      setEnderecosDoCliente(enderecos);
      return enderecos;
    } catch (e) {
      console.error('Erro ao carregar enderecos do cliente', e);
      setEnderecosDoCliente([]);
      return [] as EnderecoClienteUI[];
    }
  }, []);

  // Busca o cliente cujo telefone e EXATAMENTE o digitado (ignorando o 55
  // do DDI). A API busca por "contem", entao um numero cadastrado errado com
  // digito a mais (ex.: 1193757846363) contem o certo (11937578463) e vinha
  // primeiro na lista — o form trocava o numero certo pelo errado. Tambem
  // evita preencher com um cliente qualquer enquanto o numero esta pela
  // metade (a busca dispara a partir de 8 digitos).
  const buscarClientePorTelefoneExato = useCallback(async (digits: string) => {
    const semDDI = (t: string) => {
      const d = (t || '').replace(/\D/g, '');
      return d.length >= 12 && d.startsWith('55') ? d.slice(2) : d;
    };
    const alvo = semDDI(digits);
    const r = await fetch(`/api/clientes?telefone=${encodeURIComponent(alvo)}&limite=50`, { cache: 'no-store' });
    const data = await r.json();
    const lista: any[] = data.clientes || [];
    // Numero antigo do cliente (telefones_extras) tambem acha a pessoa — e o
    // form passa a usar o principal, que e o que recebe as mensagens.
    return lista.find(c => semDDI(c.telefone) === alvo)
      ?? lista.find(c => (c.telefones_extras || []).some((t: string) => semDDI(t) === alvo))
      ?? null;
  }, []);

  // Preenche o form com um cliente achado pelo telefone. Isto vivia COPIADO em
  // tres buscas, e as copias divergiram: o campo "Numero do cliente" nunca
  // carregava os enderecos (enderecos_clientes). O cliente aparecia como
  // encontrado, o picker ficava vazio, e o form dizia "Informe o endereco de
  // entrega antes de salvar" — obrigando a cadastrar de novo um endereco que
  // ja existia. Uma das copias ja tinha sido corrigida antes; as outras nao.
  // Agora as tres chamam esta.
  const aplicarClienteEncontrado = useCallback(async (cli: any) => {
    setClienteEncontrado(cli);
    setClienteNomeNovo(cli.nome);
    setClienteTelefoneNovo(cli.telefone);
    setNomeCliente(cli.nome);
    setWhatsappCliente(cli.telefone);
    if (cli.cep) { setCepDestino(cli.cep); setBuscaEndereco(cli.cep); }
    if (cli.endereco) setEnderecoViaCEP(cli.endereco);
    if (cli.numero) setNumeroEndereco(cli.numero);
    if (cli.complemento) setComplementoEndereco(cli.complemento);
    if (cli.recebedor) setRecebedor(cli.recebedor);
    const ends = await carregarEnderecosDoCliente(cli.id);
    const padrao = ends.find(e => e.is_padrao) ?? ends[0];
    if (padrao) {
      setEnderecoIdSelecionado(padrao.id);
      setModoEndereco('existente');
      // Espelha o endereco escolhido nos campos de preview/frete — o mesmo que
      // acontece quando ele e escolhido a mao no seletor.
      if (padrao.cep) { setCepDestino(padrao.cep.replace(/\D/g, '')); setBuscaEndereco(padrao.cep); }
      setEnderecoViaCEP([padrao.rua, padrao.bairro, padrao.cidade ? `${padrao.cidade}-${padrao.estado || ''}` : null].filter(Boolean).join(', '));
      setNumeroEndereco(padrao.numero || '');
      setComplementoEndereco(padrao.complemento || '');
    } else {
      setEnderecoIdSelecionado(null);
      setModoEndereco('novo');
    }
  }, [carregarEnderecosDoCliente]);

  // Busca por nome ou telefone pro campo unico do orcamento. Telefone
  // digitado com mascara vira so digitos; virgula e parenteses quebram o
  // filtro .or() do Supabase, entao saem.
  useEffect(() => {
    const bruto = buscaClienteForm.trim();
    const soNumero = /^[\d\s()+.-]+$/.test(bruto);
    const termo = soNumero ? bruto.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '') : bruto.replace(/[,()]/g, ' ').trim();
    if (termo.length < (soNumero ? 4 : 2)) { setResultadosClienteForm([]); return; }
    let cancelado = false;
    setBuscandoClienteForm(true);
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/clientes?busca=${encodeURIComponent(termo)}&limite=8`, { cache: 'no-store' });
        const data = await r.json();
        if (!cancelado) setResultadosClienteForm(data.clientes || []);
      } catch { if (!cancelado) setResultadosClienteForm([]); }
      if (!cancelado) setBuscandoClienteForm(false);
    }, 300);
    return () => { cancelado = true; clearTimeout(t); };
  }, [buscaClienteForm]);

  const escolherClienteForm = async (cli: any) => {
    setBuscaClienteForm('');
    setResultadosClienteForm([]);
    setModoNovoCliente(false);
    await aplicarClienteEncontrado(cli);
  };

  // "Trocar": volta o bloco de cliente pra busca, sem mexer nos itens.
  const trocarClienteForm = () => {
    setClienteEncontrado(null);
    setNomeCliente('');
    setWhatsappCliente('');
    setClienteNomeNovo('');
    setClienteTelefoneNovo('');
    setRecebedor('');
    setEnderecosDoCliente([]);
    setEnderecoIdSelecionado(null);
    setModoEndereco('novo');
    setModoNovoCliente(false);
  };

  // Comecar cliente novo a partir do que foi digitado na busca.
  const iniciarClienteNovo = () => {
    const bruto = buscaClienteForm.trim();
    const soNumero = /^[\d\s()+.-]+$/.test(bruto);
    trocarClienteForm();
    setModoNovoCliente(true);
    if (soNumero) { setWhatsappCliente(bruto); setClienteTelefoneNovo(bruto); }
    else if (bruto) { setNomeCliente(bruto); setClienteNomeNovo(bruto); }
    setBuscaClienteForm('');
    setResultadosClienteForm([]);
  };

  // Abre o sub-picker de troca de endereco no modal de detalhe. Carrega
  // os enderecos do cliente do orcamento atual (se houver).
  const abrirTrocaEndereco = async () => {
    if (!orcamentoDetalhe?.clientes?.id) return;
    setMostrarTrocaEndereco(true);
    try {
      const res = await fetch(`/api/clientes/${orcamentoDetalhe.clientes.id}/enderecos`, { cache: 'no-store' });
      const data = await res.json();
      setEnderecosDetalhe((data?.enderecos || []) as EnderecoClienteUI[]);
    } catch (e) {
      console.error('Erro ao carregar enderecos pra troca', e);
      setEnderecosDetalhe([]);
    }
  };

  // PATCH /api/orcamentos/[id] com endereco_id e recarrega o detalhe.
  const trocarEnderecoDetalhe = async (novoEnderecoId: string) => {
    if (!orcamentoDetalhe) return;
    setTrocandoEndereco(true);
    try {
      const res = await fetch(`/api/orcamentos/${orcamentoDetalhe.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endereco_id: novoEnderecoId }),
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok || data?.error) {
        alert(data?.error || 'Erro ao trocar endereco');
      } else {
        setMostrarTrocaEndereco(false);
        await abrirDetalhe(orcamentoDetalhe.id);
      }
    } catch (e) {
      console.error('Erro ao trocar endereco', e);
      alert('Erro ao trocar endereco');
    }
    setTrocandoEndereco(false);
  };

  const adicionarMeioMetro = (produto: Produto) => {
    const idMeio = produto.id + '-meio';
    setItens(prev => {
      const existing = prev.find(i => i.produto.id === idMeio);
      if (existing) return prev.map(i => i.produto.id === idMeio ? { ...i, quantidade: parseFloat((i.quantidade + 0.5).toFixed(1)) } : i);
      const prodMeio: Produto = { ...produto, id: idMeio, nome: produto.nome + ' (½ m³)' };
      return [...prev, { produto: prodMeio, quantidade: 0.5, preco_custom: PRECO_MEIO_M3 / 0.5, avulso: true }];
    });
  };

  const adicionarItensAvulsos = (itens: Array<{nome: string; quantidade: number; preco: number; preco_custo?: number; especificacoes?: string; unidade?: string; detalhamento_ferro?: Array<{ tipo_ferro: string; metros: number }>}>) => {
    itens.forEach(item => {
      const produtoAvulso: Produto = {
        id: 'ferro-' + Date.now() + '-' + Math.random().toString(36).slice(2,7),
        nome: item.nome,
        preco: item.preco,
        preco_custo: item.preco_custo || 0,
        estoque: 0,
        estoque_minimo: 0,
        abaixo_minimo: false,
        // Pecas (coluna/viga...) vao em metros; sapata vai em unidade.
        unidade: item.unidade || 'm',
        categoria: 'Ferro',
        codigo: '',
      };
      const novoItem: ItemOrcamento = {
        produto: produtoAvulso,
        quantidade: item.quantidade,
        avulso: true,
        preco_custom: item.preco,
        obs: item.especificacoes,
        detalhamento_ferro: item.detalhamento_ferro,
      };
      setItens(prev => [...prev, novoItem]);
    });
  };

  // Calculadora de Madeira: adiciona um item AVULSO (igual as ferragens) com
  // o detalhe do corte embutido no nome — "3x Viga Cambara 5x11 de 7m" — pra
  // o deposito saber as medidas a cortar. O detalhe sobrevive a persistencia
  // (orcamento_itens nao tem coluna propria) e aparece no pedido e nas
  // impressoes. Cada corte vira uma linha propria (id sintetico unico), entao
  // dois cortes do mesmo produto nao se fundem. Custo = snapshot do catalogo
  // (CMV via "Opcao B"); madeira e sob_demanda, logo nao mexe em estoque.
  const adicionarMadeiraCalculada = (produtoId: string, qtdPecas: number, metrosPorPeca: number, metrosTotal: number) => {
    const produto = produtos.find(p => p.id === produtoId);
    if (!produto || metrosTotal <= 0) return;
    const comprimentoLabel = String(metrosPorPeca).replace('.', ',');
    const nome = `${qtdPecas}× ${produto.nome} de ${comprimentoLabel}m`;
    const itemMadeira: Produto = {
      id: 'madeira-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      nome,
      preco: produto.preco,
      preco_custo: produto.preco_custo || 0,
      estoque: 0,
      estoque_minimo: 0,
      abaixo_minimo: false,
      unidade: produto.unidade,
      categoria: produto.categoria,
      codigo: '',
    };
    setItens(prev => [...prev, {
      produto: itemMadeira,
      quantidade: metrosTotal,
      avulso: true,
      preco_custom: produto.preco,
    }]);
  };

  const removerItem = (produtoId: string) => {
    setItens(prev => {
      const existing = prev.find(i => i.produto.id === produtoId);
      if (existing && existing.quantidade > 1)
        return prev.map(i => i.produto.id === produtoId ? { ...i, quantidade: i.quantidade - 1 } : i);
      return prev.filter(i => i.produto.id !== produtoId);
    });
  };

  // Feature 11 - Set exact quantity
  const setQuantidade = (produtoId: string, qty: number) => {
    if (qty <= 0) {
      setItens(prev => prev.filter(i => i.produto.id !== produtoId));
      return;
    }
    setItens(prev => {
      const existing = prev.find(i => i.produto.id === produtoId);
      if (existing) return prev.map(i => i.produto.id === produtoId ? { ...i, quantidade: qty } : i);
      return prev;
    });
  };

  // Preco unitario editavel por item. Grava em preco_custom (ja respeitado
  // em subtotal, envio e mensagem via `preco_custom ?? produto.preco`).
  // Passar null/valor igual ao preco do catalogo limpa o override.
  const setPrecoCustom = (produtoId: string, preco: number | null) => {
    setItens(prev => prev.map(i => {
      if (i.produto.id !== produtoId) return i;
      const limpo: ItemOrcamento = { ...i };
      if (preco === null || preco === i.produto.preco) {
        delete limpo.preco_custom;
        return limpo;
      }
      limpo.preco_custom = preco;
      return limpo;
    }));
  };

  const getQuantidade = (produtoId: string) => itens.find(i => i.produto.id === produtoId)?.quantidade || 0;

  const subtotal = itens.reduce((acc, item) => acc + ((item.preco_custom ?? item.produto.preco) * item.quantidade), 0);
  // Frete opcional: soma DEPOIS do desconto (desconto e so sobre produtos).
  const totalFrete = tipoEntrega === 'entrega' && valorFrete > 0 ? Math.round(valorFrete * 100) / 100 : 0;
  const total = subtotal;
  const totalProdutosFinal = descontoCustom > 0 ? total * (1 - descontoCustom / 100) : total;
  const totalFinal = totalProdutosFinal + totalFrete;

  // Sugestao de frete pelo endereco selecionado no form (o mesmo que vai no
  // pedido). Monta o texto do endereco e pede a distancia ao /api/frete.
  const calcularSugestaoFrete = async () => {
    const montar = (e: { rua?: string | null; numero?: string | null; bairro?: string | null; cidade?: string | null; estado?: string | null; cep?: string | null }) =>
      [e.rua && e.numero ? `${e.rua}, ${e.numero}` : e.rua, e.bairro, e.cidade && e.estado ? `${e.cidade} - ${e.estado}` : e.cidade, e.cep]
        .filter(Boolean).join(', ');
    let enderecoTxt = '';
    const existente = modoEndereco === 'existente' && enderecoIdSelecionado
      ? enderecosDoCliente.find(e => e.id === enderecoIdSelecionado)
      : undefined;
    if (existente) enderecoTxt = montar(existente);
    else if (modoEndereco === 'novo' && enderecoNovoForm.rua.trim()) enderecoTxt = montar(enderecoNovoForm);
    else if (ruaDestino.trim()) enderecoTxt = montar({ rua: ruaDestino, numero: numeroEndereco, bairro: bairroDestino, cidade: cidadeDestino, estado: estadoDestino, cep: cepDestino });
    const cepSo = cepDestino.replace(/\D/g, '');
    if (!enderecoTxt && cepSo.length !== 8) {
      setErroSugestaoFrete('Escolha o endereço de entrega primeiro.');
      return;
    }
    setCalculandoFrete(true);
    setErroSugestaoFrete('');
    try {
      const res = await fetch('/api/frete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(enderecoTxt ? { endereco: enderecoTxt } : { cep: cepSo }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.frete_sugerido !== 'number') {
        setFreteSugestao(null);
        setErroSugestaoFrete(data.error || 'Não foi possível calcular a distância.');
        return;
      }
      setFreteSugestao(data);
    } catch {
      setErroSugestaoFrete('Erro ao calcular o frete.');
    } finally {
      setCalculandoFrete(false);
    }
  };

  // No modo R$ o desconto e um VALOR fixo. O total aplica sempre a %, entao
  // a % precisa acompanhar o total — senao R$ 50 digitado vira "4,35%" e,
  // ao mexer nos itens, passa a dar outro valor em reais.
  useEffect(() => {
    if (descontoModo !== 'valor' || total <= 0) return;
    const pct = Math.min(100, (descontoValorInput / total) * 100);
    if (Math.abs(pct - descontoCustom) > 1e-9) setDescontoCustom(pct);
  }, [descontoModo, descontoValorInput, total, descontoCustom]);

  const pesoTotal = itens.reduce((acc, item) => {
    const unitLower = item.produto.unidade.toLowerCase();
    return acc + ((PESO_MEDIO_KG[unitLower] || 5) * item.quantidade);
  }, 0);

  const buscarEnderecoCEP = useCallback(async (cep: string) => {
    const cepLimpo = cep.replace(/\D/g, '');
    if (cepLimpo.length !== 8) return;
    try {
      const res = await fetch(`https://viacep.com.br/ws/${cepLimpo}/json/`);
      const data = await res.json();
      if (!data.erro) {
        // Popula campos separados (source-of-truth do Step 4) E mantem
        // enderecoViaCEP concatenado em paralelo durante o deploy gap
        // (Tarefa 3 ainda envia cliente_endereco legacy ate Tarefa 4
        // ignorar). Pode ser removido junto com cliente_endereco quando
        // o legacy sair do payload.
        setRuaDestino(data.logradouro || '');
        setBairroDestino(data.bairro || '');
        setCidadeDestino(data.localidade || '');
        setEstadoDestino(data.uf || '');
        setEnderecoViaCEP(`${data.logradouro}, ${data.bairro}, ${data.localidade}-${data.uf}`);
      }
    } catch {}
  }, []);

  // Metros de ferragem no pedido em construcao = metro linear das pecas
  // montadas (mesma metrica da fila: quantidade dos itens que sao ferragem).
  // Itens da calculadora carregam detalhamento_ferro e tem quantidade em
  // metros; nao somar o detalhamento (isso e o ferro total, nao a peca).
  const metrosFerragemCarrinho = itens.reduce((s, it) => {
    // Sapata da calculadora tem detalhamento mas quantidade em unidades: nao
    // e metro linear de peca, entao fica fora (mesma regra da fila).
    const ehFerragem = Boolean((it as { detalhamento_ferro?: unknown[] }).detalhamento_ferro) && it.produto.unidade === 'm';
    return s + (ehFerragem ? (Number(it.quantidade) || 0) : 0);
  }, 0);

  // Degrau por volume (src/lib/ferragem-preco.ts): quando o total de metros
  // de ferragem do pedido cruza 40m/100m, TODAS as linhas da calculadora
  // adicionadas nesta sessao ('ferro-...') passam pro preco do degrau — e
  // voltam se uma linha for removida. Linhas carregadas de pedido existente
  // ('avulso-...') nao sao mexidas: editar endereco nao pode mudar preco
  // de venda ja fechada.
  useEffect(() => {
    setItens(prev => {
      let mudou = false;
      const novo = prev.map(it => {
        if (!it.detalhamento_ferro || !it.produto.id.startsWith('ferro-')) return it;
        const spec = parseNomeFerragem(it.produto.nome);
        if (!spec) return it;
        const preco = precoFerragemPorMetro(spec.medida, spec.barras, spec.espacamento, metrosFerragemCarrinho);
        if (it.preco_custom === preco) return it;
        mudou = true;
        return { ...it, preco_custom: preco, produto: { ...it.produto, preco } };
      });
      return mudou ? novo : prev;
    });
  }, [metrosFerragemCarrinho]);

  // Projeta quando a ferragem deste pedido ficaria pronta, se entrasse na
  // fila agora. Recalcula quando muda o total de metros no carrinho.
  useEffect(() => {
    if (metrosFerragemCarrinho <= 0) { setPrevisaoFechar(null); return; }
    let cancelado = false;
    fetch(`/api/ferragem/fila?novo_metros=${metrosFerragemCarrinho}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(d => { if (!cancelado && d.projecao_novo_pedido) setPrevisaoFechar(d.projecao_novo_pedido); })
      .catch(() => {});
    return () => { cancelado = true; };
  }, [metrosFerragemCarrinho]);

  useEffect(() => {
    if (abaAtiva === 'ferragens') {
      carregarFerragens();
      carregarFerragensProducao();
      carregarFerragensProntas();
      carregarFerragemFila();
    }
    if (abaAtiva === 'entregas') {
      fetch('/api/configuracoes?chave=entregas_capacidade_periodo', { cache: 'no-store' })
        .then(r => r.json()).then(d => setCapacidadePeriodo(Number(d?.valor) || 8)).catch(() => {});
      fetch('/api/entregas/sem-data', { cache: 'no-store' })
        .then(r => r.json()).then(d => setEntregasSemData(d.entregas || [])).catch(() => setEntregasSemData([]));
      // Load retiradas pendentes
      carregarRetiradas();
    }  }, [abaAtiva]);

  // Smart address search - CEP only (street names must be picked from dropdown).
  // Frete desabilitado: apenas resolve o endereco via ViaCEP.
  const buscarEnderecoSmart = async (input: string) => {
    const cleaned = input.replace(/\D/g, '');
    if (cleaned.length !== 8 || !/^\d{8}$/.test(cleaned)) {
      setErroFrete('Para endereço por nome de rua, selecione uma sugestão do menu. O botão Buscar funciona apenas com CEP (8 dígitos).');
      return;
    }
    setCepDestino(cleaned);
    setBuscaEndereco(input);
    setErroFrete('');
    setBuscandoEndereco(true);
    try {
      const viaRes = await fetch(`https://viacep.com.br/ws/${cleaned}/json/`);
      const viaData = await viaRes.json();
      if (viaData.erro) {
        setErroFrete('CEP não encontrado.');
      } else {
        setRuaDestino(viaData.logradouro || '');
        setBairroDestino(viaData.bairro || '');
        setCidadeDestino(viaData.localidade || '');
        setEstadoDestino(viaData.uf || '');
        setEnderecoViaCEP(`${viaData.logradouro}, ${viaData.bairro}, ${viaData.localidade}-${viaData.uf}`);
      }
    } catch {
      setErroFrete('Erro ao buscar CEP.');
    }
    setBuscandoEndereco(false);
  };

  const resetarFormulario = () => {
    setItens([]);
    setNomeCliente('');
    setWhatsappCliente('');
    setCepDestino('');
    setDataEntrega('');
    setPeriodoEntrega('');
    setDataRetirada('');
    setNumeroEndereco('');
    setComplementoEndereco('');
    setRecebedor('');
    setObservacoes('');
    setBuscaEndereco('');
    setEnderecoViaCEP('');
    setTipoEntrega('retirada');
    setStatusPedidoForm('orcamento');
    setCondicaoPagamentoForm('a_vista');
    setVencimentoForm('');
    setFormaPagamentoForm('');
    setFonteVenda('');
    setDescontoCustom(0);
    setDescontoValorInput(0);
    setDescontoModo('pct');
    setValorFrete(0);
    setFreteSugestao(null);
    setErroSugestaoFrete('');
    setSugestoesEndereco([]);
    setMostrandoSugestoes(false);
    setErroFrete('');
    setEditandoId(null);
    setClienteEncontrado(null);
    setBuscaClienteForm('');
    setResultadosClienteForm([]);
    setModoNovoCliente(false);
    setBuscaProdutoForm('');
    setMostrarSimulador(false);
    setEtapaOrcamento('catalogo');
    setEnderecosDoCliente([]);
    setEnderecoIdSelecionado(null);
    setModoEndereco('existente');
    setEnderecoNovoForm(ENDERECO_NOVO_VAZIO);
    setRuaDestino('');
    setBairroDestino('');
    setCidadeDestino('');
    setEstadoDestino('');
    setApelidoEndereco('');
  };

  // Cancelar edicao: limpa form + volta pra aba Historico (mesmo destino
  // do "salvar em edicao" pra o user nao ficar olhando form em branco).
  const cancelarEdicao = () => {
    resetarFormulario();
    setAbaAtiva('historico');
  };

  // statusForcado: "Salvar e confirmar venda" do painel lateral — o cliente ja
  // fechou, entao salva direto como Entrega/Retirada Pendente sem passar
  // pelo orcamento.
  const salvarEGerarOrcamento = async (statusForcado?: string) => {
    const statusBase = statusForcado || statusPedidoForm || 'orcamento';
    // Pedido confirmado que mudou de retirada pra entrega (ou o contrario):
    // o status pendente acompanha — mesma regra do servidor.
    const statusFinal = tipoEntrega === 'entrega' && statusBase === 'retirada_pendente' ? 'entrega_pendente'
      : tipoEntrega === 'retirada' && statusBase === 'entrega_pendente' ? 'retirada_pendente'
      : statusBase;
    // Venda confirmada de entrega sem data: a atendente esquecia. Pergunta
    // antes, como no "Confirmar venda" do detalhe. OK segue sem data (cliente
    // vai confirmar com o pedreiro).
    // Sem data so com motivo (29/10): pedido fechado sem data e sem porque
    // virava "fantasma" — conta no faturamento e ninguem sabe se vai sair.
    // Entrega com data e ainda por sair precisa de periodo (08/11/2026): e
    // ele que mostra se o dia ainda tem vaga.
    if (tipoEntrega === 'entrega' && dataEntrega && !periodoEntrega && (statusFinal === 'entrega_pendente' || statusFinal === 'entrega_parcial')) {
      alert('Escolha o período da entrega: manhã (8h–12h) ou tarde (13h–17h).');
      return;
    }
    let motivoSemData: string | null = null;
    if (tipoEntrega === 'entrega' && !dataEntrega && STATUS_VENDA_CONFIRMADA.includes(statusFinal)) {
      const m = window.prompt('Esta entrega está sem data.\n\nPor que ainda não tem data? (ex.: cliente vai procurar pedreiro, obra ainda não começou, agenda depois de pagar)\n\nEscreva o motivo para salvar sem data, ou cancele para voltar e preencher a data.');
      if (m === null) return;
      if (!m.trim()) { alert('Escreva o motivo de estar sem data, ou volte e preencha a data.'); return; }
      motivoSemData = m.trim();
    }
    setSalvandoOrcamento(true);
    setOrcamentoSalvo(null);
    try {
      // Endereco agora vive exclusivamente em enderecos_clientes via
      // endereco_id ou endereco_novo (resolvidos logo abaixo). Os campos
      // cliente_cep/endereco/numero/complemento legacy nao sao mais
      // enviados — backend ja parou de usa-los no Step 4. States internos
      // (cepDestino, enderecoViaCEP, etc.) ficam, alimentam o form e o
      // payload endereco_novo.
      const payload: Record<string, unknown> = {
        cliente_nome: nomeCliente || 'Cliente',
        cliente_telefone: whatsappCliente || '00000000000',
        cliente_recebedor: recebedor || null,
        observacoes: observacoes || null,
        tipo_entrega: tipoEntrega,
        valor_frete: totalFrete,
        subtotal,
        total: totalFinal,
        desconto_percentual: descontoCustom > 0 ? descontoCustom : 0,
        // No modo R$ grava o valor DIGITADO (em centavos), nao total-totalFinal:
        // ruido de ponto flutuante quebraria a deteccao do modo ao reabrir.
        desconto_valor: descontoCustom > 0
          ? (descontoModo === 'valor' ? Math.round(descontoValorInput * 100) / 100 : (total - totalProdutosFinal))
          : 0,
        data_entrega: tipoEntrega === 'entrega' && dataEntrega ? dataEntrega : null,
        periodo_entrega: tipoEntrega === 'entrega' && dataEntrega && periodoEntrega ? periodoEntrega : null,
        ...(motivoSemData ? { motivo_sem_data: motivoSemData } : {}),
            observacoes_entrega: tipoEntrega === 'retirada' && dataRetirada ? `*Retirada na loja:* ${new Date(dataRetirada + 'T12:00:00').toLocaleDateString('pt-BR')}` : '',
            data_retirada: tipoEntrega === 'retirada' && dataRetirada ? dataRetirada : null,
            fonte: fonteVenda || null,
        // Na EDICAO so manda status quando e "Salvar e confirmar venda": sem o
        // seletor, o status do form e o de quando a edicao abriu, e reenvia-lo
        // desfazia o que mudou no meio (pedido entregue voltava a pendente).
        // A troca retirada<->entrega e tratada no servidor pelo tipo_entrega.
        ...(editandoId && !statusForcado ? {} : { status: statusFinal }),
        condicao_pagamento: condicaoPagamentoForm || 'a_vista',
        vencimento: condicaoPagamentoForm === 'prazo' && vencimentoForm ? vencimentoForm : null,
        forma_pagamento: formaPagamentoForm || null,
        criado_por: user?.id ?? null,
        itens: itens.map(i => ({
          // Identidade do item existente (edicao): faz o backend ATUALIZAR no
          // lugar em vez de apagar+reinserir, preservando quantidade_entregue e
          // a FK de entregas_parciais_itens. Itens novos nao tem — viram INSERT.
          ...(i.orcamento_item_id ? { orcamento_item_id: i.orcamento_item_id } : {}),
          // Laje usa id sintetico na UI mas persiste o produto_id real
          // (produto_id_real), como a antiga Calculadora de Laje gravava.
          produto_id: i.produto_id_real ?? (i.avulso ? null : i.produto.id),
          produto_nome: i.produto.nome,
          quantidade: i.quantidade,
          unidade: i.produto.unidade,
          preco_unitario: i.preco_custom ?? i.produto.preco,
          preco_custo: i.produto.preco_custo || 0,
          // Detalhamento por tipo de ferro (Batch B Fase 2): so vai pra
          // itens gerados pela calculadora de ferragem. Backend persiste
          // em ferragem_consumo; payloads sem o campo seguem inalterados.
          ...(i.detalhamento_ferro ? { detalhamento_ferro: i.detalhamento_ferro } : {}),
          // Dados tecnicos do ambiente (Batch D): so vao nos itens de kit de
          // laje. Backend persiste em laje_detalhes e imprime pra fabrica.
          ...(i.laje_detalhes ? { laje_detalhes: i.laje_detalhes } : {}),
        })),
      };

      // Resolve endereco do orcamento (Step 4 Tarefa 3):
      // 1. enderecoIdSelecionado set + modo='existente' -> body.endereco_id
      //    (picker, cliente escolheu existente).
      // 2. modo='novo' COM enderecoNovoForm preenchido -> body.endereco_novo
      //    a partir do sub-form do picker (cliente existente clicou
      //    "+ Novo endereço").
      // 3. Cliente novo / sem enderecos cadastrados -> body.endereco_novo
      //    a partir dos campos separados do form principal
      //    (ruaDestino/numeroEndereco/etc., Step 4 Tarefa 2).
      //
      // Campos cliente_* legacy continuam no payload em paralelo durante
      // o deploy gap entre essa Tarefa 3 e a Tarefa 4 (backend ignorar).
      // Limpeza fica pra sessao futura junto com o drop de clientes.endereco.
      if (tipoEntrega === 'entrega') {
        if (enderecoIdSelecionado && modoEndereco === 'existente') {
          payload.endereco_id = enderecoIdSelecionado;
        } else if (
          enderecosDoCliente.length > 0 &&
          modoEndereco === 'novo' &&
          enderecoNovoForm.rua.trim() &&
          enderecoNovoForm.numero.trim()
        ) {
          payload.endereco_novo = {
            apelido: enderecoNovoForm.apelido || null,
            cep: enderecoNovoForm.cep || null,
            rua: enderecoNovoForm.rua,
            numero: enderecoNovoForm.numero,
            complemento: enderecoNovoForm.complemento || null,
            bairro: enderecoNovoForm.bairro || null,
            cidade: enderecoNovoForm.cidade || null,
            estado: enderecoNovoForm.estado || null,
          };
        } else if (ruaDestino.trim() && numeroEndereco.trim()) {
          payload.endereco_novo = {
            apelido: apelidoEndereco || null,
            cep: cepDestino || null,
            rua: ruaDestino,
            numero: numeroEndereco,
            complemento: complementoEndereco || null,
            bairro: bairroDestino || null,
            cidade: cidadeDestino || null,
            estado: estadoDestino || null,
          };
        }
      }

      let savedId: string | null = null;
      if (editandoId) {
        const res = await fetch(`/api/orcamentos/${editandoId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        // Antes o sucesso era decidido so por `data.codigo`; num 500/400 o
        // corpo traz `{ error }` sem codigo e o salvamento falhava em silencio
        // (nenhum alerta). Agora surfa o erro do backend pro usuario.
        if (!res.ok || data?.error) {
          setSalvandoOrcamento(false);
          alert(data?.error || 'Erro ao salvar o pedido.');
          return;
        }
        if (data.codigo || data.id) {
          savedId = data.id || editandoId;
          resetarFormulario();
        }
      } else {
        const res = await fetch('/api/orcamentos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data?.error) {
          setSalvandoOrcamento(false);
          alert(data?.error || 'Erro ao salvar o pedido.');
          return;
        }
        if (data.codigo) {
          savedId = data.id;
          resetarFormulario();
        }
      }
      setSalvandoOrcamento(false);
      if (savedId) {
        // Venda da IA: marca o caso do kanban como lancado (some da coluna).
        if (casoLancarId) {
          fetch('/api/atendimento', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: casoLancarId, orcamento_id: savedId }) })
            .catch(e => console.error('Erro ao marcar venda da IA como lancada', e));
          setCasoLancarId(null);
          setCasoLancarAviso(null);
        }
        // Criacao OU edicao: abre o modal de detalhe pra os atalhos de
        // gestao (WhatsApp, imprimir, status). Fluxo unificado pedido
        // pelo Roger — o atalho de WhatsApp pos-edicao economiza um
        // clique vs ir pra aba Historico e buscar o pedido manualmente.
        carregarHistorico();
        if (STATUS_VENDA_CONFIRMADA.includes(statusFinal)) { setVendaConfirmadaId(savedId); carregarProdutos(); }
        abrirDetalhe(savedId);
      }
    } catch (e) {
      console.error('Erro ao salvar orcamento', e);
      setSalvandoOrcamento(false);
    }
  };

;

  // Feature 9 - Reschedule delivery
  const reagendarEntrega = async (id: string, novaData: string) => {
    if (!novoPeriodoEntrega) { alert('Escolha o período da entrega: manhã (8h–12h) ou tarde (13h–17h).'); return; }
    try {
      const res = await fetch(`/api/orcamentos/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data_entrega: novaData, periodo_entrega: novoPeriodoEntrega, reagendar: true }),
      });
      if (res.ok) {
        setMostrarReagendar(false);
        setReagendandoId(null);
        setNovaDataEntrega('');
        setNovoPeriodoEntrega('');
        if (orcamentoDetalhe && orcamentoDetalhe.id === id) {
          setOrcamentoDetalhe({ ...orcamentoDetalhe, data_entrega: novaData, periodo_entrega: novoPeriodoEntrega, reagendamentos: (orcamentoDetalhe.reagendamentos || 0) + 1 });
        }
        carregarHistorico();
        if (abaAtiva === 'entregas') carregarEntregasDia();
        alert('Entrega reagendada com sucesso!');
      }
    } catch (e) { console.error('Erro ao reagendar', e); alert('Erro ao reagendar entrega.'); }
  };

  // Endereco do pedido: o gravado nele (endereco_completo); o do cadastro do
  // cliente so pra pedido antigo sem endereco proprio.
  const enderecoDoPedido = (d: OrcamentoDetalhe): string => {
    const ec = d.endereco_completo;
    const cl = d.clientes;
    const partes = ec
      ? [ec.rua, ec.numero ? `nº ${ec.numero}` : '', ec.complemento, ec.bairro, ec.cidade ? `${ec.cidade}-${ec.estado || ''}` : '']
      : cl?.endereco
        ? [cl.endereco, cl.numero ? `nº ${cl.numero}` : '', cl.complemento, cl.bairro, cl.cidade ? `${cl.cidade}-${cl.estado || ''}` : '']
        : [];
    return partes.filter(Boolean).join(', ');
  };

  // Recibo do pedido confirmado — o que vai pro cliente depois do "Confirmar
  // venda". Leva endereco, data e os dois avisos: conferir no recebimento e
  // que a equipe nao guarda o material na obra (o mesmo da impressao).
  // Desconto na mensagem do WhatsApp (orcamento e recibo): o cliente ve o
  // valor cheio, o desconto e o total. Sem desconto, nao sai linha nenhuma.
  const linhasDesconto = (valor: number | null | undefined, pct: number | null | undefined): string[] => {
    const v = Number(valor) || 0;
    if (v < 0.01) return [];
    const p = Number(pct) || 0;
    return [`🏷️ *Desconto: − R$ ${formatBRL(v)}*${p >= 0.1 ? ` (${p.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%)` : ''}`];
  };

  const gerarReciboWhatsApp = (d: OrcamentoDetalhe): string => {
    const fmtData = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR');
    const SEP = '------------------------------';
    const c = d.clientes;
    const entrega = d.tipo_entrega === 'entrega';
    const endereco = entrega ? enderecoDoPedido(d) : '';
    const formas: Record<string, string> = {
      pix: 'Pix', dinheiro: 'Dinheiro', debito: 'Cartão de débito', credito: 'Cartão de crédito',
      cartao: 'Cartão', boleto: 'Boleto', pagamento_na_entrega: 'Na entrega',
    };
    const itensTxt = d.orcamento_itens.map(i => {
      const nome = i.produto_nome || '';
      if (nome.toLowerCase().includes('barras')) return `· ${nome} = R$ ${formatBRL(Number(i.subtotal))}`;
      const un = i.unidade === 'm³' ? 'm³' : (i.unidade ? ' ' + i.unidade : '');
      return `· ${nome} ${Number(i.quantidade)}${un} = R$ ${formatBRL(Number(i.subtotal))}`;
    });
    const linhas = [
      '✅ *PEDIDO CONFIRMADO - Depósito Oliveira*',
      `Pedido: ${d.codigo}`,
      SEP,
      `*Cliente:* ${c?.nome || 'Cliente'}`,
      c?.telefone ? `*Telefone:* ${c.telefone}` : null,
      c?.recebedor ? `*Recebedor:* ${c.recebedor}` : null,
      entrega ? `*Endereço de entrega:* ${endereco || 'a confirmar'}` : '*Retirada na loja*',
      entrega
        ? `*Data de entrega:* ${d.data_entrega ? fmtData(d.data_entrega) : 'a combinar'}`
        : d.data_retirada ? `*Data de retirada:* ${fmtData(d.data_retirada)}` : null,
      SEP,
      '*Produtos:*',
      ...itensTxt,
      '',
      ...linhasDesconto(d.desconto_valor, d.desconto_percentual),
      Number(d.valor_frete) > 0 ? `🚚 Frete: R$ ${formatBRL(Number(d.valor_frete))}` : null,
      `*TOTAL: R$ ${formatBRL(d.total)}*`,
      d.forma_pagamento ? `*Pagamento:* ${formas[d.forma_pagamento] || d.forma_pagamento}` : null,
      SEP,
      entrega
        ? '⚠️ *Confira os produtos e as quantidades no recebimento.* Depois da entrega não aceitamos reclamações sobre o pedido.'
        : '⚠️ *Confira os produtos e as quantidades na retirada.* Depois da retirada não aceitamos reclamações sobre o pedido.',
      entrega ? '🚚 O descarregamento é feito em superfície plana, ao lado do caminhão. *A equipe não guarda o material na obra.*' : null,
      '',
      'Obrigado pela preferência! 🧡',
    ].filter((l): l is string => l !== null);
    return linhas.join('\n');
  };

  const gerarTextoWhatsApp = (detalhe?: OrcamentoDetalhe | null) => {
    // Itens da calculadora ja contem metragem total no nome (ex.: "... | 15.2m");
    // nao concatenar quantidade/unidade. Heuristica: nome contem "barras".
    const formatarItem = (nome: string, qtd: number, unidade: string | null | undefined, valor: number) => {
      const ehFerroMontado = (nome || '').toLowerCase().includes('barras');
      if (ehFerroMontado) return `· ${nome} = R$ ${formatBRL(valor)}`;
      const unidadeStr = unidade === 'm³' ? 'm³' : (unidade ? ' ' + unidade : '');
      return `· ${nome} ${qtd}${unidadeStr} = R$ ${formatBRL(valor)}`;
    };
    const fmtData = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR');
    const SEP = '------------------------------';
    // Aviso pedido pelo Roger em 10/10: conferir ANTES de confirmar — depois
    // nao aceitamos reclamacao. Vai no orcamento e no recibo.
    const AVISO_CONFERIR = '⚠️ *Confira os produtos e as quantidades antes de confirmar.* Após a confirmação não aceitamos reclamações sobre o pedido.';

    if (detalhe) {
      const c = detalhe.clientes;
      const endCompleto = enderecoDoPedido(detalhe);
      const linhas = [
        '*ORÇAMENTO - Depósito Oliveira*',
        `Código: ${detalhe.codigo}`,
        SEP,
        `*Cliente:* ${c?.nome || 'Cliente'}`,
        c?.telefone ? `*Telefone:* ${c.telefone}` : '',
        c?.recebedor ? `*Recebedor:* ${c.recebedor}` : '',
        detalhe.tipo_entrega === 'entrega' && endCompleto ? `*Endereço:* ${endCompleto}` : '',
        detalhe.tipo_entrega === 'entrega' && detalhe.data_entrega
          ? `*Data de entrega:* ${fmtData(detalhe.data_entrega)}`
          : detalhe.tipo_entrega === 'retirada' && detalhe.data_retirada
            ? `*Data de retirada:* ${fmtData(detalhe.data_retirada)}`
            : '',
        SEP,
        '*Produtos:*',
        ...detalhe.orcamento_itens.map(i => formatarItem(i.produto_nome, Number(i.quantidade), i.unidade, Number(i.subtotal))),
        '',
        ...linhasDesconto(detalhe.desconto_valor, detalhe.desconto_percentual),
        Number(detalhe.valor_frete) > 0 ? `🚚 Frete: R$ ${formatBRL(Number(detalhe.valor_frete))}` : '',
        `*TOTAL: R$ ${formatBRL(detalhe.total)}*`,
        'Em até 3x sem juros',
        '',
        AVISO_CONFERIR,
      ].filter((l): l is string => typeof l === 'string' && l.length > 0);
      return linhas.join('\n');
    }

    const codigo = orcamentoSalvo?.codigo;
    const enderecoFmt = [
      enderecoViaCEP,
      numeroEndereco ? `nº ${numeroEndereco}` : '',
      complementoEndereco,
    ].filter(Boolean).join(', ');
    const linhas = [
      '*ORÇAMENTO - Depósito Oliveira*',
      codigo ? `Código: ${codigo}` : '',
      SEP,
      nomeCliente ? `*Cliente:* ${nomeCliente}` : '',
      whatsappCliente ? `*Telefone:* ${whatsappCliente}` : '',
      recebedor ? `*Recebedor:* ${recebedor}` : '',
      tipoEntrega === 'entrega' && enderecoFmt ? `*Endereço:* ${enderecoFmt}` : '',
      tipoEntrega === 'entrega' && dataEntrega
        ? `*Data de entrega:* ${fmtData(dataEntrega)}`
        : tipoEntrega === 'retirada' && dataRetirada
          ? `*Data de retirada:* ${fmtData(dataRetirada)}`
          : '',
      SEP,
      '*Produtos:*',
      ...itens.map(i => formatarItem(
        i.produto.nome,
        i.quantidade,
        i.produto.unidade,
        (i.preco_custom ?? i.produto.preco) * i.quantidade,
      )),
      '',
      ...(totalProdutosFinal < subtotal - 0.005
        ? linhasDesconto(subtotal - totalProdutosFinal, subtotal > 0 ? ((subtotal - totalProdutosFinal) / subtotal) * 100 : 0)
        : []),
      totalFrete > 0 ? `🚚 Frete: R$ ${formatBRL(totalFrete)}` : '',
      `*TOTAL: R$ ${formatBRL(totalFinal)}*`,
      'Em até 3x sem juros',
      '',
      AVISO_CONFERIR,
    ].filter((l): l is string => typeof l === 'string' && l.length > 0);
    return linhas.join('\n');
  };

  const compartilharWhatsApp = (texto?: string) => {
    const msg = texto || gerarTextoWhatsApp();
    const numLimpo = whatsappCliente.replace(/\D/g, '');
    if (numLimpo) window.open(`https://api.whatsapp.com/send?phone=55${numLimpo}&text=${encodeURIComponent(msg)}`, '_blank');
    else window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`, '_blank');
  };

  // Orcamento ainda aberto manda o orcamento; venda confirmada manda o recibo.
  const textoDoDetalhe = (detalhe: OrcamentoDetalhe) =>
    STATUS_VENDA_CONFIRMADA.includes(detalhe.status) ? gerarReciboWhatsApp(detalhe) : gerarTextoWhatsApp(detalhe);

  const compartilharWhatsAppDetalhe = (detalhe: OrcamentoDetalhe) => {
    const msg = textoDoDetalhe(detalhe);
    const numero = telefoneWhatsApp(detalhe.clientes?.telefone);
    if (numero) window.open(`https://api.whatsapp.com/send?phone=${numero}&text=${encodeURIComponent(msg)}`, '_blank');
    else window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`, '_blank');
  };

  const copiarTextoDetalhe = async (detalhe: OrcamentoDetalhe) => {
    try {
      await navigator.clipboard.writeText(textoDoDetalhe(detalhe));
      setTextoCopiado(true);
      setTimeout(() => setTextoCopiado(false), 2000);
    } catch { alert('Não deu pra copiar. Use "Enviar no WhatsApp".'); }
  };

  // Confirmar venda: um clique leva o orcamento pra entrega/retirada pendente
  // (o que baixa o estoque no servidor) e grava a data junto. Sem data de
  // entrega, pergunta antes — a atendente esquecia de por.
  const confirmarVenda = async (d: OrcamentoDetalhe) => {
    const entrega = d.tipo_entrega === 'entrega';
    const novoStatus = entrega ? 'entrega_pendente' : 'retirada_pendente';
    const data = semDataConfirmacao ? '' : (dataConfirmacao || d.data_entrega || '');
    // Sem data so com motivo (29/10): marcou "sem data ainda" = escreve o
    // porque no campo; esqueceu a data = pergunta o motivo aqui.
    let motivoSemData = motivoSemDataConfirmacao.trim();
    const periodo = periodoConfirmacao || (d.periodo_entrega === 'manha' || d.periodo_entrega === 'tarde' ? d.periodo_entrega : '');
    if (entrega && data && !periodo) { alert('Escolha o período da entrega: manhã (8h–12h) ou tarde (13h–17h).'); return; }
    if (entrega && !data) {
      if (semDataConfirmacao && !motivoSemData) { alert('Escreva por que a entrega ainda está sem data (ex.: cliente vai procurar pedreiro).'); return; }
      if (!semDataConfirmacao) {
        const m = window.prompt('Esta entrega está sem data.\n\nPor que ainda não tem data? (ex.: cliente vai procurar pedreiro, obra ainda não começou, agenda depois de pagar)\n\nEscreva o motivo para confirmar sem data, ou cancele para voltar e preencher a data.');
        if (m === null) return;
        if (!m.trim()) { alert('Escreva o motivo de estar sem data, ou volte e preencha a data.'); return; }
        motivoSemData = m.trim();
      }
    }
    setConfirmandoVenda(true);
    try {
      const body: Record<string, unknown> = { status: novoStatus, _previous_status: d.status };
      if (entrega && data && data !== d.data_entrega) body.data_entrega = data;
      if (entrega && data) body.periodo_entrega = periodo;
      if (entrega && !data && d.data_entrega) body.data_entrega = null;
      if (entrega && !data) body.motivo_sem_data = motivoSemData;
      const res = await fetch(`/api/orcamentos/${d.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setOrcamentoDetalhe({ ...d, status: novoStatus, data_entrega: entrega ? (data || null) : d.data_entrega, periodo_entrega: entrega && data ? periodo : d.periodo_entrega, motivo_sem_data: entrega && !data ? motivoSemData : null });
      setVendaConfirmadaId(d.id);
      setDataConfirmacao('');
      setPeriodoConfirmacao('');
      setSemDataConfirmacao(false);
      setMotivoSemDataConfirmacao('');
      carregarHistorico();
      carregarProdutos();
    } catch (e) {
      console.error('Erro ao confirmar venda', e);
      alert('Não foi possível confirmar a venda. Tente de novo.');
    }
    setConfirmandoVenda(false);
  };

  // Telefone do cliente pronto pro wa.me (com DDI 55). null quando nao
  // da pra mandar: vazio, placeholder de PDV ou 00000000000.
  const telefoneWhatsApp = (tel: string | null | undefined): string | null => {
    const digits = (tel || '').replace(/\D/g, '');
    if (digits.length < 10 || /^0+$/.test(digits)) return null;
    return digits.startsWith('55') && digits.length >= 12 ? digits : `55${digits}`;
  };

  // Aviso "caminhao a caminho" pra entregas em rota. Nao promete horario
  // (mesma regra do robo de atendimento).
  // Manda o aviso pelo sistema (GHL). Se nao der (cliente fora do GHL, conversa
  // fechada e sem template), abre o WhatsApp com o texto pronto, como antes.
  const avisarPeloSistema = async (lista: EntregaRota[]) => {
    const ids = lista.map(e => e.id);
    if (!ids.length) return;
    setAvisando(prev => new Set([...prev, ...ids]));
    try {
      const res = await fetch('/api/entregas/avisar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.resultados) throw new Error(data?.error || 'Erro ao avisar');
      const rs = data.resultados as Array<{ id: string; codigo: string; ok: boolean; via: string | null; motivo: string | null; link: string | null }>;
      setAvisados(prev => new Set([...prev, ...rs.filter(r => r.ok).map(r => r.id)]));
      // Falhou (fora do GHL, conversa fechada e sem template): abre o WhatsApp com o texto.
      for (const r of rs) if (!r.ok && r.link) window.open(r.link, '_blank');
    } catch (err) {
      console.error('Erro ao avisar pelo sistema', err);
      // Sem servidor: cai no WhatsApp com o texto pronto.
      for (const e of lista) {
        const numero = telefoneWhatsApp(e.cliente_telefone);
        if (numero) window.open(`https://api.whatsapp.com/send?phone=55${numero}&text=${encodeURIComponent(montarAvisoEntrega(e))}`, '_blank');
      }
    } finally {
      setAvisando(prev => { const n = new Set(prev); ids.forEach(id => n.delete(id)); return n; });
    }
  };
  const avisarCaminhaoACaminho = (e: EntregaRota) => { avisarPeloSistema([e]); };

  const imprimirOrcamento = (detalhe?: OrcamentoDetalhe | null) => {
    const d = detalhe || null;
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;
    const itensHtml = d
      ? d.orcamento_itens.map(i => `<tr><td style="padding:5px 7px;border-bottom:1px solid #eee">${i.produto_nome}</td><td style="padding:5px 7px;border-bottom:1px solid #eee;text-align:center">${i.quantidade}</td><td style="padding:5px 7px;border-bottom:1px solid #eee;text-align:center">${i.unidade}</td><td style="padding:5px 7px;border-bottom:1px solid #eee;text-align:right">R$ ${formatBRL(i.preco_unitario)}</td><td style="padding:5px 7px;border-bottom:1px solid #eee;text-align:right">R$ ${formatBRL(i.subtotal)}</td></tr>`).join('')
      : itens.map(i => `<tr><td style="padding:5px 7px;border-bottom:1px solid #eee">${i.produto.nome}</td><td style="padding:5px 7px;border-bottom:1px solid #eee;text-align:center">${i.quantidade}</td><td style="padding:5px 7px;border-bottom:1px solid #eee;text-align:center">${i.produto.unidade}</td><td style="padding:5px 7px;border-bottom:1px solid #eee;text-align:right">R$ ${formatBRL(i.produto.preco)}</td><td style="padding:5px 7px;border-bottom:1px solid #eee;text-align:right">R$ ${formatBRL(i.produto.preco * i.quantidade)}</td></tr>`).join('');
    // Bloco DADOS PARA A FABRICA (Batch D): so aparece se o pedido tem kit de
    // laje. Funciona tanto pro orcamento salvo (laje_detalhes vem do GET) como
    // pro carrinho ainda nao salvo (laje_detalhes esta no proprio item).
    const lajesImp: Array<{ nome: string; det: DetalhesLaje }> = d
      ? d.orcamento_itens.flatMap(i => {
          const det = i.laje_detalhes?.[0];
          return det ? [{ nome: i.produto_nome, det }] : [];
        })
      : itens.flatMap(i => (i.laje_detalhes ? [{ nome: i.produto.nome, det: i.laje_detalhes }] : []));
    const num = (v: number) => String(v).replace('.', ',');
    // Treliça avulsa: a fabrica so tem barra de 12 m — vai no bloco tambem.
    const nomesImp = d ? d.orcamento_itens.map(i => i.produto_nome) : itens.map(i => i.produto.nome);
    const temTrelica = nomesImp.some(n => /treli[çc]a/i.test(n));
    const blocoFabrica = lajesImp.length === 0 && !temTrelica ? '' :
      `<div class="fabrica"><div class="fabrica-t">&#127981; DADOS PARA A FÁBRICA</div>` +
      lajesImp.map(({ nome, det }) => {
        // Pedido por vigota (aba "Por vigotas"): comprimento = tamanho da
        // vigota, largura = faixa coberta (qtd x 0,42). Sai como a fabrica le.
        if (ehVigota(nome) && det.comprimento && det.largura) {
          const qtd = Math.round(det.largura / LARGURA_VIGOTA_M);
          const c = calcularVigotas(qtd, det.comprimento);
          return `<div class="fabrica-item"><b>${nome}</b><div class="fabrica-g">` +
            `<span><b>Vigotas:</b> ${qtd} × ${num(det.comprimento)} m</span>` +
            `<span><b>Vão:</b> ${num(c.vao)} m (${qtd} × 0,42)</span>` +
            `<span><b>Área:</b> ${formatBRL(c.area)} m²</span>` +
            `<span><b>Uso:</b> ${det.uso === 'piso' ? 'Piso' : 'Forro'}</span>` +
            `<span><b>Lajotas (referência):</b> ${c.lajotas} un</span>` +
            `</div></div>`;
        }
        const medidas = det.comprimento && det.largura
          ? `${num(det.comprimento)}m × ${num(det.largura)}m`
          : '—';
        const alerta = det.vao_livre > 5
          ? `<div class="fabrica-alerta">&#9888; VÃO GRANDE (acima de 5m) — especificação obrigatória da fábrica.</div>`
          : '';
        return `<div class="fabrica-item"><b>${nome}</b><div class="fabrica-g">` +
          `<span><b>Ambiente:</b> ${medidas}</span>` +
          `<span><b>Área:</b> ${formatBRL(det.area_m2)} m²</span>` +
          `<span><b>Vão livre:</b> ${num(det.vao_livre)} m</span>` +
          `<span><b>Uso:</b> ${det.uso === 'piso' ? 'Piso' : 'Forro'}</span>` +
          `<span><b>Viga intermediária:</b> ${det.tem_viga_intermediaria ? 'Sim' : 'Não'}</span>` +
          `</div>${alerta}</div>`;
      }).join('') +
      (temTrelica ? `<div class="fabrica-item"><b>Treliça</b><div class="fabrica-g"><span><b>Barra padrão:</b> 12 m</span></div></div>` : '') +
      `<div class="fabrica-aviso">${AVISO_LAJE}</div></div>`;

    const nome = d ? (d.clientes?.nome || 'Cliente') : (nomeCliente || 'Cliente');
    const tel = d ? (d.clientes?.telefone || '') : whatsappCliente;
    const cod = d ? d.codigo : (orcamentoSalvo?.codigo || '');
    const sub = d ? d.subtotal : subtotal;
    const tot = d ? d.total : totalFinal;
    const freteImp = d ? (Number(d.valor_frete) || 0) : totalFrete;
    const descontoImp = d ? (Number(d.desconto_valor) || 0) : Math.max(0, subtotal - totalProdutosFinal);
    const tipo = d ? d.tipo_entrega : tipoEntrega;
    // Prefere endereco_completo (REAL do pedido, Step 2). Fallback pro
    // legacy clientes.endereco em orfaos (endereco_completo NULL).
    const end = d
      ? (d.endereco_completo
          ? [d.endereco_completo.rua, d.endereco_completo.numero ? `nº ${d.endereco_completo.numero}` : '', d.endereco_completo.complemento, d.endereco_completo.bairro, d.endereco_completo.cidade ? `${d.endereco_completo.cidade}-${d.endereco_completo.estado || ''}` : ''].filter(Boolean).join(', ')
          : [d.clientes?.endereco, d.clientes?.numero ? `nº ${d.clientes.numero}` : '', d.clientes?.complemento, d.clientes?.bairro, d.clientes?.cidade ? `${d.clientes.cidade}-${d.clientes.estado}` : ''].filter(Boolean).join(', '))
      : enderecoViaCEP;
    const dataEnt = d ? d.data_entrega : (tipoEntrega === 'entrega' ? dataEntrega : '');
    const dataRet = d ? (d as any).data_retirada : (tipoEntrega === 'retirada' ? dataRetirada : '');
    const dataCriacao = d ? new Date(d.criado_em).toLocaleDateString('pt-BR') : new Date().toLocaleDateString('pt-BR');
    const obsImp = d ? d.observacoes : (observacoes || null);
    // Documento do cliente: mostra a CONDICAO combinada (À vista / Na entrega /
    // A prazo), nao o status_pagamento cru — "Pendente" numa folha de orcamento
    // assusta o cliente sem necessidade. O "Status pag." so aparece quando ja
    // houve pagamento de verdade (valor_pago), nunca como "Pendente".
    const condicaoPagImp = d ? ((d as any).condicao_pagamento as string | null) : (condicaoPagamentoForm || null);
    const vencImp = d ? ((d as any).vencimento as string | null) : (condicaoPagamentoForm === 'prazo' ? (vencimentoForm || null) : null);
    const valorPagoImp = d ? (Number((d as any).valor_pago) || 0) : 0;
    const parcelasImp = montarParcelasCartao(tot, ACRESCIMO_CARTAO);
    const semJurosImp = parcelasImp.semJuros.map(p => p.n + 'x R$ ' + formatBRL(p.valor)).join('  |  ');
    const comAcrescimoImp = parcelasImp.comAcrescimo.map(p => p.n + 'x R$ ' + formatBRL(p.valor)).join('  |  ');
    // Obs sem o bloco FERRAGEM (que vai pro romaneio da fabrica, nao aqui).
    const rawObsImp = obsImp || '';
    const fiFerrImp = rawObsImp.indexOf('FERRAGEM:');
    const obsLimpaImp = (fiFerrImp >= 0 ? rawObsImp.substring(0, fiFerrImp) : rawObsImp).trim();
    const obsBoxImp = obsLimpaImp
      ? '<div class="callout obs-box"><span class="clabel">Obs:</span> ' + obsLimpaImp + '</div>'
      : '';
    // Situacao de pagamento. Tres casos, porque a prazo NAO se cobra na
    // entrega — nao pode cair no mesmo balde do "a pagar".
    const saldoImp = tot - valorPagoImp;
    let payBoxImp = '';
    if (valorPagoImp > 0 && saldoImp <= 0.01) {
      payBoxImp = '<div class="callout pay-ok"><span class="clabel">Pagamento:</span> ✓ Pago</div>';
    } else if (condicaoPagImp === 'prazo') {
      payBoxImp = '<div class="callout pay-prazo"><span class="clabel">Pagamento:</span> A prazo'
        + (vencImp ? ' · vence ' + new Date(vencImp + 'T12:00:00').toLocaleDateString('pt-BR') : '')
        + '</div>';
    } else {
      const rotuloImp = tipo === 'entrega' ? 'A pagar na entrega' : 'A pagar';
      payBoxImp = '<div class="callout pay-cobrar"><span class="clabel">' + rotuloImp + ':</span> R$ ' + formatBRL(saldoImp)
        + (valorPagoImp > 0 ? ' (já pago R$ ' + formatBRL(valorPagoImp) + ' de R$ ' + formatBRL(tot) + ')' : '')
        + '</div>';
    }
    // Condicoes de entrega. So sai quando o pedido E entrega: na retirada o
    // cliente carrega o proprio veiculo e a clausula nao faz sentido.
    // Pedido com entrega parcial: a folha impressa vai pro caminhao, entao diz
    // logo no topo o que JA foi e o que falta — imprimir o pedido inteiro
    // fazia o time levar de novo o que ja tinha sido entregue (10/10).
    const situacaoEntregaImp = (() => {
      if (!d || tipo !== 'entrega') return '';
      const algum = d.orcamento_itens.some(i => (Number(i.quantidade_entregue) || 0) > 1e-9);
      const progs = d.id === orcamentoDetalhe?.id ? entregasParciais.filter(ep => ep.status === 'programada') : [];
      if (!algum && progs.length === 0) return '';
      const linha = (q: number, u: string, n: string) => `${Math.round(q * 100) / 100} ${u} de ${n}`;
      const ja = d.orcamento_itens.filter(i => (Number(i.quantidade_entregue) || 0) > 1e-9)
        .map(i => linha(Number(i.quantidade_entregue), i.unidade, i.produto_nome)).join(' · ');
      const falta = d.orcamento_itens.map(i => ({ i, f: Number(i.quantidade) - (Number(i.quantidade_entregue) || 0) }))
        .filter(x => x.f > 1e-9).map(x => linha(x.f, x.i.unidade, x.i.produto_nome)).join(' · ');
      const viagens = progs.map(ep => `<div>&#128197; <b>Entrega #${ep.numero_entrega}</b>${ep.data_entrega ? ' — ' + new Date(ep.data_entrega + 'T12:00:00').toLocaleDateString('pt-BR') : ''}: ${ep.entregas_parciais_itens.map(x => linha(Number(x.quantidade), x.orcamento_itens?.unidade || '', x.orcamento_itens?.produto_nome || '')).join(' · ')}</div>`).join('');
      return '<div class="callout" style="border-left-color:#4338ca;border-width:2px;border-left-width:5px;page-break-inside:avoid"><div style="font-weight:700;color:#4338ca;margin-bottom:4px">ENTREGA PARCIAL</div>'
        + (ja ? `<div><b>Já entregue:</b> ${ja}</div>` : '')
        + (falta ? `<div><b>Falta entregar:</b> ${falta}</div>` : '')
        + viagens
        + '<div style="font-size:12px;color:#666;margin-top:4px">Pra carregar o caminhão, imprima a entrega do dia (no pedido, em "Entregas programadas").</div></div>';
    })();
    const condEntregaImp = tipo === 'entrega'
      ? '<div class="callout cond-entrega"><span class="clabel">Condições de entrega:</span> '
        + 'o descarregamento é feito em superfície plana, ao lado do caminhão. '
        + 'A equipe não faz o armazenamento do material na obra.</div>'
      : '';

    const htmlImp = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Orçamento ${cod}</title><style>@page{size:A4 portrait;margin:12mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;font-size:15px;color:#333;margin:0;padding:0}.hdr{display:flex;align-items:center;gap:16px;margin-bottom:12px}.hdr img{height:64px;width:auto}.hdr h1{margin:0;font-size:22px;color:#F7941D}.hdr p{margin:3px 0;color:#666;font-size:13px}hr{border:none;border-top:2px solid #F7941D;margin:10px 0}.ig{display:grid;grid-template-columns:1fr 1fr;gap:4px 20px;margin:8px 0}.ir{font-size:14px;line-height:1.8}.full{grid-column:1/-1}table{width:100%;border-collapse:collapse;margin:10px 0;font-size:14px}th{background:#F7941D;color:white;padding:8px 10px;text-align:left}td{padding:7px 10px;border-bottom:1px solid #eee}.tr{text-align:right}.tc{text-align:center}tfoot td{font-weight:bold;border-top:2px solid #F7941D;border-bottom:none}.totrow td{font-size:20px;color:#F7941D;padding:8px 10px}.pagto{margin:10px 0;padding:10px 14px;border:1px solid #ddd;border-radius:6px;background:#fffbf0;font-size:14px}.pagto-row{margin:4px 0;font-size:13px}.pagto-row b{color:#333}.ftr{margin-top:10px;padding-top:8px;border-top:1px solid #ddd;font-size:12px;color:#999;text-align:center}.fabrica{margin:12px 0;border:2px solid #333;border-radius:6px;padding:10px 14px;background:#f7f7f7;page-break-inside:avoid}.fabrica-t{font-weight:bold;font-size:14px;letter-spacing:.5px;margin-bottom:8px;color:#111}.fabrica-item{margin-bottom:8px;padding-bottom:8px;border-bottom:1px dashed #ccc;font-size:13px}.fabrica-item:last-of-type{border-bottom:none;margin-bottom:0;padding-bottom:0}.fabrica-g{display:grid;grid-template-columns:1fr 1fr;gap:2px 16px;margin-top:4px;font-size:12px;color:#444}.fabrica-alerta{margin-top:6px;padding:5px 8px;background:#ffe5e5;border:1px solid #d33;border-radius:4px;color:#a00;font-weight:bold;font-size:12px}.fabrica-aviso{margin-top:8px;padding-top:6px;border-top:1px solid #ccc;font-size:11px;color:#666;font-style:italic}.callout{margin:7px 0;padding:7px 12px;border:1px solid #eee;border-left-width:3px;border-radius:5px;font-size:13.5px;line-height:1.4;background:#fafafa;color:#374151}.callout .clabel{font-weight:700}.obs-box{border-left-color:#F7941D}.pay-ok{border-left-color:#16a34a;color:#15803d}.pay-cobrar{border-left-color:#d97706;color:#92400e}.pay-prazo{border-left-color:#ca8a04;color:#a16207}.cond-entrega{border-left-color:#334155;page-break-inside:avoid}</style></head><body><div class="hdr"><img src="${logoBase64||'/logo.png'}" alt="Logo"/><div><h1>Depósito Oliveira</h1><p>Materiais de Construção</p><p>Av. Inocêncio Seráfico, 4020 - Centro | Carapicuíba - SP, 06380-021</p><p>Tel: (11) 4187-1801</p></div></div><hr/><div class="ig">${cod?'<div class="ir"><b>Código:</b> '+cod+'</div>':''}<div class="ir"><b>Data:</b> ${dataCriacao}</div><div class="ir"><b>Cliente:</b> ${nome}</div>${tel?'<div class="ir"><b>Telefone:</b> '+tel+'</div>':''}<div class="ir"><b>Entrega:</b> ${tipo==='entrega'?'Entrega no endereço':'Retirada na loja'}</div>${tipo==='entrega'&&end?'<div class="ir full"><b>Endereço:</b> '+end+'</div>':''}${dataEnt?'<div class="ir"><b>Data entrega:</b> '+new Date(dataEnt+'T12:00:00').toLocaleDateString('pt-BR')+'</div>':''}${dataRet?'<div class="ir"><b>Data retirada:</b> '+new Date(dataRet+'T12:00:00').toLocaleDateString('pt-BR')+'</div>':''}</div>${situacaoEntregaImp}${obsBoxImp}${payBoxImp}<table><thead><tr><th>Produto</th><th class="tc">Qtd</th><th class="tc">Un</th><th class="tr">Unit.</th><th class="tr">Total</th></tr></thead><tbody>${itensHtml}</tbody><tfoot><tr><td colspan="4" class="tr">Subtotal:</td><td class="tr">R$ ${formatBRL(sub)}</td></tr>${descontoImp>0.005?'<tr><td colspan="4" class="tr">Desconto:</td><td class="tr">− R$ '+formatBRL(descontoImp)+'</td></tr>':''}${freteImp>0?'<tr><td colspan="4" class="tr">Frete:</td><td class="tr">R$ '+formatBRL(freteImp)+'</td></tr>':''}<tr class="totrow"><td colspan="4" class="tr">TOTAL:</td><td class="tr">R$ ${formatBRL(tot)}</td></tr></tfoot></table><div class="pagto"><div class="pagto-row"><b>&#128181; À vista (PIX/dinheiro):</b> R$ ${formatBRL(tot)}</div><div class="pagto-row"><b>&#128179; Cartão até 3x sem juros:</b> ${semJurosImp}</div><div class="pagto-row"><b>&#128179; Cartão 4x-6x (+8%):</b> ${comAcrescimoImp}</div></div>${blocoFabrica}${condEntregaImp}<div class="ftr">Orçamento válido por 7 dias &middot; Sujeito à disponibilidade de estoque</div></body></html>`;
    printWindow.document.write(htmlImp);
    printWindow.document.close();
    setTimeout(() => printWindow.print(), 250);
  };

  // Comprovante por leva: apenas itens dessa entrega + assinatura. Sem progresso cumulativo nem precos.
  const imprimirEntregaParcial = (ep: EntregaParcial) => {
    if (!orcamentoDetalhe) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;
    const d = orcamentoDetalhe;
    const nome = d.clientes?.nome || 'Cliente';
    const tel = d.clientes?.telefone || '';
    const cod = d.codigo;
    const tipo = d.tipo_entrega;
    const end = d.endereco_completo
      ? [d.endereco_completo.rua, d.endereco_completo.numero ? `nº ${d.endereco_completo.numero}` : '', d.endereco_completo.complemento, d.endereco_completo.bairro, d.endereco_completo.cidade ? `${d.endereco_completo.cidade}-${d.endereco_completo.estado || ''}` : ''].filter(Boolean).join(', ')
      : [d.clientes?.endereco, d.clientes?.numero ? `nº ${d.clientes.numero}` : '', d.clientes?.complemento, d.clientes?.bairro, d.clientes?.cidade ? `${d.clientes.cidade}-${d.clientes.estado}` : ''].filter(Boolean).join(', ');
    const dataFmt = ep.data_entrega
      ? new Date(ep.data_entrega + 'T12:00:00').toLocaleDateString('pt-BR')
      : new Date(ep.criado_em).toLocaleDateString('pt-BR');
    const itensHtml = ep.entregas_parciais_itens.map(epi => `<tr><td style="padding:9px 12px;border-bottom:1px solid #eee">${epi.orcamento_itens?.produto_nome || '—'}</td><td style="padding:9px 12px;border-bottom:1px solid #eee;text-align:center;font-weight:bold">${epi.quantidade}</td><td style="padding:9px 12px;border-bottom:1px solid #eee;text-align:center">${epi.orcamento_itens?.unidade || ''}</td></tr>`).join('');
    // Saldo do pedido na folha da viagem: o motorista precisa saber se cobra.
    // Mesmas tres situacoes da folha do pedido inteiro (pago / a prazo / a receber).
    const totalPed = Number(d.total) || 0;
    const pagoPed = Number((d as any).valor_pago) || 0;
    const saldoPed = totalPed - pagoPed;
    const condPed = (d as any).condicao_pagamento as string | null;
    const vencPed = (d as any).vencimento as string | null;
    const pagHtml = saldoPed <= 0.01
      ? `<p style="margin:10px 0;padding:8px 10px;border-left:4px solid #16a34a;background:#f0fdf4;font-size:14px;color:#15803d"><b>Pagamento:</b> ✓ Pedido pago</p>`
      : condPed === 'prazo'
        ? `<p style="margin:10px 0;padding:8px 10px;border-left:4px solid #ca8a04;background:#fefce8;font-size:14px;color:#a16207"><b>Pagamento:</b> A prazo${vencPed ? ' · vence ' + new Date(vencPed + 'T12:00:00').toLocaleDateString('pt-BR') : ''} — não cobrar na entrega</p>`
        : `<p style="margin:10px 0;padding:10px 12px;border:2px solid #d97706;border-left-width:6px;background:#fffbeb;font-size:16px;color:#92400e"><b>A RECEBER: R$ ${formatBRL(saldoPed)}</b><br/><span style="font-size:12px">Pedido R$ ${formatBRL(totalPed)}${pagoPed > 0 ? ' · já pago R$ ' + formatBRL(pagoPed) : ''}. Combine com o escritório se cobra nesta viagem.</span></p>`;
    const obs = pagHtml + (ep.observacoes ? `<p style="margin:10px 0;padding:8px 10px;background:#f9fafb;border-left:3px solid #4338ca;font-size:13px;color:#555"><b>Observações:</b> ${ep.observacoes}</p>` : '');
    const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Entrega ${cod} #${ep.numero_entrega}</title><style>@page{size:A4 portrait;margin:14mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;font-size:15px;color:#333;margin:0;padding:0}.hdr{display:flex;align-items:center;gap:16px;margin-bottom:12px}.hdr img{height:64px;width:auto}.hdr h1{margin:0;font-size:22px;color:#F7941D}.hdr p{margin:3px 0;color:#666;font-size:13px}hr{border:none;border-top:2px solid #F7941D;margin:10px 0}.title{font-size:18px;font-weight:bold;color:#4338ca;margin:14px 0 4px}.subtitle{font-size:12px;color:#666;margin-bottom:10px}.ig{display:grid;grid-template-columns:1fr 1fr;gap:4px 20px;margin:8px 0}.ir{font-size:14px;line-height:1.8}.full{grid-column:1/-1}table{width:100%;border-collapse:collapse;margin:12px 0;font-size:15px}th{background:#4338ca;color:white;padding:10px 12px;text-align:left}.tc{text-align:center}.sign{margin-top:50px;display:grid;grid-template-columns:1fr 1fr;gap:40px}.sign-box{border-top:1px solid #333;padding-top:6px;text-align:center;font-size:12px;color:#666}.ftr{margin-top:30px;padding-top:8px;border-top:1px solid #ddd;font-size:11px;color:#999;text-align:center}</style></head><body><div class="hdr"><img src="${logoBase64||'/logo.png'}" alt="Logo"/><div><h1>Depósito Oliveira</h1><p>Materiais de Construção</p><p>Av. Inocêncio Seráfico, 4020 - Centro | Carapicuíba - SP, 06380-021</p><p>Tel: (11) 4187-1801</p></div></div><hr/><p class="title">Comprovante de Entrega #${ep.numero_entrega}</p><p class="subtitle">Itens desta entrega — pedido ${cod}</p><div class="ig"><div class="ir"><b>Pedido:</b> ${cod}</div><div class="ir"><b>Data:</b> ${dataFmt}</div><div class="ir"><b>Cliente:</b> ${nome}</div>${tel?'<div class="ir"><b>Telefone:</b> '+tel+'</div>':''}<div class="ir"><b>Tipo:</b> ${tipo==='entrega'?'Entrega no endereço':'Retirada na loja'}</div>${tipo==='entrega'&&end?'<div class="ir full"><b>Endereço:</b> '+end+'</div>':''}</div><table><thead><tr><th>Produto</th><th class="tc">Quantidade</th><th class="tc">Unidade</th></tr></thead><tbody>${itensHtml}</tbody></table>${obs}<div class="sign"><div class="sign-box">Entregue por</div><div class="sign-box">Recebido por (assinatura)</div></div><div class="ftr">Depósito Oliveira · Comprovante da entrega #${ep.numero_entrega} do pedido ${cod}</div></body></html>`;
    printWindow.document.write(html);
    printWindow.document.close();
    setTimeout(() => printWindow.print(), 250);
  };

  // Notas de entrega (14/12/2026): folha do MOTORISTA (carga, endereco com QR,
  // o que cobrar, passo a passo e canhoto) e folha do CLIENTE (detalhes da
  // entrega e instrucoes). Com viagem (entrega parcial) sai so o que vai nela;
  // sem viagem sai o que falta entregar do pedido. Textos em lib/notas-entrega.
  const imprimirNotasEntrega = async (d: OrcamentoDetalhe, qual: 'motorista' | 'cliente' | 'ambas', ep?: EntregaParcial) => {
    // Abre a janela ANTES do await, senao o navegador bloqueia o pop-up.
    const printWindow = window.open('', '_blank');
    if (!printWindow) { alert('Permita pop-ups para imprimir as notas.'); return; }
    printWindow.document.write('<p style="font-family:Arial;padding:20px">Preparando as notas...</p>');
    const ec = d.endereco_completo;
    const end = ec
      ? [[ec.rua, ec.numero ? `nº ${ec.numero}` : ''].filter(Boolean).join(', '), ec.complemento, ec.bairro, ec.cidade ? `${ec.cidade}-${ec.estado || ''}` : ''].filter(Boolean).join(' - ')
      : [[d.clientes?.endereco, d.clientes?.numero ? `nº ${d.clientes.numero}` : ''].filter(Boolean).join(', '), d.clientes?.complemento, d.clientes?.bairro, d.clientes?.cidade ? `${d.clientes.cidade}-${d.clientes.estado || ''}` : ''].filter(Boolean).join(' - ');
    let itensNota: DadosNotaEntrega['itens'];
    if (ep) {
      itensNota = ep.entregas_parciais_itens.map(x => ({ nome: x.orcamento_itens?.produto_nome || '—', quantidade: Number(x.quantidade) || 0, unidade: x.orcamento_itens?.unidade || '' }));
    } else {
      const faltam = d.orcamento_itens
        .map(i => ({ nome: i.produto_nome, quantidade: Number(i.quantidade) - (Number(i.quantidade_entregue) || 0), unidade: i.unidade }))
        .filter(i => i.quantidade > 1e-9);
      itensNota = faltam.length > 0 ? faltam : d.orcamento_itens.map(i => ({ nome: i.produto_nome, quantidade: Number(i.quantidade), unidade: i.unidade }));
    }
    const total = Number(d.total) || 0;
    const pago = Number(d.valor_pago) || 0;
    const mot = d.motorista_id ? motoristas.find(m => m.id === d.motorista_id) : undefined;
    // Obs sem o bloco FERRAGEM (vai pro romaneio da fabrica).
    const rawObs = (ep?.observacoes ? ep.observacoes + (d.observacoes ? ' · ' : '') : '') + (d.observacoes || '');
    const iFerr = rawObs.indexOf('FERRAGEM:');
    const obs = (iFerr >= 0 ? rawObs.substring(0, iFerr) : rawObs).trim();
    const destinoMapa = ec?.lat != null && ec?.lng != null ? `${ec.lat},${ec.lng}` : end;
    let qr: string | null = null;
    if (destinoMapa) {
      try { qr = await QRCode.toDataURL(linkMapa(destinoMapa), { margin: 1, width: 220 }); } catch { qr = null; }
    }
    const dados: DadosNotaEntrega = {
      codigo: d.codigo,
      viagem: ep ? `Entrega #${ep.numero_entrega}` : null,
      cliente_nome: d.clientes?.nome || 'Cliente',
      cliente_telefone: d.clientes?.telefone || null,
      recebedor: d.clientes?.recebedor || null,
      endereco: end,
      data_entrega: ep?.data_entrega || d.data_entrega,
      periodo_entrega: d.periodo_entrega || null,
      motorista: mot?.nome || null,
      veiculo: mot?.veiculo || null,
      itens: itensNota,
      total,
      valor_pago: pago,
      a_cobrar: Math.max(0, total - pago),
      condicao_pagamento: d.condicao_pagamento || null,
      vencimento: d.vencimento || null,
      forma_pagamento: d.forma_pagamento || null,
      observacoes: obs || null,
      qr_mapa: qr,
      logo: logoBase64 || null,
    };
    const folhas = qual === 'motorista' ? [folhaMotorista(dados)]
      : qual === 'cliente' ? [folhaCliente(dados)]
      : [folhaMotorista(dados), folhaCliente(dados)];
    const titulo = `${qual === 'cliente' ? 'Nota do cliente' : qual === 'motorista' ? 'Nota do motorista' : 'Notas de entrega'} ${d.codigo}${ep ? ' #' + ep.numero_entrega : ''}`;
    printWindow.document.open();
    printWindow.document.write(documentoNotas(titulo, folhas));
    printWindow.document.close();
    setTimeout(() => printWindow.print(), 300);
  };

  // Perdido = status 'cancelado' + motivo. Sai da regua de follow-up sozinho
  // (ela so olha status 'orcamento') e NAO trava a IA nem as outras reguas do
  // cliente — diferente de 'nao perturbe'.
  const marcarComoPerdido = async (id: string, statusAnterior: string, motivo: string) => {
    try {
      const res = await fetch(`/api/orcamentos/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelado', _previous_status: statusAnterior, motivo_perda: motivo }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setPerdaAbertaId(null);
      carregarHistorico();
      if (orcamentoDetalhe && orcamentoDetalhe.id === id) {
        setOrcamentoDetalhe({ ...orcamentoDetalhe, status: 'cancelado', perdido_em: new Date().toISOString(), motivo_perda: motivo });
      }
    } catch (e) {
      console.error('Erro ao marcar como perdido', e);
      alert('Nao foi possivel marcar como perdido. Tente de novo.');
    }
  };

  // Pedido com entrega parcial que virou "completo" sem o restante sair:
  // volta pra Entrega Parcial (ou Pendente, se nada foi entregue) pra
  // programar o que falta. 'completo' ja e committed: nao baixa estoque de novo.
  const reabrirEntrega = async () => {
    const d = orcamentoDetalhe;
    if (!d) return;
    const falta = d.orcamento_itens
      .map(it => ({ nome: it.produto_nome, unidade: it.unidade, falta: Number(it.quantidade) - (Number(it.quantidade_entregue) || 0) }))
      .filter(x => x.falta > 1e-9);
    if (!window.confirm(`Reabrir a entrega de ${d.codigo}?\n\nFalta: ${falta.map(f => `${f.falta} ${f.unidade} de ${f.nome}`).join(' · ')}\n\nO pedido volta pra "Entrega Parcial" e você programa o restante.`)) return;
    const algumEntregue = d.orcamento_itens.some(i => (Number(i.quantidade_entregue) || 0) > 1e-9);
    const novoStatus = algumEntregue ? 'entrega_parcial' : 'entrega_pendente';
    setReabrindoEntrega(true);
    try {
      const res = await fetch(`/api/orcamentos/${d.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: novoStatus, _previous_status: 'completo' }),
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setOrcamentoDetalhe({ ...d, status: novoStatus });
      carregarHistorico();
      fetch('/api/entregas/sem-data', { cache: 'no-store' })
        .then(r => r.json()).then(x => setEntregasSemData(x.entregas || [])).catch(() => {});
    } catch (e) {
      console.error('Erro ao reabrir entrega', e);
      alert('Não foi possível reabrir a entrega. Tente de novo.');
    }
    setReabrindoEntrega(false);
  };

  // Retirada concluida pelo detalhe do pedido. Com saldo em aberto, confirma.
  const marcarRetiradoDetalhe = async (d: OrcamentoDetalhe) => {
    const saldo = (Number(d.total) || 0) - (Number(d.valor_pago) || 0);
    if (saldo > 0.01 && !window.confirm(`Ainda falta receber R$ ${formatBRL(saldo)} deste pedido.\n\nMarcar como retirado mesmo assim?`)) return;
    setMarcandoRetirado(d.id);
    try {
      const res = await fetch(`/api/orcamentos/${d.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'completo', _previous_status: d.status }),
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setOrcamentoDetalhe({ ...d, status: 'completo' });
      carregarHistorico();
      carregarRetiradas();
    } catch (e) {
      console.error('Erro ao marcar retirado', e);
      alert('Não foi possível marcar como retirado. Tente de novo.');
    }
    setMarcandoRetirado(null);
  };

  // Cancelado/perdido por engano -> volta a Orcamento (limpa o "perdido").
  // Antes nao tinha volta: o seletor de status saiu e o cancelado so podia
  // ser descartado (14/10).
  const reabrirPedido = async (d: OrcamentoDetalhe) => {
    const eraVenda = d.status !== 'cancelado';
    if (!window.confirm(eraVenda
      ? `Voltar o pedido ${d.codigo} para orçamento?\n\nA venda deixa de estar confirmada e o material volta pro estoque.`
      : `Reabrir o pedido ${d.codigo}?\n\nEle volta pra Orçamento. Se o cliente já fechou, use "Confirmar venda" em seguida.`)) return;
    try {
      const res = await fetch(`/api/orcamentos/${d.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'orcamento', _previous_status: d.status, motivo_perda: '' }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setOrcamentoDetalhe({ ...d, status: 'orcamento', perdido_em: null, motivo_perda: null });
      carregarHistorico();
      if (eraVenda) carregarProdutos();
    } catch (e) {
      console.error('Erro ao reabrir pedido', e);
      alert('Não foi possível reabrir o pedido. Tente de novo.');
    }
  };

  const atualizarStatusOrcamento = async (id: string, novoStatus: string, statusAnterior?: string) => {
    try {
      const res = await fetch(`/api/orcamentos/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: novoStatus, _previous_status: statusAnterior }),
      });
      if (!res.ok) { alert('Não foi possível atualizar o pedido. Tente de novo.'); return; }
      carregarHistorico();
      if (novoStatus === 'entrega_pendente' || novoStatus === 'retirada_pendente' || novoStatus === 'cancelado') carregarProdutos();
      if (orcamentoDetalhe && orcamentoDetalhe.id === id) {
        setOrcamentoDetalhe({ ...orcamentoDetalhe, status: novoStatus });
      }
    } catch (e) { console.error('Erro ao atualizar status', e); }
  };

  const carregarEntregasParciais = async (orcamentoId: string) => {
    try {
      const res = await fetch(`/api/entregas-parciais?orcamento_id=${orcamentoId}`, { cache: 'no-store' });
      const data = await res.json();
      setEntregasParciais(data.entregas || []);
    } catch (e) {
      console.error('Erro ao carregar entregas parciais', e);
      setEntregasParciais([]);
    }
  };

  const abrirDetalhe = async (id: string) => {
    setLoadingDetalhe(true);
    setMostrarDetalhe(true);
    setPgtoParcelas(null);
    setEntregasParciais([]);
    setMostrarTrocaEndereco(false);
    setEnderecosDetalhe([]);
    try {
      const res = await fetch(`/api/orcamentos/${id}`, { cache: 'no-store' });
      const data = await res.json();
      if (data && !data.error) {
        setOrcamentoDetalhe({
          ...data,
          reagendamentos: data.reagendamentos ?? 0,
          orcamento_itens: data.orcamento_itens || [],
          observacoes: data.observacoes || null,
          clientes: data.clientes || null,
        });
        carregarEntregasParciais(id);
        carregarPagamentosDetalhe(id);
      }
    } catch (e) { console.error('Erro ao carregar detalhe', e); }
    setLoadingDetalhe(false);
  };

  const carregarPagamentosDetalhe = async (id: string) => {
    try {
      const res = await fetch(`/api/pagamentos?orcamento_id=${id}`, { cache: 'no-store' });
      const data = await res.json();
      setPagamentosDetalhe(Array.isArray(data) ? data : []);
    } catch { setPagamentosDetalhe([]); }
  };

  // Admin: remove um pagamento lancado errado. O trigger recalcula o saldo e
  // o status_pagamento volta sozinho (pago -> parcial/pendente).
  const estornarPagamento = async (pagamentoId: string) => {
    if (!orcamentoDetalhe) return;
    if (!window.confirm('Remover este pagamento? O pedido volta a ficar em aberto.')) return;
    try {
      const res = await fetch(`/api/pagamentos?id=${pagamentoId}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) { alert(json.error || 'Erro ao remover pagamento'); return; }
      setOrcamentoDetalhe({
        ...orcamentoDetalhe,
        valor_pago: Number(json.orcamento?.valor_pago) || 0,
        status_pagamento: json.orcamento?.status_pagamento ?? orcamentoDetalhe.status_pagamento,
      });
      carregarPagamentosDetalhe(orcamentoDetalhe.id);
      carregarHistorico();
    } catch { alert('Erro de conexao'); }
  };

  const finalizarVendaPDV = async () => {
    if (!pdvNome.trim()) { alert('Informe o nome do cliente'); return; }
    if (pdvItens.length === 0) { alert('Adicione pelo menos um produto'); return; }
    if (pdvStatusPagamento === 'pago' && pdvFormaPagamento === 'credito' && !pdvParcelas) { alert('Informe o número de parcelas'); return; }
    setSalvandoPDV(true);
    try {
      const subtotal = pdvItens.reduce((s, i) => s + (i.preco_custom ?? i.produto.preco) * i.quantidade, 0);
      const payload = {
        cliente_nome: pdvNome.trim(),
        cliente_telefone: pdvTelefone.replace(/\D/g, '') || '',
        tipo_entrega: 'retirada',
        valor_frete: 0,
        subtotal,
        total: subtotal,
        status: 'retirada_pendente',
        // Venda no balcao paga na hora: o dinheiro vira uma linha em
        // `pagamentos`, e o status_pagamento sai disso. Nao existe mais
        // pedido "nascer pago" sem pagamento registrado.
        pagamento_inicial:
          pdvStatusPagamento === 'pago'
            ? {
                valor: subtotal,
                metodo: pdvFormaPagamento || 'outro',
                ...(pdvFormaPagamento === 'credito' ? { parcelas: pdvParcelas, parcelas_informadas: true } : {}),
              }
            : undefined,
        forma_pagamento: pdvFormaPagamento,
        fonte: 'pdv',
        criado_por: user?.id ?? null,
        itens: pdvItens.map(i => ({
          produto_id: i.produto.id,
          produto_nome: i.produto.nome,
          quantidade: i.quantidade,
          unidade: i.produto.unidade,
          preco_unitario: i.preco_custom ?? i.produto.preco,
          preco_custo: i.produto.preco_custo || 0,
        })),
      };
      const res = await fetch('/api/orcamentos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        alert(data.error || 'Erro ao finalizar venda');
      } else {
        setMostrarPDV(false);
        setPdvNome(''); setPdvTelefone(''); setPdvItens([]); setPdvBusca('');
        carregarHistorico();
        // Abre detalhe completo da venda recem-criada
        if (data.id) abrirDetalhe(data.id);
      }
    } catch (e) {
      console.error('Erro PDV', e);
      alert('Erro ao finalizar venda.');
    }
    setSalvandoPDV(false);
  };

  // Quanto de cada item ainda nao esta entregue nem programado em outra viagem.
  const livreParaProgramarUI = (itemId: string, total: number, entregue: number) => {
    const programado = entregasParciais
      .filter(ep => ep.status === 'programada')
      .reduce((s2, ep) => s2 + ep.entregas_parciais_itens
        .filter(i => i.orcamento_item_id === itemId)
        .reduce((a, i) => a + (Number(i.quantidade) || 0), 0), 0);
    return total - entregue - programado;
  };

  const abrirRegistrarParcial = (modo: 'registrar' | 'programar' = 'registrar') => {
    if (!orcamentoDetalhe) return;
    const init: Record<string, string> = {};
    for (const it of orcamentoDetalhe.orcamento_itens) {
      const total = Number(it.quantidade);
      const entregue = Number(it.quantidade_entregue) || 0;
      const disponivel = modo === 'programar' ? livreParaProgramarUI(it.id, total, entregue) : total - entregue;
      if (disponivel > 1e-9) init[it.id] = '';
    }
    setModoParcial(modo);
    setDataParcial('');
    setDataProximaParcial('');
    setDataRestanteParcial('');
    setParcialQtds(init);
    setParcialObs('');
    setMostrarRegistrarParcial(true);
  };

  const recarregarPedidoEntregas = async (id: string) => {
    const orcRes = await fetch(`/api/orcamentos/${id}`, { cache: 'no-store' });
    const orc = await orcRes.json();
    if (orc && !orc.error) {
      setOrcamentoDetalhe({
        ...orc,
        reagendamentos: orc.reagendamentos ?? 0,
        orcamento_itens: orc.orcamento_itens || [],
        observacoes: orc.observacoes || null,
        clientes: orc.clientes || null,
      });
    }
    carregarEntregasParciais(id);
    carregarHistorico();
  };

  // Viagem programada que saiu e foi entregue.
  const entregarViagem = async (ep: EntregaParcial) => {
    if (!orcamentoDetalhe) return;
    if (!window.confirm(`Confirmar que a entrega #${ep.numero_entrega} foi feita?\n\nOs itens dela passam a contar como entregues.`)) return;
    setAcaoViagemId(ep.id);
    try {
      const r = await fetch(`/api/entregas-parciais/${ep.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao: 'entregar' }), cache: 'no-store',
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.error) alert(d.error || 'Erro ao registrar a entrega');
      await recarregarPedidoEntregas(orcamentoDetalhe.id);
    } catch { alert('Erro ao registrar a entrega'); }
    setAcaoViagemId(null);
  };

  const mudarDataViagem = async (ep: EntregaParcial, novaData: string) => {
    if (!orcamentoDetalhe || !novaData) return;
    setAcaoViagemId(ep.id);
    try {
      const r = await fetch(`/api/entregas-parciais/${ep.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data_entrega: novaData }), cache: 'no-store',
      });
      if (!r.ok) alert('Erro ao mudar a data');
      await recarregarPedidoEntregas(orcamentoDetalhe.id);
    } catch { alert('Erro ao mudar a data'); }
    setAcaoViagemId(null);
  };

  const confirmarEntregaParcial = async () => {
    if (!orcamentoDetalhe) return;
    if (salvandoParcial) return; // evita double-submit que criaria entradas duplicadas
    const itensPayload: Array<{ orcamento_item_id: string; quantidade: number }> = [];
    for (const [itemId, valor] of Object.entries(parcialQtds)) {
      const q = parseFloat((valor || '').replace(',', '.'));
      if (!isNaN(q) && q > 0) itensPayload.push({ orcamento_item_id: itemId, quantidade: q });
    }
    if (itensPayload.length === 0) {
      alert('Informe pelo menos uma quantidade.');
      return;
    }
    if (modoParcial === 'programar' && !dataParcial) {
      alert('Escolha a data desta entrega.');
      return;
    }
    setSalvandoParcial(true);
    try {
      const res = await fetch('/api/entregas-parciais', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orcamento_id: orcamentoDetalhe.id,
          itens: itensPayload,
          observacoes: parcialObs || null,
          ...(modoParcial === 'programar'
            ? { programada: true, data_entrega: dataParcial }
            : { data_proxima: dataProximaParcial || null }),
        }),
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        alert(data.error || 'Erro ao registrar entrega parcial');
      } else {
        // "E o restante vai quando?": cria a 2a entrega com tudo o que nao
        // entrou nesta nem em outra ja programada.
        if (modoParcial === 'programar' && dataRestanteParcial) {
          const restoPayload = orcamentoDetalhe.orcamento_itens
            .map(it => {
              const livre = livreParaProgramarUI(it.id, Number(it.quantidade), Number(it.quantidade_entregue) || 0);
              const nesta = itensPayload.find(p2 => p2.orcamento_item_id === it.id)?.quantidade || 0;
              return { orcamento_item_id: it.id, quantidade: Math.round((livre - nesta) * 1000) / 1000 };
            })
            .filter(p2 => p2.quantidade > 1e-9);
          if (restoPayload.length) {
            const r2 = await fetch('/api/entregas-parciais', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ orcamento_id: orcamentoDetalhe.id, itens: restoPayload, programada: true, data_entrega: dataRestanteParcial, observacoes: 'Restante do pedido' }),
              cache: 'no-store',
            });
            if (!r2.ok) alert('A primeira entrega foi programada, mas a do restante não. Programe o restante de novo.');
          }
        }
        setMostrarRegistrarParcial(false);
        setParcialQtds({});
        setParcialObs('');
        // Recarrega detalhe e historico
        const orcRes = await fetch(`/api/orcamentos/${orcamentoDetalhe.id}`, { cache: 'no-store' });
        const orc = await orcRes.json();
        if (orc && !orc.error) {
          setOrcamentoDetalhe({
            ...orc,
            reagendamentos: orc.reagendamentos ?? 0,
            orcamento_itens: orc.orcamento_itens || [],
            observacoes: orc.observacoes || null,
            clientes: orc.clientes || null,
          });
        }
        carregarEntregasParciais(orcamentoDetalhe.id);
        carregarHistorico();
        if (data.tudo_entregue) {
          alert('✅ Tudo entregue! Pedido marcado como completo.');
        }
      }
    } catch (e) {
      console.error('Erro ao registrar entrega parcial', e);
      alert('Erro ao registrar entrega parcial.');
    }
    setSalvandoParcial(false);
  };

  const cancelarEntregaParcial = async (id: string) => {
    if (!orcamentoDetalhe) return;
    if (cancelandoParcial) return; // evita double-submit
    setCancelandoParcial(true);
    try {
      const res = await fetch(`/api/entregas-parciais/${id}`, {
        method: 'DELETE',
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        alert(data.error || 'Erro ao cancelar entrega parcial');
      } else {
        setEntregaParaCancelar(null);
        // Recarrega detalhe e historico
        const orcRes = await fetch(`/api/orcamentos/${orcamentoDetalhe.id}`, { cache: 'no-store' });
        const orc = await orcRes.json();
        if (orc && !orc.error) {
          setOrcamentoDetalhe({
            ...orc,
            reagendamentos: orc.reagendamentos ?? 0,
            orcamento_itens: orc.orcamento_itens || [],
            observacoes: orc.observacoes || null,
            clientes: orc.clientes || null,
          });
        }
        carregarEntregasParciais(orcamentoDetalhe.id);
        carregarHistorico();
      }
    } catch (e) {
      console.error('Erro ao cancelar entrega parcial', e);
      alert('Erro ao cancelar entrega parcial.');
    }
    setCancelandoParcial(false);
  };

  const marcarTudoEntregue = async () => {
    if (!orcamentoDetalhe) return;
    const pendentes = orcamentoDetalhe.orcamento_itens
      .map(it => ({
        orcamento_item_id: it.id,
        quantidade: Number(it.quantidade) - (Number(it.quantidade_entregue) || 0),
      }))
      .filter(p => p.quantidade > 1e-9);
    if (pendentes.length === 0) {
      alert('Não há itens pendentes.');
      return;
    }
    if (!confirm('Marcar TODO o restante como entregue nesta viagem?')) return;
    setMarcandoTudoEntregue(true);
    try {
      const res = await fetch('/api/entregas-parciais', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orcamento_id: orcamentoDetalhe.id,
          itens: pendentes,
          observacoes: 'Última viagem — restante entregue',
        }),
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        alert(data.error || 'Erro ao marcar tudo entregue');
      } else {
        const orcRes = await fetch(`/api/orcamentos/${orcamentoDetalhe.id}`, { cache: 'no-store' });
        const orc = await orcRes.json();
        if (orc && !orc.error) {
          setOrcamentoDetalhe({
            ...orc,
            reagendamentos: orc.reagendamentos ?? 0,
            orcamento_itens: orc.orcamento_itens || [],
            observacoes: orc.observacoes || null,
            clientes: orc.clientes || null,
          });
        }
        carregarEntregasParciais(orcamentoDetalhe.id);
        carregarHistorico();
      }
    } catch (e) {
      console.error('Erro ao marcar tudo entregue', e);
      alert('Erro ao marcar tudo entregue.');
    }
    setMarcandoTudoEntregue(false);
  };

  // Bug 6 - Restore edit button functionality
  const editarOrcamento = (detalhe: OrcamentoDetalhe) => {
    setEditandoId(detalhe.id);
    setNomeCliente(detalhe.clientes?.nome || '');
    setWhatsappCliente(detalhe.clientes?.telefone || '');
    setTipoEntrega(detalhe.tipo_entrega as 'retirada' | 'entrega');
    setDataEntrega(detalhe.data_entrega || '');
    setPeriodoEntrega(detalhe.periodo_entrega === 'manha' || detalhe.periodo_entrega === 'tarde' ? detalhe.periodo_entrega : '');
    setDataRetirada(detalhe.data_retirada || '');
    setFonteVenda(detalhe.fonte || '');
    // Prefere endereco_completo do orcamento (endereco REAL gravado nele,
    // Step 2). Fallback pro clientes.endereco legacy quando endereco_completo
    // for null — orcamentos antigos (~74 orfaos do backfill) e PDV sem
    // endereco caem aqui sem regressao.
    const ec = detalhe.endereco_completo;
    if (ec) {
      setRuaDestino(ec.rua || '');
      setBairroDestino(ec.bairro || '');
      setCidadeDestino(ec.cidade || '');
      setEstadoDestino(ec.estado || '');
      if (ec.rua) setEnderecoViaCEP([ec.rua, ec.bairro, ec.cidade ? `${ec.cidade}-${ec.estado || ''}` : null].filter(Boolean).join(', '));
      if (ec.cep) { setCepDestino(ec.cep); setBuscaEndereco(ec.cep); }
      setNumeroEndereco(ec.numero || '');
      setComplementoEndereco(ec.complemento || '');
    } else {
      // Orfaos (endereco_completo NULL): fallback best-effort no legacy.
      // Campos separados ficam preenchidos so com o que clientes tem
      // estruturado (bairro/cidade/estado). rua = clientes.endereco
      // inteiro (best-effort, pode conter "rua, bairro, cidade"
      // concatenado). User edita manualmente antes de salvar.
      setRuaDestino(detalhe.clientes?.endereco || '');
      setBairroDestino(detalhe.clientes?.bairro || '');
      setCidadeDestino(detalhe.clientes?.cidade || '');
      setEstadoDestino(detalhe.clientes?.estado || '');
      if (detalhe.clientes?.endereco) setEnderecoViaCEP(detalhe.clientes.endereco);
      if (detalhe.clientes?.cep) { setCepDestino(detalhe.clientes.cep); setBuscaEndereco(detalhe.clientes.cep); }
      setNumeroEndereco(detalhe.clientes?.numero || '');
      setComplementoEndereco(detalhe.clientes?.complemento || '');
    }
    setRecebedor(detalhe.clientes?.recebedor || '');
    // Carrega enderecos do cliente pra alimentar o picker e pre-seleciona
    // o endereco_id atual do pedido (quando existir).
    // Se o endereco do pedido nao esta na lista do cliente (telefone corrigido:
    // o endereco ficou no cadastro antigo), entra na lista mesmo assim — senao
    // o efeito de consistencia trocaria o endereco do pedido pelo padrao.
    const enderecoDoPedido: EnderecoClienteUI | null = ec
      ? { id: ec.id, apelido: null, cep: ec.cep, rua: ec.rua, numero: ec.numero, complemento: ec.complemento,
          bairro: ec.bairro, cidade: ec.cidade, estado: ec.estado, is_padrao: false }
      : null;
    const incluirEnderecoDoPedido = (lista: EnderecoClienteUI[]) =>
      enderecoDoPedido && !lista.some(e => e.id === enderecoDoPedido.id)
        ? [enderecoDoPedido, ...lista]
        : lista;
    // Zera a lista ANTES de carregar: a lista do pedido/cliente anterior ainda
    // estaria no estado, e o efeito de consistencia escolheria o padrao dela.
    setEnderecosDoCliente(incluirEnderecoDoPedido([]));
    if (detalhe.clientes?.id) {
      void carregarEnderecosDoCliente(detalhe.clientes.id, incluirEnderecoDoPedido);
    }
    setEnderecoIdSelecionado(detalhe.endereco_id || null);
    setModoEndereco('existente');
    setEnderecoNovoForm(ENDERECO_NOVO_VAZIO);
    setObservacoes(detalhe.observacoes || '');
    // Restaura o ajuste (desconto) do pedido. Sem isto o form reabria com
    // desconto zerado (ou herdava o do pedido editado antes), e ao salvar o
    // desconto se perdia no total. descontoCustom e sempre em %; descontoValorInput
    // guarda o R$ pro modo=valor.
    const pctSalvo = Number(detalhe.desconto_percentual) || 0;
    const valorSalvo = Number(detalhe.desconto_valor) || 0;
    setDescontoCustom(pctSalvo);
    setDescontoValorInput(valorSalvo);
    // Reabre no modo em que o desconto FOI DIGITADO. Antes reabria sempre em
    // %, e R$ 50 virava "4,35%". Nao ha coluna de modo, mas o dado diz: o
    // numero digitado e o redondo, o derivado e o quebrado — R$ 16 vira
    // 4,371584699...%, e 5% vira R$ 114,70000000000027.
    const redondo = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
    setDescontoModo(valorSalvo > 0 && redondo(valorSalvo) && !redondo(pctSalvo) ? 'valor' : 'pct');
    setValorFrete(Number(detalhe.valor_frete) || 0);
    setFreteSugestao(null);
    setErroSugestaoFrete('');
    setStatusPedidoForm(detalhe.status || 'orcamento');
    setCondicaoPagamentoForm(detalhe.condicao_pagamento || 'a_vista');
    setVencimentoForm(detalhe.vencimento || '');
    setFormaPagamentoForm(detalhe.forma_pagamento || '');
    const cartItems: ItemOrcamento[] = detalhe.orcamento_itens.map((oi, idx) => {
      // Detalhamento de ferro persistido (ferragem_consumo). Restaurado pra que
      // salvar a edicao nao apague o consumo de ferro do item. So vira campo se
      // houver linhas.
      const detFerro = (oi.ferragem_consumo && oi.ferragem_consumo.length > 0)
        ? oi.ferragem_consumo.map(f => ({ tipo_ferro: f.tipo_ferro, metros: Number(f.metros) }))
        : undefined;
      // Itens avulsos (ferro) têm produto_id null — restaurar como avulso.
      // preco_custo vem do snapshot gravado na criacao (CLAUDE.md "Opcao B").
      if (oi.produto_id === null) {
        return {
          produto: {
            id: 'avulso-' + idx,
            nome: oi.produto_nome,
            preco: oi.preco_unitario,
            estoque: 999,
            unidade: oi.unidade || 'm',
            categoria: 'Ferro',
            preco_custo: oi.preco_custo ?? 0,
            estoque_minimo: 0,
            abaixo_minimo: false,
          },
          quantidade: oi.quantidade,
          avulso: true,
          preco_custom: oi.preco_unitario,
          orcamento_item_id: oi.id,
          quantidade_entregue: Number(oi.quantidade_entregue) || 0,
          ...(detFerro ? { detalhamento_ferro: detFerro } : {}),
        };
      }
      // Produto normal: prefere snapshot do orcamento (preco real no
      // momento da venda); fallback pro custo atual do produto pra
      // pedidos antigos pre-snapshot. Alinha com CLAUDE.md Opcao B.
      const matchProduto = produtos.find(p => p.nome === oi.produto_nome);
      const precoCatalogo = matchProduto?.preco ?? oi.preco_unitario;
      // Kit de laje (Batch D): restaura com id sintetico + produto_id_real pra
      // dois ambientes com o mesmo kit nao se fundirem numa linha, e carrega os
      // dados tecnicos de volta pro carrinho — sem isso o PATCH recriaria os
      // itens sem laje_detalhes e a fabrica perderia as medidas.
      const detLaje = oi.laje_detalhes?.[0];
      return {
        produto: {
          id: detLaje
            ? 'laje-' + (oi.id || idx)
            : (matchProduto?.id || String(oi.produto_id || ('item-' + idx))),
          nome: oi.produto_nome,
          preco: precoCatalogo,
          estoque: matchProduto?.estoque ?? 999,
          unidade: oi.unidade || matchProduto?.unidade || 'un',
          categoria: matchProduto?.categoria || 'Geral',
          preco_custo: oi.preco_custo ?? matchProduto?.preco_custo ?? 0,
          estoque_minimo: matchProduto?.estoque_minimo ?? 0,
          abaixo_minimo: matchProduto?.abaixo_minimo ?? false,
        },
        quantidade: oi.quantidade,
        orcamento_item_id: oi.id,
        quantidade_entregue: Number(oi.quantidade_entregue) || 0,
        // Preserva preco editado manualmente na venda: se o preco salvo
        // difere do catalogo atual, restaura como override pra nao reverter
        // silenciosamente ao reabrir o pedido pra edicao.
        ...(oi.preco_unitario !== precoCatalogo ? { preco_custom: oi.preco_unitario } : {}),
        ...(detLaje && oi.produto_id
          ? { produto_id_real: String(oi.produto_id), laje_detalhes: detLaje }
          : {}),
        ...(detFerro ? { detalhamento_ferro: detFerro } : {}),
      };
    });
    setItens(cartItems);
    setMostrarDetalhe(false);
    setOrcamentoDetalhe(detalhe);
    setAbaAtiva('orcamento');
  };

  const excluirOrcamento = async (id: string) => {
    if (!confirm('Tem certeza? Esta ação não pode ser desfeita.')) return;
    setExcluindoId(id);
    try {
      const res = await fetch(`/api/orcamentos/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.error) {
        alert('Erro: ' + data.error);
      } else {
        setMostrarDetalhe(false);
        setOrcamentoDetalhe(null);
        carregarHistorico();
        if (abaAtiva === 'entregas') carregarEntregasDia();
      }
    } catch (e) {
      console.error('Erro ao excluir orçamento', e);
      alert('Erro ao excluir orçamento.');
    }
    setExcluindoId(null);
  };

  const excluirProduto = async (id: string) => {
    if (!confirm('Tem certeza? O produto será desativado e não aparecerá mais no catálogo.')) return;
    setExcluindoProdutoId(id);
    try {
      await fetch(`/api/produtos/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ativo: false }),
      });
      setMostrarEditProduto(false);
      setProdutoSelecionado(null);
      carregarProdutos();
    } catch (e) {
      console.error('Erro ao excluir produto', e);
    }
    setExcluindoProdutoId(null);
  };

  const atribuirMotorista = async (orcamentoId: string, motoristaId: string | null) => {
    setAtribuindoMotorista(orcamentoId);
    try {
      const res = await fetch(`/api/orcamentos/${orcamentoId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ motorista_id: motoristaId }),
        cache: 'no-store',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Erro ao salvar motorista');
      }
      // carregarMotoristas() so recarrega o cadastro de motoristas e nao
      // atualiza a entrega na tela. O que precisa voltar do servidor sao as
      // entregas, que agora trazem motorista_id.
      await carregarEntregasDia();
    } catch (e) {
      console.error('Erro ao atribuir motorista', e);
      alert(e instanceof Error ? e.message : 'Erro ao atribuir motorista');
    }
    setAtribuindoMotorista(null);
    setMostrarAtribuirMotorista(false);
    setEntregaSelecionadaId(null);
  };

  const criarMotorista = async () => {
    if (!novoMotoristaNome.trim()) return;
    try {
      await fetch('/api/motoristas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome: novoMotoristaNome, veiculo: novoMotoristaVeiculo }),
      });
      setNovoMotoristaNome('');
      setNovoMotoristaVeiculo('');
      carregarMotoristas();
    } catch (e) {
      console.error('Erro ao criar motorista', e);
    }
  };

  // Bug 1 fix - Entregas now includes em_rota status
  // ===== New Entregas UI Functions =====
  // Data alvo da aba de entregas. Default = amanha, igual ao valor exibido no
  // input de data. Centralizado porque levas e entregas tem que usar a mesma.
  const dataEntregasAlvo = () => {
    if (dataEntregas) return dataEntregas;
    const amanha = new Date();
    amanha.setDate(amanha.getDate() + 1);
    return amanha.toISOString().slice(0, 10);
  };

  /**
   * Manda as entregas selecionadas para a rota, registrando quem levou.
   *
   * A leva nao aparece na tela, mas e ela que guarda a viagem: motorista,
   * veiculo e quais pedidos sairam juntos. Ordem importa — a leva e criada
   * ANTES de marcar em_rota, senao o pedido muda de status sem registro de
   * quem o levou, que era exatamente o buraco de dado que motivou isso.
   */
  const enviarParaRota = async () => {
    if (selecionadas.length === 0 || !motoristaRota) return;
    const ids = [...selecionadas];
    setLoadingRota(true);
    setMostrarModalRota(false);
    try {
      // 1. Leva com as entregas e o motorista (grava leva_id + motorista_id
      //    em cada pedido).
      const resLeva = await fetch('/api/levas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data: dataEntregasAlvo(),
          motorista_id: motoristaRota,
          orcamento_ids: ids,
        }),
      });
      const leva = await resLeva.json();
      if (!resLeva.ok) throw new Error(leva.error || 'Erro ao registrar a leva');

      // 2. Rota otimizada + link do Google Maps (so leitura, nao muda status).
      const distancias: Record<string, number | null> = {};
      for (const e of entregasDia) {
        if (ids.includes(e.id)) distancias[e.id] = e.distancia_km ?? null;
      }
      const resRota = await fetch('/api/entregas/rota', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, distancias, data: dataEntregas || undefined }),
        cache: 'no-store',
      });
      if (resRota.ok) setRotaGerada(await resRota.json());

      // 3. Leva e pedidos para em_rota.
      const resStatus = await fetch('/api/levas/' + leva.id, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'marcar_em_rota' }),
      });
      if (!resStatus.ok) {
        const err = await resStatus.json().catch(() => ({}));
        throw new Error(err.error || 'Leva criada, mas falhou ao marcar em rota');
      }

      setSelecionadas([]);
      setMotoristaRota('');
      await carregarEntregasDia();
    } catch (e) {
      console.error('Erro ao enviar para rota', e);
      alert(e instanceof Error ? e.message : 'Erro ao enviar para rota');
      await carregarEntregasDia();
    }
    setLoadingRota(false);
  };

  /**
   * Volta o status de uma entrega sem precisar caçar o pedido do cliente.
   * completo -> em_rota (marcou entregue por engano)
   * em_rota  -> entrega_pendente (o caminhao nao saiu, ou saiu sem esse pedido)
   *
   * Nao mexe em estoque: a baixa so acontece na transicao
   * non-committed -> committed (ver COMMITTED_STATUSES em lib/estoque-baixa),
   * e entrega_pendente, em_rota e completo sao TODOS committed. Voltar entre
   * eles e neutro. _previous_status vai junto pra regra ser avaliada certa.
   *
   * Ao voltar de em_rota, tambem solta leva e motorista: se o pedido nao foi,
   * ele nao pertence aquela viagem — senao a leva mente sobre o que saiu.
   */
  const voltarStatusEntrega = async (
    entrega: EntregaRota,
    novoStatus: 'em_rota' | 'entrega_pendente'
  ) => {
    const destino = novoStatus === 'em_rota' ? 'Em Rota' : 'Pendentes';
    if (!confirm(`Voltar o pedido de ${entrega.cliente_nome} para ${destino}?`)) return;
    setRevertendoStatus(entrega.id);
    try {
      const body: Record<string, unknown> = {
        status: novoStatus,
        _previous_status: entrega.status,
      };
      if (novoStatus === 'entrega_pendente') {
        body.leva_id = null;
        body.motorista_id = null;
      }
      const res = await fetch('/api/orcamentos/' + entrega.id, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Erro ao voltar o status');
      }
      await carregarEntregasDia();
    } catch (e) {
      console.error('Erro ao voltar status', e);
      alert(e instanceof Error ? e.message : 'Erro ao voltar o status');
    }
    setRevertendoStatus(null);
  };

  const carregarEntregasDia = async () => {
    setLoadingDia(true);
    setSelecionadas([]);
    setRotaGerada(null);
    try {
      const dataAlvo = dataEntregasAlvo();
      const res = await fetch('/api/entregas/rota?data=' + dataAlvo, { cache: 'no-store' });
      const data = await res.json();
      const todasRaw: EntregaRota[] = data.entregas || [];
      // Defesa: dedup por id (em caso de JOIN multiplicar) e separa por status. entrega_parcial
      // cai junto com pendentes para o motorista terminar a entrega.
      const seen = new Set<string>();
      const todas = todasRaw.filter(e => { if (seen.has(e.id)) return false; seen.add(e.id); return true; });
      setEntregasDia(todas.filter(e => e.status === 'aguardando' || e.status === 'confirmado' || e.status === 'entrega_pendente' || e.status === 'entrega_parcial'));
      setEntregasEmRota(todas.filter(e => e.status === 'em_rota'));
      setEntregasCompletas(todas.filter(e => e.status === 'completo'));
    } catch (e) { console.error('Erro ao carregar entregas do dia', e); }
    setLoadingDia(false);
  };

  const carregarRetiradas = async () => {
    setLoadingRetiradas(true);
    try {
      const res = await fetch('/api/orcamentos?status=retirada_pendente&limite=100', { cache: 'no-store' });
      const data = await res.json();
      setRetiradas(data.orcamentos || []);
    } catch (e) { console.error('Erro ao carregar retiradas', e); }
    setLoadingRetiradas(false);
  };

  const carregarFerragens = async () => {
    setLoadingFerragens(true);
    try {
      const res = await fetch('/api/orcamentos?ferragem_status=pendente&limite=200', { cache: 'no-store' });
      const data = await res.json();
      setFerragens(data.orcamentos || []);
    } catch (e) { console.error('Erro ao carregar ferragens', e); }
    setLoadingFerragens(false);
  };

  // Lookup id -> previsao, pros cards da aba ferragens.
  const previsaoFerragem = (id: string) => ferragemFila?.fila.find(f => f.id === id) ?? null;

  const carregarFerragemFila = async () => {
    try {
      const res = await fetch('/api/ferragem/fila', { cache: 'no-store' });
      const data = await res.json();
      if (!data.error) setFerragemFila(data);
    } catch (e) { console.error('Erro ao carregar fila de ferragem', e); }
  };

  const salvarCapacidade = async () => {
    const n = Number(capacidadeInput.replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) { alert('Informe metros/dia validos'); return; }
    try {
      await fetch('/api/ferragem/fila', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ capacidade_m_dia: n }),
      });
      setEditandoCapacidade(false);
      await carregarFerragemFila();
    } catch (e) { console.error('Erro ao salvar capacidade', e); }
  };

  const carregarFerragensProducao = async () => {
    setLoadingFerragensProducao(true);
    try {
      const res = await fetch('/api/orcamentos?ferragem_status=em_producao&limite=200', { cache: 'no-store' });
      const data = await res.json();
      setFerragensProducao(data.orcamentos || []);
    } catch (e) { console.error('Erro ao carregar ferragens em produção', e); }
    setLoadingFerragensProducao(false);
  };

  const carregarFerragensProntas = async () => {
    setLoadingFerragensProntas(true);
    try {
      const res = await fetch('/api/orcamentos?ferragem_status=pronta&limite=200', { cache: 'no-store' });
      const data = await res.json();
      setFerragensProntas(data.orcamentos || []);
    } catch (e) { console.error('Erro ao carregar ferragens prontas', e); }
    setLoadingFerragensProntas(false);
  };

  const passarAoFerreiro = async (id: string) => {
    setPassandoAoFerreiro(id);
    try {
      await fetch('/api/orcamentos/' + id, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ferragem_status: 'em_producao' }),
        cache: 'no-store',
      });
      await carregarFerragens();
      await carregarFerragensProducao();
    } catch (e) { console.error('Erro ao passar ao ferreiro', e); }
    setPassandoAoFerreiro(null);
  };

  const marcarFerragemPronta = async (id: string) => {
    setMarcandoPronta(id);
    try {
      await fetch('/api/orcamentos/' + id, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ferragem_status: 'pronta' }),
        cache: 'no-store',
      });
      await carregarFerragensProducao();
      await carregarFerragensProntas();
    } catch (e) { console.error('Erro ao marcar ferragem pronta', e); }
    setMarcandoPronta(null);
  };

  const voltarParaProducao = async (id: string) => {
    setVoltandoProducao(id);
    try {
      await fetch('/api/orcamentos/' + id, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ferragem_status: 'em_producao' }),
        cache: 'no-store',
      });
      await carregarFerragensProntas();
      await carregarFerragensProducao();
    } catch (e) { console.error('Erro ao voltar para producao', e); }
    setVoltandoProducao(null);
  };

  const voltarFerragemPendente = async (id: string) => {
    setVoltandoFerragemPendente(id);
    try {
      await fetch('/api/orcamentos/' + id, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ferragem_status: null }),
        cache: 'no-store',
      });
      await carregarFerragens();
      await carregarFerragensProducao();
    } catch (e) { console.error('Erro ao voltar ferragem para pendente', e); }
    setVoltandoFerragemPendente(null);
  };

  const toggleSelecionada = (id: string) => {
    setSelecionadas(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const entregasDiaFiltradas = entregasDia.filter(e =>
    filtroPeriodoDia === 'todos' ? true
      : filtroPeriodoDia === 'sem' ? e.periodo_entrega !== 'manha' && e.periodo_entrega !== 'tarde'
      : e.periodo_entrega === filtroPeriodoDia);

  const selecionarTodas = () => {
    setSelecionadas(entregasDiaFiltradas.map(e => e.id));
  };

  // "Enviar Confirmacao": manda o pedido de confirmacao para as entregas pendentes do dia que
  // ainda nao receberam (uma mensagem so, no inicio do dia). Quem nao esta no
  // GHL ou com conversa fechada sem template abre no WhatsApp com o texto.
  const pedirConfirmacaoDia = async () => {
    const alvo = entregasDia.filter(e => !e.confirmacao_status && telefoneWhatsApp(e.cliente_telefone));
    if (!alvo.length) return;
    if (!window.confirm(`Mandar o pedido de confirmação para ${alvo.length} cliente(s) com entrega neste dia?`)) return;
    setPedindoConfirmacao(true);
    try {
      const res = await fetch('/api/entregas/confirmar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: alvo.map(e => e.id) }), cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.resultados) throw new Error(data?.error || 'Erro ao pedir confirmação');
      const rs = data.resultados as Array<{ id: string; ok: boolean; motivo: string | null; link: string | null }>;
      const enviados = new Set(rs.filter(r => r.ok).map(r => r.id));
      setEntregasDia(prev => prev.map(e => enviados.has(e.id) ? { ...e, confirmacao_status: 'enviada', confirmacao_enviada_em: new Date().toISOString() } : e));
      const falhas = rs.filter(r => !r.ok);
      for (const r of falhas) if (r.link) window.open(r.link, '_blank');
      if (falhas.length) alert(`${enviados.size} enviado(s) pelo sistema. ${falhas.length} não foram: ${falhas.filter(r => r.link).length ? 'abri o WhatsApp com o texto pronto para esses.' : ''}${falhas.some(r => !r.link) ? ' Alguns clientes estão sem telefone — ligue.' : ''}`);
    } catch (err) {
      console.error('Erro ao pedir confirmação', err);
      alert('Não foi possível mandar os pedidos de confirmação. Tente de novo.');
    }
    setPedindoConfirmacao(false);
  };


  const marcarEntregue = async (id: string) => {
    setLoadingCompleto(id);
    try {
      const amanha = new Date();
      amanha.setDate(amanha.getDate() + 1);
      const dataAlvo = dataEntregas || amanha.toISOString().slice(0, 10);
      // Viagem programada: entrega SO ela (o pedido pode ter outras viagens).
      // Marcar o pedido inteiro como completo aqui fechava tudo e sumia com
      // o restante.
      const card = [...entregasDia, ...entregasEmRota].find(x => x.id === id);
      if (card?.viagem_id) {
        const r = await fetch(`/api/entregas-parciais/${card.viagem_id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ acao: 'entregar' }),
          cache: 'no-store',
        });
        if (!r.ok) { const d = await r.json().catch(() => ({})); alert(d.error || 'Erro ao registrar a entrega'); }
      } else {
        await fetch('/api/entregas/rota', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: [id], novoStatus: 'completo' }),
          cache: 'no-store',
        });
      }
      const reloadRes = await fetch('/api/entregas/rota?data=' + dataAlvo, { cache: 'no-store' });
      const reloadData = await reloadRes.json();
      const todasRaw: EntregaRota[] = reloadData.entregas || [];
      const seen = new Set<string>();
      const todas = todasRaw.filter(e => { if (seen.has(e.id)) return false; seen.add(e.id); return true; });
      setEntregasDia(todas.filter(e => e.status === 'aguardando' || e.status === 'confirmado' || e.status === 'entrega_pendente' || e.status === 'entrega_parcial'));
      setEntregasEmRota(todas.filter(e => e.status === 'em_rota'));
      setEntregasCompletas(todas.filter(e => e.status === 'completo'));
    } catch (e) { console.error('Erro ao marcar entregue', e); }
    setLoadingCompleto(null);
  };

  // Clique em "Entregue": se ainda ha saldo em aberto, abre o modal de
  // cobranca antes de concluir; se ja esta pago, conclui direto.
  const iniciarConclusaoEntrega = (e: EntregaRota) => {
    if ((e.a_cobrar ?? 0) > 0.01) {
      setCobrancaValor((e.a_cobrar ?? 0).toFixed(2));
      setCobrancaMetodo(e.forma_pagamento && e.forma_pagamento !== 'pagamento_na_entrega' ? e.forma_pagamento : 'pix');
      setCobrancaParcelas(null);
      setCobrancaEntrega(e);
    } else {
      marcarEntregue(e.id);
    }
  };

  // Recebeu na entrega: registra o pagamento e conclui.
  const confirmarCobrancaEntrega = async () => {
    if (!cobrancaEntrega) return;
    const valorNum = Number((cobrancaValor || '0').replace(',', '.'));
    if (!Number.isFinite(valorNum) || valorNum <= 0) { alert('Informe um valor valido'); return; }
    if (cobrancaMetodo === 'credito' && !cobrancaParcelas) { alert('Informe o número de parcelas'); return; }
    setCobrancaSalvando(true);
    try {
      const res = await fetch('/api/pagamentos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orcamento_id: cobrancaEntrega.id,
          valor: valorNum,
          metodo: cobrancaMetodo,
          ...(cobrancaMetodo === 'credito' ? { parcelas: cobrancaParcelas, parcelas_informadas: true } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) { alert(json.error || 'Erro ao registrar pagamento'); setCobrancaSalvando(false); return; }
      const id = cobrancaEntrega.id;
      setCobrancaEntrega(null);
      await marcarEntregue(id);
    } catch { alert('Erro de conexao'); }
    setCobrancaSalvando(false);
  };

  // Entregue sem pagamento: deixa o saldo em aberto (aparece no Financeiro) e
  // marca o pedido no campo proprio, pra ficar registrado que foi decisao,
  // nao esquecimento — e permitir filtrar/relatar depois.
  const marcarEntregueSemPagamento = async () => {
    if (!cobrancaEntrega) return;
    setCobrancaSalvando(true);
    try {
      await fetch(`/api/orcamentos/${cobrancaEntrega.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entregue_sem_pagamento: true }),
        cache: 'no-store',
      });
      const id = cobrancaEntrega.id;
      setCobrancaEntrega(null);
      await marcarEntregue(id);
    } catch { alert('Erro ao marcar pedido'); }
    setCobrancaSalvando(false);
  };

    const imprimirRotaDia = () => {
    if (!rotaGerada || !rotaGerada.entregas || rotaGerada.entregas.length === 0) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;
    const dataStr = (() => {
      const amanha = new Date();
      amanha.setDate(amanha.getDate() + 1);
      const d = dataEntregas || amanha.toISOString().slice(0, 10);
      const dt = new Date(d + 'T12:00:00');
      const diasSemana = ['Domingo', 'Segunda-Feira', 'Terça-Feira', 'Quarta-Feira', 'Quinta-Feira', 'Sexta-Feira', 'Sábado'];
      return dt.toLocaleDateString('pt-BR') + ' - ' + diasSemana[dt.getDay()];
    })();
    const kmTotal = rotaGerada.distancia_total_km;
    const tempoMin = rotaGerada.tempo_estimado_min || rotaGerada.duracao_total_min;
    const tempoStr = tempoMin ? (tempoMin >= 60 ? Math.floor(tempoMin / 60) + 'h ' + (tempoMin % 60) + 'min' : tempoMin + ' min') : '';
    let html = `<!DOCTYPE html><html><head><title>Rota ${dataStr}</title><style>body{font-family:Arial,sans-serif;max-width:700px;margin:0 auto;padding:15px;color:#333;font-size:13px}h1{font-size:18px;margin-bottom:2px}.header{border-bottom:2px solid #333;padding-bottom:8px;margin-bottom:12px}.stats{display:flex;gap:16px;margin:8px 0;flex-wrap:wrap}.stat{background:#f5f5f5;border-radius:6px;padding:6px 12px;text-align:center}.stat-label{font-size:11px;color:#666}.stat-value{font-weight:bold;font-size:15px}.entrega{border:1px solid #ccc;border-radius:4px;padding:10px;margin-bottom:10px;page-break-inside:avoid}.parada-num{display:inline-block;background:#333;color:white;width:24px;height:24px;border-radius:50%;text-align:center;line-height:24px;font-weight:bold;font-size:12px;margin-right:8px}.check-area{float:right;border:1px solid #999;width:100px;height:40px;border-radius:4px;text-align:center;line-height:40px;color:#999;font-size:11px}.itens{margin:6px 0;padding:6px 8px;border-top:2px solid #f0a04b;border-bottom:1px solid #ddd;font-size:12px;color:#222;background:#fffbf5;border-radius:3px}.itens-label{font-weight:bold;color:#c45e00;font-size:11px;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:3px}@media print{body{padding:5px}.entrega{margin-bottom:6px;padding:6px}}</style></head><body>`;
    html += `<div class="header"><h1>🚚 Rota de Entregas - Depósito Oliveira</h1><p style="margin:2px 0;color:#555;font-size:12px">Av. Inocêncio Seráfico, 4020 - Carapicuíba/SP | Tel: (11) 4187-1801</p><p style="margin:4px 0;font-size:13px"><strong>${dataStr}</strong></p><div class="stats"><div class="stat"><div class="stat-label">Paradas</div><div class="stat-value">${rotaGerada.entregas.length}</div></div>${kmTotal ? '<div class="stat"><div class="stat-label">Distância total</div><div class="stat-value">' + kmTotal.toFixed(1) + ' km</div></div>' : ''}${tempoStr ? '<div class="stat"><div class="stat-label">Tempo estimado</div><div class="stat-value">' + tempoStr + '</div></div>' : ''}</div></div>`;
    (rotaGerada.entregas || []).forEach((e, idx) => {
            const endCompleto = (e.endereco + (e.numero ? ', nº ' + e.numero : '')).trim();
      html += `<div class="entrega"><div class="check-area">☐ Entregue</div><span class="parada-num">${idx + 1}</span><strong>${e.cliente_nome}</strong>`;
      if (e.cliente_telefone) html += ` — ${e.cliente_telefone}`;
      html += `<br/><span style="color:#555">${endCompleto}</span>`;
      if (e.recebedor) html += `<br/><em style="font-size:12px">Recebedor: ${e.recebedor}</em>`;
      html += `<div class="itens"><div class="itens-label">📦 Itens para carregar:</div>${e.itens_resumo || '<em style="color:#aaa">Nenhum item registrado</em>'}</div>`;
      html += `<div style="display:flex;justify-content:space-between;margin-top:4px"><span>Valor: <strong>R$ ${(e.total || 0).toLocaleString('pt-BR', {minimumFractionDigits:2})}</strong></span><span style="color:#888;font-size:12px">${e.codigo}</span></div>`;
      // O motorista sai com esta folha na mao — o que cobrar tem que estar nela.
      html += (e.a_cobrar ?? 0) > 0.01
        ? `<div style="margin-top:4px;padding:4px 8px;border:2px solid #b91c1c;border-radius:4px;color:#b91c1c;font-weight:bold">💰 COBRAR R$ ${(e.a_cobrar || 0).toLocaleString('pt-BR', {minimumFractionDigits:2})}${e.forma_pagamento ? ' — ' + e.forma_pagamento : ''}</div>`
        : `<div style="margin-top:4px;color:#15803d;font-weight:bold;font-size:12px">✅ JÁ PAGO — só entregar</div>`;
      if (e.observacoes) html += `<div style="color:#666;font-style:italic;font-size:12px;margin-top:2px">Obs: ${e.observacoes}</div>`;
      html += `</div>`;
    });
    html += `<div style="margin-top:20px;padding-top:12px;border-top:1px solid #ddd;color:#666;font-size:12px;text-align:center"><strong>Depósito Oliveira</strong> — Materiais de Construção<br>Av. Inocêncio Seráfico, 4020 - Centro, Carapicuíba - SP, 06380-021 — Tel: (11) 4187-1801</div></body></html>`;
    printWindow.document.write(html);
    printWindow.document.close();
    setTimeout(() => printWindow.print(), 250);
  };







  // ===== Estoque Management Functions =====
  const registrarEntrada = async () => {
    if (!produtoSelecionado || !entradaQtd) return;
    setSalvandoEstoque(true);
    try {
      await fetch('/api/estoque', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          produto_id: produtoSelecionado.id,
          tipo: 'entrada',
          quantidade: parseFloat(entradaQtd),
          observacoes: entradaObs || null,
        }),
      });
      setMostrarEntrada(false);
      setProdutoSelecionado(null);
      setEntradaQtd('');
      setEntradaObs('');
      carregarProdutos();
    } catch (e) { console.error(e); }
    setSalvandoEstoque(false);
  };

  const registrarAjuste = async () => {
    if (!produtoSelecionado || !ajusteQtd) return;
    setSalvandoEstoque(true);
    try {
      await fetch('/api/estoque', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          produto_id: produtoSelecionado.id,
          tipo: 'ajuste',
          quantidade: parseFloat(ajusteQtd),
          observacoes: ajusteObs || 'Ajuste de inventário',
        }),
      });
      setMostrarAjuste(false);
      setProdutoSelecionado(null);
      setAjusteQtd('');
      setAjusteObs('');
      carregarProdutos();
    } catch (e) { console.error(e); }
    setSalvandoEstoque(false);
  };

  const salvarEdicaoProduto = async () => {
    if (!produtoSelecionado) return;
    setSalvandoEstoque(true);
    try {
      await fetch(`/api/produtos/${produtoSelecionado.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nome: editNome,
          codigo: editCodigo,
          categoria: editCategoria,
          unidade_venda: editUnidadeVenda,
          preco_venda: parseFloat(editPrecoVenda),
          preco_custo: parseFloat(editPrecoCusto),
          estoque_minimo: parseFloat(editEstoqueMinimo),
          fator_conversao: parseFloat(editFatorConversao),
          ativo: editAtivo,
        }),
      });
      setMostrarEditProduto(false);
      setProdutoSelecionado(null);
      carregarProdutos();
    } catch (e) { console.error(e); }
    setSalvandoEstoque(false);
  };

  const criarNovoProduto = async () => {
    if (!novoNome || !novoPrecoVenda) return;
    setSalvandoEstoque(true);
    try {
      await fetch('/api/produtos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nome: novoNome,
          codigo: novoCodigo || null,
          categoria: novoCategoria,
          unidade: novoUnidade,
          unidade_venda: novoUnidadeVenda,
          preco_venda: parseFloat(novoPrecoVenda),
          preco_custo: parseFloat(novoPrecoCusto) || 0,
          estoque_inicial: parseFloat(novoEstoqueInicial) || 0,
          estoque_minimo: parseFloat(novoEstoqueMinimo) || 0,
          fator_conversao: parseFloat(novoFatorConversao) || 1,
        }),
      });
      setMostrarNovoProduto(false);
      setNovoNome(''); setNovoCodigo(''); setNovoPrecoVenda(''); setNovoPrecoCusto('');
      setNovoEstoqueInicial(''); setNovoEstoqueMinimo('');
      carregarProdutos();
    } catch (e) { console.error(e); }
    setSalvandoEstoque(false);
  };

  // === Edicao inline de preco_custo (Batch B Fase 3) ===
  const iniciarEdicaoCusto = (p: Produto) => {
    setEditandoCustoId(p.id);
    // Formato brasileiro: virgula decimal
    setEditandoCustoValor(String(p.preco_custo ?? 0).replace('.', ','));
  };
  const cancelarEdicaoCusto = () => {
    setEditandoCustoId(null);
    setEditandoCustoValor('');
  };
  const salvarCusto = async (p: Produto) => {
    // Parse BR (aceita "11,92" e "11.92"). Valida >= 0.
    const normalizado = editandoCustoValor.replace(',', '.').trim();
    const novo = parseFloat(normalizado);
    if (!Number.isFinite(novo) || novo < 0) {
      setToastEstoque({ tipo: 'erro', msg: 'Custo invalido (informe valor >= 0)' });
      return;
    }
    // No-op se o valor nao mudou
    if (novo === Number(p.preco_custo || 0)) {
      cancelarEdicaoCusto();
      return;
    }
    setSalvandoCustoId(p.id);
    try {
      const res = await fetch(`/api/produtos/${p.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preco_custo: novo, usuario_id: user?.id ?? null }),
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok || data?.error) {
        setToastEstoque({ tipo: 'erro', msg: data?.error || 'Falha ao salvar' });
      } else {
        setToastEstoque({ tipo: 'sucesso', msg: 'Custo atualizado' });
        cancelarEdicaoCusto();
        carregarProdutos();
      }
    } catch (e) {
      console.error(e);
      setToastEstoque({ tipo: 'erro', msg: 'Erro de rede ao salvar' });
    }
    setSalvandoCustoId(null);
  };

  // Toast auto-some em 2.5s
  useEffect(() => {
    if (!toastEstoque) return;
    const t = setTimeout(() => setToastEstoque(null), 2500);
    return () => clearTimeout(t);
  }, [toastEstoque]);

  // === Modal historico de custos (Batch B Fase 3) ===
  const abrirHistoricoCustos = async (p: Produto) => {
    setHistoricoCustosOpenId(p.id);
    setHistoricoCustosLista([]);
    setHistoricoCustosLoading(true);
    try {
      const res = await fetch(`/api/produtos/${p.id}/historico-custos`, { cache: 'no-store' });
      const data = await res.json();
      setHistoricoCustosLista(data?.historico || []);
    } catch (e) {
      console.error('Erro ao carregar historico de custos', e);
    }
    setHistoricoCustosLoading(false);
  };

  const abrirEditProduto = (p: Produto) => {
    setProdutoSelecionado(p);
    setEditNome(p.nome);
    setEditCodigo(p.codigo || '');
    setEditCategoria(p.categoria);
    setEditPrecoVenda(String(p.preco));
    setEditPrecoCusto(String(p.preco_custo || 0));
    setEditEstoqueMinimo(String(p.estoque_minimo || 0));
    setEditUnidadeVenda(p.unidade);
    setEditFatorConversao(String(p.fator_conversao || 1));
    setEditAtivo(true);
    setMostrarEditProduto(true);
  };

  const abrirHistoricoProduto = async (p: Produto) => {
    setProdutoSelecionado(p);
    setMostrarHistoricoProduto(true);
    try {
      const res = await fetch(`/api/estoque?produto_id=${p.id}`, { cache: 'no-store' });
      const data = await res.json();
      setMovimentacoes(data.movimentacoes || []);
    } catch { setMovimentacoes([]); }
  };

  const produtosAbaixoMinimo = produtos.filter(p => p.abaixo_minimo);
  const produtosEstoque = filtroEstoqueBaixo ? produtosAbaixoMinimo : produtos;

  const todayStr = new Date().toISOString().split('T')[0];

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#F7941D] mx-auto mb-4"></div>
          <p className="text-gray-600">Carregando produtos...</p>
        </div>
      </div>
    );
  }

  const quantidadeItens = itens.reduce((a, i) => a + i.quantidade, 0);

  return (
    <div className="min-h-screen bg-gray-50">
      <Sidebar
        abaAtiva={abaAtiva}
        setAbaAtiva={setAbaAtiva}
        abasVisiveis={abasVisiveis}
        quantidadeItens={quantidadeItens}
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        admin={papelUsuario === 'admin'}
      />

      <div className="md:ml-60 min-h-screen flex flex-col">
        <header className="flex items-center justify-between border-b border-slate-200 bg-white p-4 print:hidden">
          {/* Esquerda: hamburger so em mobile (logo ja esta no sidebar) */}
          <button
            type="button"
            aria-label="Abrir menu"
            onClick={() => setSidebarOpen(true)}
            className="rounded-lg p-2 text-slate-700 hover:bg-slate-100 md:hidden"
          >
            <Menu size={22} />
          </button>
          <div className="hidden md:block" />

          {/* Direita: badge nome+role + logout. Tarefas e Atendimento ficam
              na barra lateral. */}
          <div className="flex items-center gap-2">
            <span className="text-sm text-slate-600">
              {nomeUsuario}
              {papelUsuario && (
                <>
                  <span className="text-slate-400"> • </span>
                  <span className="capitalize">{papelUsuario}</span>
                </>
              )}
            </span>
            <button
              type="button"
              aria-label="Sair"
              title="Sair"
              onClick={handleSignOut}
              className="rounded-lg p-2 text-slate-700 hover:bg-slate-100"
            >
              <LogOut size={20} />
            </button>
          </div>
        </header>

        <div className="max-w-6xl mx-auto w-full px-4 pt-4 print:hidden">

        {/* ===== CATALOGO TAB ===== */}
        {abaAtiva === 'produtos' && (
    <>
      {modalClienteAberto && (
        <div style={{position:'fixed',top:0,left:0,right:0,bottom:0,background:'rgba(0,0,0,0.5)',zIndex:100,display:'flex',alignItems:'flex-start',justifyContent:'center',padding:'16px',overflowY:'auto'}}>
          <div style={{background:'white',borderRadius:'12px',width:'100%',maxWidth:'500px',marginTop:'20px'}}>
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <h2 className="text-xl font-bold text-gray-800 mb-2">➕ Novo Orçamento</h2>
            <p className="text-sm text-gray-500 mb-6">Preencha os dados do cliente antes de selecionar os produtos</p>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">📱 Número do cliente</label>
                <div className="relative">
                  <input
                    type="tel"
                    placeholder="Digite o número para buscar cadastro..."
                    value={clienteNumeroNovo}
                    onChange={e => {
                      const v = e.target.value;
                      setClienteNumeroNovo(v);
                      const digits = v.replace(/\D/g,'');
                      if (digits.length >= 8) {
                        setClienteBuscandoNum(true);
                        setClienteEncontrado(null);
                        clearTimeout((window as typeof window & {_clienteTimer?: ReturnType<typeof setTimeout>})._clienteTimer);
                        (window as typeof window & {_clienteTimer?: ReturnType<typeof setTimeout>})._clienteTimer = setTimeout(async () => {
                          try {
                            const cli = await buscarClientePorTelefoneExato(digits);
                            if (cli) {
                              await aplicarClienteEncontrado(cli);
                            } else {
                              setClienteEncontrado(null);
                              setEnderecosDoCliente([]);
                              setEnderecoIdSelecionado(null);
                              setModoEndereco('novo');
                            }
                          } catch {}
                          setClienteBuscandoNum(false);
                        }, 400);
                      } else {
                        setClienteEncontrado(null);
                      }
                    }}
                    className="w-full border border-gray-300 rounded-lg px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#F7941D] text-sm"
                  />
                  {clienteBuscandoNum && <span className="absolute right-3 top-2.5 text-xs text-gray-400">Buscando...</span>}
                </div>
                {clienteEncontrado && (
                  <div className="mt-1 p-2 bg-green-50 border border-green-200 rounded-lg text-xs text-green-700">
                    ✅ Cliente encontrado: <strong>{clienteEncontrado.nome}</strong>
                    {clienteEncontrado.endereco && <span> — {clienteEncontrado.endereco}{clienteEncontrado.numero ? `, ${clienteEncontrado.numero}` : ''}</span>}
                  </div>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Nome do cliente *</label>
                <input
                  type="text"
                  placeholder="Nome completo"
                  value={clienteNomeNovo}
                  onChange={e => setClienteNomeNovo(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#F7941D] text-sm"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Telefone *</label>
                <input
                  type="tel"
                  placeholder="(11) 99999-9999"
                  value={clienteTelefoneNovo}
                  onChange={e => setClienteTelefoneNovo(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#F7941D] text-sm"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Notas / Especificações do pedido</label>
                <textarea
                  placeholder="Anote os detalhes do pedido (ex: 2 sapatas 20x20, 3 vigas de 4m, ferro 3/8 para coluna...)"
                  value={clienteNotasNovo}
                  onChange={e => setClienteNotasNovo(e.target.value)}
                  rows={4}
                  className="w-full border border-gray-300 rounded-lg px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#F7941D] text-sm resize-none"
                />
              </div>
              <button
                onClick={async () => {
                  if (!clienteNomeNovo.trim() || !clienteTelefoneNovo.trim()) {
                    alert('Nome e telefone são obrigatórios');
                    return;
                  }
                  setNomeCliente(clienteNomeNovo);
                  setWhatsappCliente(clienteTelefoneNovo);
                  if (clienteNotasNovo.trim()) setObservacoes(clienteNotasNovo);
                  // Preencher endereço do cliente encontrado
                  if (clienteEncontrado) {
                    if (clienteEncontrado.endereco) {
                      const endCompleto = [
                        clienteEncontrado.endereco,
                        clienteEncontrado.bairro,
                        clienteEncontrado.cidade,
                        clienteEncontrado.estado
                      ].filter(Boolean).join(', ');
                      setBuscaEndereco(endCompleto);
                      setTipoEntrega('entrega');
                    }
                    if (clienteEncontrado.numero) setNumeroEndereco(clienteEncontrado.numero);
                    if (clienteEncontrado.complemento) setComplementoEndereco(clienteEncontrado.complemento);
                    if (clienteEncontrado.recebedor) setRecebedor(clienteEncontrado.recebedor);
                    if (clienteEncontrado.cep) {
                      const cepLimpo = clienteEncontrado.cep.replace(/D/g,'');
                      setCepDestino(cepLimpo);
                      setTipoEntrega('entrega');
                    }
                  }
                  setModalClienteAberto(false);
                }}
                disabled={!clienteNomeNovo.trim() || !clienteTelefoneNovo.trim()}
                className="w-full bg-[#F7941D] text-white py-3 rounded-xl font-bold hover:bg-[#E8850A] transition disabled:opacity-50 text-base"
              >
                Continuar para Produtos ?
              </button>
              <button
                onClick={() => setModalClienteAberto(false)}
                className="w-full bg-gray-200 text-gray-700 py-2 rounded-xl hover:bg-gray-300 transition text-sm"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      </div>)}
          <div>
            {etapaOrcamento === 'produtos' && clienteNomeNovo && (
            <div className="bg-[#FFF3E0] border border-[#F7941D] rounded-xl p-3 mb-4 flex items-center justify-between flex-wrap gap-2">
              <div>
                <span className="text-sm font-bold text-[#F7941D]">📋 Orçamento para: {clienteNomeNovo}</span>
                <span className="text-xs text-gray-600 ml-3">{clienteTelefoneNovo}</span>
              </div>
              {clienteNotasNovo && (
                <button onClick={() => setMostrarNotasColapsado(!mostrarNotasColapsado)}
                  className="text-xs text-[#F7941D] underline">
                  {mostrarNotasColapsado ? '? Ver notas' : '? Ocultar notas'}
                </button>
              )}
              {clienteNotasNovo && !mostrarNotasColapsado && (
                <div className="w-full bg-yellow-50 rounded p-2 text-xs text-gray-700 whitespace-pre-wrap">{clienteNotasNovo}</div>
              )}
            </div>
          )}
          <div className="flex flex-col md:flex-row gap-3 mb-6">
              <input type="text" placeholder="Buscar produto..." value={busca} onChange={e => setBusca(e.target.value)}
                className="flex-1 border border-gray-300 rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
              <select value={categoriaSelecionada} onChange={e => setCategoriaSelecionada(e.target.value)}
                className="border border-gray-300 rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-[#F7941D]">
                {categorias.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="mb-4 flex gap-2 flex-wrap">
              <button
                onClick={() => setShowCalculadoraFerro(true)}
                className="flex items-center gap-2 px-4 py-2 bg-gray-800 text-white rounded-lg hover:bg-gray-700 transition-colors font-medium text-sm"
              >
                <span>&#x1F527;</span> Calculadora de Ferro
              </button>
              <button
                onClick={() => setShowCalculadoraMadeira(true)}
                className="flex items-center gap-2 px-4 py-2 bg-amber-700 text-white rounded-lg hover:bg-amber-800 transition-colors font-medium text-sm"
              >
                <span>&#x1FAB5;</span> Calculadora de Madeira
              </button>
              <button
                onClick={() => { setPdvNome(''); setPdvTelefone(''); setPdvItens([]); setPdvStatusPagamento('pago'); setPdvFormaPagamento('pix'); setPdvParcelas(null); setPdvBusca(''); setMostrarPDV(true); }}
                className="flex items-center gap-2 px-4 py-2 bg-[#F7941D] text-white rounded-lg hover:bg-[#E8850A] transition-colors font-medium text-sm"
              >
                <span>&#x1F3EA;</span> Venda Rápida
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 pb-8">
              {produtosFiltrados.map(produto => {
                const qtd = getQuantidade(produto.id);
                const stepVal = produto.unidade === 'm³' ? 0.5 : 1;
                return (
                  <div key={produto.id} className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 hover:shadow-md transition">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs bg-[#FFF3E0] text-[#F7941D] px-2 py-0.5 rounded-full">{produto.categoria}</span>
                      {produto.foto_url && (
                        <a href={produto.foto_url} target="_blank" rel="noopener noreferrer" title="Abrir a foto (para mandar no WhatsApp)" className="shrink-0">
                          <img src={produto.foto_url} alt="" className="h-10 w-10 rounded-md object-cover border border-gray-200" />
                        </a>
                      )}
                    </div>
                    <h3 className="font-semibold text-gray-800 text-sm mb-1 min-h-[40px]">{produto.nome}</h3>
                    {produto.medidas && <p className="text-[11px] text-gray-500 -mt-1 mb-1">📏 {produto.medidas}</p>}
                    <p className="text-[#F7941D] font-bold text-lg mb-1">R$ {formatBRL(produto.preco)}<span className="text-xs text-gray-400 font-normal">/{produto.unidade}</span></p>
                    {produto.tipo_estoque === 'sob_demanda' ? (
                      <p className="text-xs mb-3 text-blue-600">📦 Sob demanda{(produto.total_vendido ?? 0) > 0 ? ` · ${produto.total_vendido} vendidos` : ''}</p>
                    ) : (
                      <p className={`text-xs mb-3 ${produto.estoque <= 0 ? 'text-red-600 font-bold' : produto.abaixo_minimo ? 'text-red-500 font-medium' : produto.estoque <= produto.estoque_minimo * 2 ? 'text-yellow-600' : 'text-green-600'}`}>
                        {produto.estoque <= 0 ? '⛔ Sem estoque' : `${produto.abaixo_minimo ? '⚠️ ' : produto.estoque <= produto.estoque_minimo * 2 ? '🟡 ' : '🟢 '}Estoque: ${produto.estoque} ${produto.unidade === 'm³' ? 'm³' : (produto.estoque !== 1 ? produto.unidade + 's' : produto.unidade)}`}
                      </p>
                    )}
                    {qtd === 0 ? (
                      <div className="flex flex-col gap-1.5">
                        <button onClick={() => adicionarItem(produto)} className="w-full bg-[#F7941D] text-white py-2 rounded-lg text-sm font-medium hover:bg-[#E8850A] transition">+ Adicionar</button>
                        {isMeioM3Produto(produto) && (
                          <button onClick={() => adicionarMeioMetro(produto)} className="w-full bg-amber-100 text-amber-800 border border-amber-300 py-1.5 rounded-lg text-xs font-semibold hover:bg-amber-200 transition">½ m³ · R$120</button>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center justify-between bg-[#FFF3E0] rounded-lg p-1">
                        <button onClick={() => removerItem(produto.id)} className="w-8 h-8 bg-[#F7941D] text-white rounded-md font-bold hover:bg-[#E8850A] transition">-</button>
                        <input type="number" value={qtd} min={0} step={stepVal}
                          onChange={e => { const v = parseFloat(e.target.value); if (!isNaN(v)) setQuantidade(produto.id, v); }}
                          className="w-16 text-center font-bold text-[#F7941D] text-lg bg-transparent border-none focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" />
                        <button onClick={() => adicionarItem(produto)} className="w-8 h-8 bg-[#F7941D] text-white rounded-md font-bold hover:bg-[#E8850A] transition">+</button>
                      </div>
                    )}
                  </div>
                );
              })}
              {produtosFiltrados.length === 0 && <div className="col-span-4 text-center py-12 text-gray-400">Nenhum produto encontrado.</div>}
            </div>
          </div>
    </>
)}

        {/* ===== ORCAMENTO TAB ===== */}
        {abaAtiva === 'orcamento' && (
          <div className="max-w-6xl mx-auto pb-8 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6 lg:items-start">
          <div className="min-w-0">
            {(
              <div className="space-y-4">
                {(casoLancarId || casoLancarAviso) && (
                  <div className="bg-emerald-50 border border-emerald-300 rounded-xl p-3">
                    <p className="text-sm text-emerald-900 font-medium">🤖 Venda fechada pela IA no WhatsApp</p>
                    <p className="text-xs text-emerald-800 mt-0.5">{casoLancarAviso || 'Confira cliente, itens e entrega. Se estiver tudo certo, use "Confirmar venda". Ao salvar, o caso sai do Atendimento.'}</p>
                  </div>
                )}
                {editandoId && (
                  <div className="bg-yellow-50 border border-yellow-300 rounded-xl p-3 flex items-center justify-between">
                    <p className="text-sm text-yellow-800 font-medium">✏️ Editando orçamento existente</p>
                    <button onClick={cancelarEdicao}
                      className="text-xs text-yellow-700 underline">Cancelar edição</button>
                  </div>
                )}
                <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 mb-0">
                  <h2 className="font-bold text-gray-700 mb-3">Cliente</h2>
                  {(clienteEncontrado || (editandoId && nomeCliente)) ? (
                    <div className="rounded-xl bg-orange-50 border border-orange-200 p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-bold text-gray-900">{clienteEncontrado?.nome || nomeCliente}</p>
                          {clienteEncontrado?.id && <div className="mt-1"><TipoProfissional clienteId={clienteEncontrado.id} /></div>}
                          {clienteProfissional && descontoProfissionalPct > 0 && (
                            <p className="mt-1 text-xs text-amber-900">
                              👷 {clienteProfissional === 'empreiteiro' ? 'Empreiteiro' : 'Pedreiro'} · desconto profissional de {descontoProfissionalPct}%
                              {descontoProfAplicado && descontoCustom > 0 ? ' aplicado' : ' (tirado)'}
                              {descontoProfAplicado && descontoCustom > 0 && (
                                <button type="button" onClick={() => { setDescontoCustom(0); setDescontoProfAplicado(false); }} className="ml-2 underline text-amber-700">tirar</button>
                              )}
                            </p>
                          )}
                          {clienteEncontrado?.id && <ContatosCliente clienteId={clienteEncontrado.id} compacto />}
                          <p className="text-sm text-gray-700">{formatarTelefoneBR(clienteEncontrado?.telefone || whatsappCliente)}</p>
                          {clienteEncontrado?.id && (
                            <button onClick={() => setClienteProfileId(clienteEncontrado.id)} className="mt-1 text-xs font-semibold text-[#F7941D] hover:underline">Ver perfil</button>
                          )}
                        </div>
                        <div className="shrink-0 flex flex-col gap-1.5">
                          <button onClick={trocarClienteForm}
                            className="bg-white border border-gray-300 text-gray-700 text-sm font-medium rounded-lg px-3 py-1.5 hover:bg-gray-50 transition">Trocar cliente</button>
                          {clienteEncontrado?.id && (
                            <button onClick={() => setEditandoCliente('form')}
                              className="bg-white border border-gray-300 text-gray-700 text-sm font-medium rounded-lg px-3 py-1.5 hover:bg-gray-50 transition">✏️ Editar</button>
                          )}
                        </div>
                      </div>
                      {/* Endereco no proprio cartao: la embaixo, so depois de marcar
                          "Entrega", ninguem achava como trocar (13/10). Sem endereco
                          cadastrado, o cadastro continua em Forma de Entrega. */}
                      <div className="mt-3 space-y-2">
                      {/* Picker de enderecos do cliente — so aparece quando ja existem */}
                      {enderecosDoCliente.length > 0 && (
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Endereço de entrega</label>
                          <select
                            value={tipoEntrega !== 'entrega' ? '' : modoEndereco === 'novo' ? '__novo__' : (enderecoIdSelecionado || '')}
                            onChange={ev => {
                              const val = ev.target.value;
                              // Escolher endereco (ou cadastrar um) ja e entrega.
                              setTipoEntrega('entrega');
                              if (val === '__novo__') {
                                setModoEndereco('novo');
                                setEnderecoIdSelecionado(null);
                                setEnderecoNovoForm(ENDERECO_NOVO_VAZIO);
                              } else {
                                const end = enderecosDoCliente.find(x => x.id === val);
                                if (end) {
                                  setEnderecoIdSelecionado(end.id);
                                  setModoEndereco('existente');
                                  // Espelha nos campos legacy pra preview, frete e payload de fallback
                                  if (end.cep) { setCepDestino(end.cep.replace(/\D/g,'')); setBuscaEndereco(end.cep); }
                                  setEnderecoViaCEP([end.rua, end.bairro, end.cidade ? `${end.cidade}-${end.estado || ''}` : null].filter(Boolean).join(', '));
                                  setNumeroEndereco(end.numero || '');
                                  setComplementoEndereco(end.complemento || '');
                                }
                              }
                            }}
                            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]"
                          >
                            {tipoEntrega !== 'entrega' && <option value="" disabled>Retirada na loja — escolha um endereço pra entregar</option>}
                            {enderecosDoCliente.map(e => (
                              <option key={e.id} value={e.id}>{formatarEnderecoUI(e)}</option>
                            ))}
                            <option value="__novo__">+ Cadastrar novo endereço</option>
                          </select>
                        </div>
                      )}

                      {/* Sub-form de "+ Novo endereço" — campos separados,
                          submit envia body.endereco_novo. */}
                      {enderecosDoCliente.length > 0 && tipoEntrega === 'entrega' && modoEndereco === 'novo' && (
                        <div className="space-y-2 rounded-lg border border-dashed border-[#F7941D] bg-[#FFF3E0]/40 p-3">
                          <p className="text-xs font-medium text-[#E8850A]">Novo endereço para {clienteEncontrado?.nome || nomeCliente || 'este cliente'}</p>
                          <BuscaEndereco
                            onSelecionar={end => setEnderecoNovoForm(f => ({
                              ...f,
                              cep: end.cep || f.cep,
                              rua: end.rua || f.rua,
                              numero: end.numero || f.numero,
                              bairro: end.bairro || f.bairro,
                              cidade: end.cidade || f.cidade,
                              estado: end.estado || f.estado,
                            }))}
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <input type="text" placeholder="Apelido (ex: Obra, Casa)" value={enderecoNovoForm.apelido}
                              onChange={ev => setEnderecoNovoForm(f => ({ ...f, apelido: ev.target.value }))}
                              autoComplete="off" data-lpignore="true" data-1p-ignore="true"
                              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                            <input type="text" placeholder="CEP" value={enderecoNovoForm.cep}
                              onChange={ev => setEnderecoNovoForm(f => ({ ...f, cep: ev.target.value }))}
                              autoComplete="postal-code"
                              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                          </div>
                          <input type="text" placeholder="Rua *" value={enderecoNovoForm.rua}
                            onChange={ev => setEnderecoNovoForm(f => ({ ...f, rua: ev.target.value }))}
                            autoComplete="address-line1"
                            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                          <div className="grid grid-cols-2 gap-2">
                            <input type="text" placeholder="Número *" value={enderecoNovoForm.numero}
                              onChange={ev => setEnderecoNovoForm(f => ({ ...f, numero: ev.target.value }))}
                              autoComplete="address-line2"
                              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                            <input type="text" placeholder="Complemento" value={enderecoNovoForm.complemento}
                              onChange={ev => setEnderecoNovoForm(f => ({ ...f, complemento: ev.target.value }))}
                              autoComplete="off"
                              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                          </div>
                          <input type="text" placeholder="Bairro" value={enderecoNovoForm.bairro}
                            onChange={ev => setEnderecoNovoForm(f => ({ ...f, bairro: ev.target.value }))}
                            autoComplete="address-level3"
                            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                          <div className="grid grid-cols-3 gap-2">
                            <input type="text" placeholder="Cidade" value={enderecoNovoForm.cidade}
                              onChange={ev => setEnderecoNovoForm(f => ({ ...f, cidade: ev.target.value }))}
                              autoComplete="address-level2"
                              className="col-span-2 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                            <input type="text" placeholder="UF" maxLength={2} value={enderecoNovoForm.estado}
                              onChange={ev => setEnderecoNovoForm(f => ({ ...f, estado: ev.target.value.toUpperCase() }))}
                              autoComplete="address-level1"
                              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                          </div>
                        </div>
                      )}

                        {enderecosDoCliente.length === 0 && (
                          <p className="text-xs text-gray-500">Sem endereço cadastrado. Pra entregar, marque &quot;Entrega no Endereço&quot; abaixo e preencha.</p>
                        )}
                      </div>
                    </div>
                  ) : modoNovoCliente ? (
                    <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-500 mb-1">Nome do cliente *</label>
                      <input type="text" placeholder="Nome completo" value={nomeCliente} onChange={e => { setNomeCliente(e.target.value); setClienteNomeNovo(e.target.value); }}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-500 mb-1">Telefone *</label>
                      <input type="tel" placeholder="(11) 99999-9999" value={whatsappCliente} onChange={e => {
                        const v = e.target.value;
                        setWhatsappCliente(v);
                        setClienteTelefoneNovo(v);
                        setClienteEncontrado(null);
                        const digits = v.replace(/\D/g, '');
                        if (digits.length >= 8) {
                          clearTimeout((window as typeof window & {_wTimer?: ReturnType<typeof setTimeout>})._wTimer);
                          (window as typeof window & {_wTimer?: ReturnType<typeof setTimeout>})._wTimer = setTimeout(async () => {
                            try {
                              setClienteBuscandoNum(true);
                              const cli = await buscarClientePorTelefoneExato(digits);
                              if (cli) {
                                await aplicarClienteEncontrado(cli);
                              } else {
                                setClienteEncontrado(null);
                                setEnderecosDoCliente([]);
                                setEnderecoIdSelecionado(null);
                              }
                            } catch {} finally { setClienteBuscandoNum(false); }
                          }, 400);
                        }
                      }}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                    </div>
                      <button onClick={() => setModoNovoCliente(false)} className="text-xs font-semibold text-[#F7941D] hover:underline">← Buscar cliente cadastrado</button>
                    </div>
                  ) : (
                    <div>
                      <div className="relative">
                        <input
                          type="text"
                          autoFocus
                          placeholder="Telefone ou nome do cliente..."
                          value={buscaClienteForm}
                          onChange={e => setBuscaClienteForm(e.target.value)}
                          className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]"
                        />
                        {buscandoClienteForm && <span className="absolute right-3 top-3 text-xs text-gray-400">buscando…</span>}
                        {resultadosClienteForm.length > 0 && (
                          <div className="absolute z-20 mt-1 w-full bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden max-h-72 overflow-y-auto">
                            {resultadosClienteForm.map(c => (
                              <button key={c.id} onClick={() => escolherClienteForm(c)}
                                className="w-full text-left px-3 py-2 hover:bg-orange-50 border-b border-gray-50 last:border-0">
                                <p className="text-sm font-medium text-gray-800">{c.nome}</p>
                                <p className="text-xs text-gray-500">{formatarTelefoneBR(c.telefone)}{c.bairro || c.cidade ? ` · ${[c.bairro, c.cidade].filter(Boolean).join(' — ')}` : ''}</p>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      {buscaClienteForm.trim().length >= 2 && !buscandoClienteForm && resultadosClienteForm.length === 0 && (
                        <p className="text-xs text-gray-500 mt-1.5">Nenhum cliente encontrado.</p>
                      )}
                      <button onClick={iniciarClienteNovo} className="mt-2 text-sm font-semibold text-[#F7941D] hover:underline">
                        + Cadastrar novo cliente{buscaClienteForm.trim() ? ` "${buscaClienteForm.trim()}"` : ''}
                      </button>
                    </div>
                  )}
                </div>

                <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
                  <div className="p-4 border-b border-gray-100 bg-gray-50">
                    <h2 className="font-bold text-gray-700 mb-2">Produtos</h2>
                    {/* Busca de produto direto no orcamento. Calculadoras (ferro,
                        madeira, laje) e meio m3 continuam no Catalogo. */}
                    <div className="relative">
                      <input
                        type="text"
                        placeholder="Buscar produto por nome ou código..."
                        value={buscaProdutoForm}
                        onChange={e => setBuscaProdutoForm(e.target.value)}
                        onBlur={() => setTimeout(() => setBuscaProdutoForm(''), 150)}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#F7941D]"
                      />
                      {buscaProdutoForm.trim().length >= 2 && (() => {
                        const q = buscaProdutoForm.trim().toLowerCase();
                        const achados = produtos
                          .filter(p => !ehProdutoCalculadoraMadeira(p))
                          .filter(p => p.nome.toLowerCase().includes(q) || (p.codigo || '').toLowerCase().includes(q))
                          .slice(0, 10);
                        return (
                          <div className="absolute z-20 mt-1 w-full bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden max-h-80 overflow-y-auto">
                            {achados.length === 0 ? (
                              <p className="px-3 py-2 text-sm text-gray-500">Nenhum produto encontrado.</p>
                            ) : achados.map(p => (
                              <button key={p.id}
                                onMouseDown={e => { e.preventDefault(); adicionarItem(p); setBuscaProdutoForm(''); }}
                                className="w-full flex items-center justify-between gap-3 text-left px-3 py-2 hover:bg-orange-50 border-b border-gray-50 last:border-0">
                                <span className="min-w-0">
                                  <span className="block text-sm font-medium text-gray-800 truncate">{p.nome}</span>
                                  <span className="block text-xs text-gray-500">{p.categoria}</span>
                                </span>
                                <span className="shrink-0 text-sm font-semibold text-[#F7941D]">R$ {formatBRL(p.preco)}/{p.unidade}</span>
                              </button>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                  {itens.length === 0 && (
                    <p className="p-4 text-sm text-gray-400">
                      Nenhum produto ainda. Busque acima ou use o <button onClick={() => setAbaAtiva('produtos')} className="text-[#F7941D] font-semibold hover:underline">Catálogo</button> (calculadoras de ferro, madeira e laje).
                    </p>
                  )}
                  {itens.map(item => {
                    const stepVal = item.produto.unidade === 'm³' ? 0.5 : 1;
                    return (
                      <div key={item.produto.id} className="flex items-center gap-3 p-4 border-b border-gray-50 last:border-0">
                        <div className="flex-1">
                          <p className="font-medium text-gray-800 text-sm">{item.produto.nome}</p>
                          <div className="flex items-center gap-1 mt-0.5">
                            <span className="text-xs text-gray-500">R$</span>
                            <input
                              type="number" min={0} step={0.01}
                              value={item.preco_custom ?? item.produto.preco}
                              onChange={e => { const v = parseFloat(e.target.value); setPrecoCustom(item.produto.id, isNaN(v) ? null : v); }}
                              className="w-20 text-xs border border-gray-200 rounded px-1.5 py-1 text-gray-700 focus:outline-none focus:ring-1 focus:ring-[#F7941D] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" />
                            <span className="text-xs text-gray-500">/{item.produto.unidade}</span>
                            {item.preco_custom != null && item.preco_custom !== item.produto.preco && (
                              <span className="text-[10px] text-[#F7941D] font-semibold whitespace-nowrap">✎ alterado</span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button onClick={() => removerItem(item.produto.id)} className="w-7 h-7 bg-red-100 text-red-600 rounded font-bold hover:bg-red-200 transition text-sm">-</button>
                          <input type="number" value={item.quantidade} min={0} step={stepVal}
                            onChange={e => { const v = parseFloat(e.target.value); if (!isNaN(v)) setQuantidade(item.produto.id, v); }}
                            className="w-16 text-center font-bold border border-gray-200 rounded px-1 py-1 text-sm [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" />
                          <button onClick={() => adicionarItem(item.produto)} className="w-7 h-7 bg-green-100 text-green-600 rounded font-bold hover:bg-green-200 transition text-sm">+</button>
                        </div>
                        <p className="w-24 text-right font-bold text-[#F7941D] text-sm">R$ {formatBRL((item.preco_custom ?? item.produto.preco) * item.quantidade)}</p>
                        <button onClick={() => setItens(prev => prev.filter(i => i.produto.id !== item.produto.id))}
                          title="Tirar este produto do orçamento"
                          className="text-xs font-medium text-red-600 hover:text-red-700 hover:underline">Remover</button>
                      </div>
                    );
                  })}
                </div>


                <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
                  <h2 className="font-bold text-gray-700 mb-3">📝 Notas / Especificações</h2>
                  <textarea
                    placeholder="Anote os detalhes do pedido (ex: 2 sapatas 20x20, 3 vigas de 4m, ferro 3/8 para coluna...)"
                    value={observacoes}
                    onChange={e => setObservacoes(e.target.value)}
                    rows={4}
                    className="w-full border border-gray-300 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D] resize-none"
                  />
                </div>
                <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
                  <h2 className="font-bold text-gray-700 mb-3">Forma de Entrega</h2>
                  <div className="flex gap-3 mb-4">
                    {(['retirada', 'entrega'] as const).map(tipo => (
                      <button key={tipo} onClick={() => setTipoEntrega(tipo)}
                        className={`flex-1 py-2 rounded-lg text-sm font-medium border-2 transition ${tipoEntrega === tipo ? 'border-[#F7941D] bg-[#FFF3E0] text-[#F7941D]' : 'border-gray-200 text-gray-600 hover:border-gray-300'}`}>
                        {tipo === 'retirada' ? 'Retirar na Loja' : 'Entrega no Endereço'}
                      </button>
                    ))}
                  </div>
                  {tipoEntrega === 'entrega' && (
                    <div className="space-y-3">
                      {enderecosDoCliente.length > 0 && (
                        <p className="text-sm text-gray-700">
                          📍 {modoEndereco === 'novo'
                            ? 'Novo endereço (preenchido no cartão do cliente)'
                            : formatarEnderecoUI(enderecosDoCliente.find(x => x.id === enderecoIdSelecionado) || enderecosDoCliente[0])}
                          <span className="text-xs text-gray-400"> · troque no cartão do cliente, acima</span>
                        </p>
                      )}
                      {/* Form de cliente novo / sem enderecos cadastrados —
                          campos separados (Step 4 Tarefa 2) que alimentam
                          body.endereco_novo no submit (Step 4 Tarefa 3).
                          Mantem busca smart como helper de autocomplete
                          (CEP/Google Places populam os separados). */}
                      {enderecosDoCliente.length === 0 && (
                        <>
                          {/* Apelido opcional */}
                          <input type="text" placeholder="Apelido (ex: Obra, Casa) — opcional" value={apelidoEndereco}
                            onChange={e => setApelidoEndereco(e.target.value)}
                            autoComplete="off" data-lpignore="true" data-1p-ignore="true"
                            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />

                          {/* Busca smart — preenche os separados via CEP ou Google Places */}
                          <div className="relative flex gap-2">
                            <input
                              type="text"
                              placeholder="🔍 Buscar por CEP ou rua (opcional)"
                              value={buscaEndereco || cepDestino}
                              onChange={e => {
                                const val = e.target.value;
                                setBuscaEndereco(val);
                                // Bug 2: sempre sincroniza cepDestino com o input
                                // (incluindo apagar pra ''). Sem isso, apagar o input
                                // mantinha cepDestino antigo e o value caia no
                                // fallback cepDestino, mostrando o CEP de volta.
                                const cleaned = val.replace(/\D/g, '');
                                setCepDestino(cleaned);
                                if (debounceRef.current) clearTimeout(debounceRef.current);
                                if (val.length >= 3 && !/^\d{8}$/.test(val.replace(/\D/g, ''))) {
                                  debounceRef.current = setTimeout(async () => {
                                    try {
                                      const res = await fetch(`/api/endereco?type=autocomplete&q=${encodeURIComponent(val)}`, { cache: 'no-store' });
                                      const data = await res.json();
                                      const mapped = (data.suggestions || []).map((s: {place_id: string; descricao: string}) => ({ place_id: s.place_id, description: s.descricao }));
                                      setSugestoesEndereco(mapped);
                                      setMostrandoSugestoes(mapped.length > 0);
                                    } catch {}
                                  }, 300);
                                } else {
                                  setSugestoesEndereco([]);
                                  setMostrandoSugestoes(false);
                                }
                              }}
                              onKeyDown={e => e.key === 'Enter' && buscarEnderecoSmart(buscaEndereco || cepDestino)}
                              autoComplete="postal-code"
                              className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]"
                            />
                            {mostrandoSugestoes && sugestoesEndereco.length > 0 && (
                              <ul className="absolute top-full left-0 right-0 z-50 bg-white border border-gray-300 rounded-xl shadow-lg mt-1 max-h-48 overflow-y-auto">
                                {sugestoesEndereco.map(s => (
                                  <li key={s.place_id}
                                    className="px-3 py-2 text-sm hover:bg-orange-50 cursor-pointer border-b border-gray-100 last:border-0"
                                    onClick={async () => {
                                      setMostrandoSugestoes(false);
                                      setSugestoesEndereco([]);
                                      setErroFrete('');
                                      try {
                                        const res = await fetch(`/api/endereco?type=details&place_id=${s.place_id}`, { cache: 'no-store' });
                                        const data = await res.json();
                                        if (data.error) {
                                          setErroFrete(data.error);
                                          return;
                                        }
                                        // Popula campos separados a partir da resposta do Google Places.
                                        if (data.logradouro) setRuaDestino(data.logradouro);
                                        if (data.bairro) setBairroDestino(data.bairro);
                                        if (data.cidade) setCidadeDestino(data.cidade);
                                        if (data.estado) setEstadoDestino(data.estado);
                                        if (data.cep) setCepDestino(data.cep);
                                        // enderecoViaCEP mantido em paralelo durante o deploy gap.
                                        if (data.logradouro) setEnderecoViaCEP(data.logradouro + (data.bairro ? ', ' + data.bairro : '') + (data.cidade ? ', ' + data.cidade + '-' + data.estado : ''));
                                        setBuscaEndereco(s.description);
                                      } catch {
                                        setErroFrete('Erro ao buscar detalhes do endereço.');
                                      }
                                    }}
                                  >📍 {s.description}</li>
                                ))}
                              </ul>
                            )}
                            <button
                              onClick={() => buscarEnderecoSmart(buscaEndereco || cepDestino)}
                              disabled={buscandoEndereco}
                              className="bg-[#F7941D] text-white px-4 py-2 rounded-lg text-sm hover:bg-[#E8850A] transition disabled:opacity-50"
                            >
                              {buscandoEndereco ? '...' : 'Buscar'}
                            </button>
                          </div>
                          {erroFrete && <p className="text-xs text-red-500">{erroFrete}</p>}

                          {/* Campos separados — editaveis manualmente. CEP fica
                              espelhado em cepDestino (state ja usado pela busca). */}
                          <input type="text" placeholder="Rua *" value={ruaDestino}
                            onChange={e => setRuaDestino(e.target.value)}
                            autoComplete="address-line1"
                            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                          <div className="grid grid-cols-2 gap-2">
                            <input type="text" placeholder="Número *" value={numeroEndereco}
                              onChange={e => setNumeroEndereco(e.target.value)}
                              autoComplete="address-line2"
                              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                            <input type="text" placeholder="Complemento (opcional)" value={complementoEndereco}
                              onChange={e => setComplementoEndereco(e.target.value)}
                              autoComplete="off"
                              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                          </div>
                          <input type="text" placeholder="Bairro" value={bairroDestino}
                            onChange={e => setBairroDestino(e.target.value)}
                            autoComplete="address-level3"
                            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                          <div className="grid grid-cols-3 gap-2">
                            <input type="text" placeholder="Cidade" value={cidadeDestino}
                              onChange={e => setCidadeDestino(e.target.value)}
                              autoComplete="address-level2"
                              className="col-span-2 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                            <input type="text" placeholder="UF" maxLength={2} value={estadoDestino}
                              onChange={e => setEstadoDestino(e.target.value.toUpperCase())}
                              autoComplete="address-level1"
                              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                          </div>
                        </>
                      )}
                      <input type="text" placeholder="Quem vai receber? (opcional)" value={recebedor} onChange={e => setRecebedor(e.target.value)}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Data de entrega</label>
                        <input type="date" value={dataEntrega} min={todayStr} onChange={e => setDataEntrega(e.target.value)}
                          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                        <SeletorPeriodo data={dataEntrega} valor={periodoEntrega} onChange={setPeriodoEntrega} ignorarId={editandoId} />
                      </div>
                    </div>
                  )}
          {tipoEntrega === 'retirada' && (
            <div className="mt-3">
              <label className="block text-sm font-medium text-gray-700 mb-1">📅 Data de retirada</label>
              <input
                type="date"
                className="w-full border border-gray-200 rounded-lg p-2.5 text-sm focus:ring-2 focus:ring-orange-400 focus:border-transparent"
                value={dataRetirada}
                min={new Date().toISOString().split('T')[0]}
                onChange={e => setDataRetirada(e.target.value)}
              />
            </div>
          )}
                </div>

                {previsaoFechar && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm">
                    <p className="font-semibold text-amber-900">
                      🗓️ Ferragem pronta ~ {new Date(previsaoFechar.data_pronta + 'T12:00:00').toLocaleDateString('pt-BR')}
                    </p>
                    <p className="text-xs text-amber-800 mt-0.5">
                      {previsaoFechar.metros.toLocaleString('pt-BR')} m neste pedido · {previsaoFechar.dias_uteis} dia(s) útil(eis) contando a fila atual. Use como base pra combinar a data de entrega.
                    </p>
                  </div>
                )}

              {editandoId && (
                <div className="bg-yellow-100 border border-yellow-400 text-yellow-800 px-4 py-2 rounded-xl mb-2 text-sm font-medium flex justify-between items-center">
                  <span>✏️ Editando orçamento {orcamentos.find(o => o.id === editandoId)?.codigo || editandoId}</span>
                  <button type="button" onClick={cancelarEdicao} className="text-yellow-700 hover:text-yellow-900 font-bold ml-2">✕ Cancelar</button>
                </div>
              )}
                            <div className="bg-orange-50 border border-orange-200 rounded-xl p-4 mb-4">
                {/* Sem seletor de status: o andamento e pelos botoes (Confirmar
                    venda, entregas, retirada, cancelar venda). */}
                <h3 className="font-bold text-[#F7941D] text-sm mb-3">💰 Pagamento</h3>
                <div className="grid grid-cols-1 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Condição</label>
                    <select value={condicaoPagamentoForm} onChange={e => { const v = e.target.value; setCondicaoPagamentoForm(v); if (editandoId) { fetch(`/api/orcamentos/${editandoId}`, { method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify({ condicao_pagamento: v }) }); } }} className="w-full text-sm border border-orange-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-300">
                      {Object.entries(CONDICAO_PAGAMENTO_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </div>
                  {condicaoPagamentoForm === 'prazo' && (
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">Vence em</label>
                      <input type="date" value={vencimentoForm} onChange={e => { const v = e.target.value; setVencimentoForm(v); if (editandoId) { fetch(`/api/orcamentos/${editandoId}`, { method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify({ vencimento: v || null }) }); } }} className="w-full text-sm border border-orange-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-300" />
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Forma de Pagamento</label>
                    <select value={formaPagamentoForm} onChange={e => { const v = e.target.value; setFormaPagamentoForm(v); if (editandoId) { fetch(`/api/orcamentos/${editandoId}`, { method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify({ forma_pagamento: v }) }); } }} className="w-full text-sm border border-orange-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-300">
                      <option value="">Forma de pagamento...</option>
                      <option value="dinheiro">Dinheiro</option>
                      <option value="pix">PIX</option>
                      <option value="debito">Débito</option>
                      <option value="credito">Crédito</option>
                      <option value="boleto">Boleto</option>
                    </select>
                  </div>
                </div>
              </div>
              </div>
            )}
          </div>
          {/* Painel lateral: resumo e acoes, como no sistema de referencia — o
              cliente que ja quer fechar nao precisa gerar orcamento, abrir e
              confirmar. No celular desce pra baixo do formulario. */}
          <aside className="mt-4 lg:mt-0">
            <div className="lg:sticky lg:top-4 space-y-3">
              <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
                <h2 className="font-bold text-gray-800 mb-2">Resumo</h2>
                <div className="flex justify-between text-sm text-gray-600 mb-1"><span>Subtotal ({itens.length} {itens.length === 1 ? 'item' : 'itens'})</span><span className="font-medium text-gray-800">R$ {formatBRL(subtotal)}</span></div>
                {totalProdutosFinal < subtotal - 0.005 && (
                  <div className="flex justify-between text-sm text-gray-600 mb-1"><span>Desconto</span><span className="font-medium text-green-700">− R$ {formatBRL(subtotal - totalProdutosFinal)}</span></div>
                )}
                {tipoEntrega === 'entrega' && (
                  <div className="mt-2 pt-2 border-t border-dashed border-gray-200">
                    <div className="flex items-center justify-between gap-2 text-sm text-gray-600">
                      <label htmlFor="valor-frete">Frete <span className="text-xs text-gray-400">(opcional)</span></label>
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-gray-400">R$</span>
                        <input id="valor-frete" type="number" min="0" step="5" inputMode="decimal"
                          value={valorFrete || ''} placeholder="0"
                          onChange={e => setValorFrete(Math.max(0, Number(e.target.value.replace(',', '.')) || 0))}
                          className="w-24 text-right border border-gray-300 rounded-lg px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-1">
                      <button type="button" onClick={calcularSugestaoFrete} disabled={calculandoFrete}
                        className="text-xs text-[#E8850A] underline disabled:opacity-50">
                        {calculandoFrete ? 'Calculando...' : 'Sugerir valor pela distância'}
                      </button>
                      {valorFrete > 0 && (
                        <button type="button" onClick={() => setValorFrete(0)} className="text-xs text-gray-400 underline">sem frete</button>
                      )}
                    </div>
                    {erroSugestaoFrete && <p className="text-xs text-red-500 mt-1">{erroSugestaoFrete}</p>}
                    {freteSugestao && (
                      <div className="mt-1 text-xs text-gray-600 bg-orange-50 border border-orange-100 rounded-lg p-2">
                        <div>{freteSugestao.distancia_km.toLocaleString('pt-BR')} km · ~{freteSugestao.duracao_min} min de ida</div>
                        <div>Custo da viagem (ida e volta + descarga): <b>R$ {formatBRL(freteSugestao.custo_estimado)}</b></div>
                        {!freteSugestao.dentro_area && <div className="text-red-600 font-medium">Fora da área de entrega (acima de 30 km)</div>}
                        {freteSugestao.dentro_raio_gratis && <div className="text-green-700">Até 5 km: entrega grátis pela política atual</div>}
                        <div className="flex items-center justify-between mt-1">
                          <span>Sugerido: <b>R$ {formatBRL(freteSugestao.frete_sugerido)}</b></span>
                          <button type="button" onClick={() => setValorFrete(freteSugestao.frete_sugerido)}
                            className="px-2 py-0.5 rounded bg-[#F7941D] text-white font-medium">usar</button>
                        </div>
                      </div>
                    )}
                    {totalFrete > 0 && (
                      <div className="flex justify-between text-sm text-gray-600 mt-1"><span>Frete</span><span className="font-medium text-gray-800">+ R$ {formatBRL(totalFrete)}</span></div>
                    )}
                  </div>
                )}
                <div className="flex justify-between items-baseline mt-2 pt-2 border-t border-gray-200"><span className="font-bold text-gray-800">Total</span><span className="font-bold text-2xl text-[#E8850A]">R$ {formatBRL(totalFinal)}</span></div>
              {/* Card pricing */}
              {(() => {
                const p = montarParcelasCartao(totalFinal, ACRESCIMO_CARTAO);
                return (
                  <div className="mt-3 pt-3 border-t border-gray-100 text-sm">
                    <div className="flex justify-between text-gray-600 mb-1"><span>💵 À vista (PIX/dinheiro):</span><span className="font-bold text-gray-800">R$ {formatBRL(p.valorAVista)}</span></div>
                    <div className="text-gray-600 mb-1"><span className="block font-medium">💳 Cartão até 3x sem juros:</span>
                      <div className="flex flex-wrap gap-1 mt-1">{p.semJuros.map(par => (<span key={par.n} className="text-xs bg-green-50 border border-green-200 rounded px-2 py-0.5 text-green-700">{par.n}x R$ {formatBRL(par.valor)}</span>))}</div>
                    </div>
                    <div className="text-gray-600"><span className="block font-medium">💳 Cartão 4x-6x (+8%):</span>
                      <div className="flex flex-wrap gap-1 mt-1">{p.comAcrescimo.map(par => (<span key={par.n} className="text-xs bg-orange-50 border border-orange-200 rounded px-2 py-0.5 text-orange-700">{par.n}x R$ {formatBRL(par.valor)}</span>))}</div>
                    </div>
                  </div>
                );
              })()}
              </div>
              {/* Simulador de desconto na lateral, perto do total e dos botoes. */}
              {/* === SIMULADOR DE DESCONTO === */}
              {itens.length > 0 && (() => {
                const MARGEM_MINIMA = 0.20;
                const custoTotal = itens.reduce((sum, item) => sum + ((item.produto.preco_custo || 0) * item.quantidade), 0);
                const margemAtual = total > 0 ? (total - custoTotal) / total : 0;
                const totalMinimo = custoTotal > 0 ? custoTotal / (1 - MARGEM_MINIMA) : 0;
                const descontoMaxReais = Math.max(0, total - totalMinimo);
                const totalComDesconto = descontoCustom > 0 ? total * (1 - descontoCustom / 100) : total;
                const margemComDesconto = totalComDesconto > 0 ? (totalComDesconto - custoTotal) / totalComDesconto : 0;
                const getMargemColor = (m: number) => m >= 0.30 ? 'text-green-600' : m >= 0.20 ? 'text-yellow-600' : 'text-red-600';

                // Duas sugestoes (5% e 10%), travadas no maximo que mantem 20% de
                // margem, em reais inteiros. A atendente oferece a menor primeiro.
                const arred = (v: number) => Math.floor(v);
                const sugestoes = [0.05, 0.10]
                  .map(f => arred(Math.min(total * f, descontoMaxReais)))
                  .filter((v, k, arr) => v > 0 && arr.indexOf(v) === k)
                  .map(v => { const nt = total - v; return { valor: v, pct: (v / total) * 100, margem: nt > 0 ? (nt - custoTotal) / nt : 0 }; });
                const fmt = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2 });
                const aplicarValor = (v: number) => {
                  setDescontoModo('valor');
                  setDescontoValorInput(v);
                  setDescontoCustom(total > 0 ? Math.min(100, (v / total) * 100) : 0);
                };
                return custoTotal > 0 ? (
                  <div className="bg-blue-50 border border-blue-200 rounded-xl p-3">
                    <div className="flex items-center justify-between gap-2 text-sm font-bold text-blue-800">
                      <span>💰 Desconto</span>
                      <span className="text-xs font-normal text-blue-600">Margem <b className={getMargemColor(margemAtual)}>{(margemAtual * 100).toFixed(1)}%</b> · máx R$ {fmt(descontoMaxReais)}</span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-sm text-blue-700">R$</span>
                      <input type="number" min="0" max={total} step="1" inputMode="decimal"
                        value={descontoValorInput || ''}
                        onChange={e => aplicarValor(parseFloat(e.target.value) || 0)}
                        className="w-28 border border-blue-300 rounded-lg px-2 py-1.5 text-sm text-center focus:outline-none focus:ring-2 focus:ring-blue-400"
                        placeholder="0" aria-label="Desconto em reais" />
                      {descontoCustom > 0 ? (
                        <span className={`text-xs ${getMargemColor(margemComDesconto)}`}>
                          = {descontoCustom.toFixed(1)}% · fica R$ {fmt(totalComDesconto)} · margem {(margemComDesconto * 100).toFixed(1)}%
                        </span>
                      ) : <span className="text-xs text-gray-500">sem desconto</span>}
                      {descontoCustom > 0 && (
                        <button type="button" onClick={() => aplicarValor(0)} className="ml-auto text-xs text-blue-700 underline">tirar</button>
                      )}
                    </div>
                    {margemComDesconto < MARGEM_MINIMA && descontoCustom > 0 && (
                      <p className="mt-1 text-xs text-red-600 font-medium">⚠️ Margem abaixo de 20%. Reduza o desconto.</p>
                    )}
                    {sugestoes.length > 0 && (
                      <div className="mt-2 grid grid-cols-2 gap-1.5">
                        {sugestoes.map(sg => {
                          const ativo = Math.abs(descontoValorInput - sg.valor) < 0.5 && descontoCustom > 0;
                          return (
                            <button type="button" key={sg.valor} onClick={() => aplicarValor(ativo ? 0 : sg.valor)}
                              className={`rounded-lg border px-2 py-1.5 text-left text-xs transition ${ativo ? 'border-green-600 bg-green-100 ring-2 ring-green-400' : 'border-green-300 bg-white hover:bg-green-50'}`}>
                              <span className="block font-bold text-gray-800">− R$ {sg.valor.toLocaleString('pt-BR')}</span>
                              <span className={getMargemColor(sg.margem)}>margem {(sg.margem * 100).toFixed(1)}%</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <p className="mt-1.5 text-[11px] text-blue-700">Ofereça o menor primeiro. Máximo mantém 20% de margem.</p>
                  </div>
                ) : null;
              })()}
              {/* Acoes em duas secoes: salvar orcamento (cliente ainda decide) em
                  cima, neutro; venda fechada embaixo, verde e com confirmacao. A
                  atendente confundia os dois botoes quando eram vizinhos (out/2026). */}
              <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
                {!enderecoResolvido && tipoEntrega === 'entrega' && (
                  <div className="text-sm text-red-600 mb-2">Informe o endereço de entrega antes de salvar.</div>
                )}
                {itens.length === 0 && (
                  <div className="text-sm text-gray-500 mb-2">Adicione pelo menos um produto pra salvar.</div>
                )}
                {statusPedidoForm === 'orcamento' ? (
                  <>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 mb-1">Ainda é orçamento</p>
                    <button onClick={() => salvarEGerarOrcamento()} disabled={salvandoOrcamento || !enderecoResolvido || itens.length === 0}
                      className="w-full bg-white border-2 border-gray-300 text-gray-800 py-3 rounded-xl font-bold hover:bg-gray-50 transition disabled:opacity-60">
                      {salvandoOrcamento ? 'Salvando...' : editandoId ? '💾 Atualizar orçamento' : '💾 Salvar orçamento'}
                    </button>
                    <p className="text-[11px] text-gray-500 mt-1 leading-snug">O cliente ainda vai decidir. Não baixa estoque nem vira entrega.</p>

                    <div className="my-4 border-t-2 border-dashed border-gray-200" />

                    <p className="text-[11px] font-semibold uppercase tracking-wide text-green-700 mb-1">Cliente fechou a compra</p>
                    <button onClick={() => {
                        const destino = tipoEntrega === 'entrega' ? 'Entrega Pendente' : 'Retirada Pendente';
                        if (!window.confirm(`Confirmar a VENDA?\n\nO pedido vai para ${destino} e o estoque é baixado.\n\nSe o cliente ainda não fechou, cancele e use "Salvar orçamento".`)) return;
                        salvarEGerarOrcamento(tipoEntrega === 'entrega' ? 'entrega_pendente' : 'retirada_pendente');
                      }}
                      disabled={salvandoOrcamento || !enderecoResolvido || itens.length === 0}
                      className="w-full bg-green-600 text-white py-3 px-2 rounded-xl font-bold hover:bg-green-700 transition shadow disabled:opacity-60">
                      {salvandoOrcamento ? 'Salvando...' : tipoEntrega === 'entrega' ? '✅ Confirmar venda (entrega)' : '✅ Confirmar venda (retirada)'}
                    </button>
                    <p className="text-[11px] text-gray-500 mt-1 leading-snug">Vai direto para {tipoEntrega === 'entrega' ? 'Entrega' : 'Retirada'} Pendente e baixa o estoque.</p>
                  </>
                ) : (
                  <button onClick={() => salvarEGerarOrcamento()} disabled={salvandoOrcamento || !enderecoResolvido || itens.length === 0}
                    className="w-full bg-green-600 text-white py-3 rounded-xl font-bold hover:bg-green-700 transition shadow disabled:opacity-60">
                    {salvandoOrcamento ? 'Salvando...' : '💾 Salvar pedido'}
                  </button>
                )}
                {/* Descartar: o cliente desistiu e o carrinho ficava pro proximo
                    cliente. Editando, so larga a edicao — o orcamento salvo fica. */}
                {(itens.length > 0 || nomeCliente || editandoId) && (
                  <button
                    onClick={() => {
                      if (editandoId) { if (window.confirm('Sair da edição sem salvar as mudanças?')) cancelarEdicao(); return; }
                      if (window.confirm('Descartar este orçamento? Os produtos e o cliente saem do formulário.')) resetarFormulario();
                    }}
                    className="w-full mt-4 text-gray-500 py-2 rounded-xl text-sm hover:bg-gray-50 transition">
                    {editandoId ? 'Descartar mudanças' : '🗑️ Descartar orçamento'}
                  </button>
                )}
              </div>
            </div>
          </aside>
          </div>
        )}

        {/* ===== HISTORICO TAB ===== */}
        {abaAtiva === 'historico' && (
          <div className="pb-8">
            <div className="flex flex-col md:flex-row gap-3 mb-6">
              <input type="text" placeholder="Buscar por código, nome, telefone ou número..." value={buscaHistorico}
                onChange={e => setBuscaHistorico(e.target.value)} onKeyDown={e => e.key === 'Enter' && carregarHistorico()}
                className="flex-1 border border-gray-300 rounded-lg px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
              <select value={filtroStatus} onChange={e => setFiltroStatus(e.target.value)}
                className="border border-gray-300 rounded-lg px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]">
                <option value="">Todos os status</option>
                {Object.entries(STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <button onClick={carregarHistorico} className="bg-[#F7941D] text-white px-4 py-2 rounded-lg text-sm hover:bg-[#E8850A] transition">Buscar</button>
              <div className="flex items-center gap-2">
                <label className="text-sm text-gray-500 whitespace-nowrap">De:</label>
                <input type="date" value={filtroDataDe} onChange={e => setFiltroDataDe(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                <label className="text-sm text-gray-500 whitespace-nowrap">Até:</label>
                <input type="date" value={filtroDataAte} onChange={e => setFiltroDataAte(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
              </div>
            </div>
            {loadingHistorico ? (
              <div className="flex justify-center py-12"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#F7941D]"></div></div>
            ) : orcamentos.length === 0 ? (
              <div className="text-center py-16 text-gray-400">
                <p className="text-4xl mb-4">📋</p>
                <p>Nenhum orçamento encontrado</p>
              </div>
            ) : (
              <div>
                <p className="text-sm text-gray-500 mb-4">{totalOrcamentos} orçamento(s) encontrado(s)</p>
                <div className="space-y-3">
                  {orcamentos.map(orc => (
                    <div key={orc.id} className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 cursor-pointer hover:shadow-md transition" onClick={() => abrirDetalhe(orc.id)}>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2 mb-1">
                            <span className="font-bold text-[#F7941D]">{orc.codigo}</span>
                            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLORS[orc.status] || 'bg-gray-100 text-gray-600'}`}>
                              {orc.perdido_em ? 'Perdido' : (STATUS_LABELS[orc.status] || orc.status)}
                            </span>
                            {orc.status_pagamento && (
                              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_PAGAMENTO_COLORS[orc.status_pagamento] || 'bg-gray-100 text-gray-600'}`}>
                                {STATUS_PAGAMENTO_LABELS[orc.status_pagamento] || orc.status_pagamento}
                              </span>
                            )}
                            {orc.forma_pagamento && (
                              <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-gray-100 text-gray-600">
                                {orc.forma_pagamento === 'cartao' ? '💳 Cartão' : orc.forma_pagamento === 'credito' ? '💳 Crédito' : orc.forma_pagamento === 'debito' ? '💳 Débito' : orc.forma_pagamento === 'pix' ? '📱 Pix' : orc.forma_pagamento === 'dinheiro' ? '💵 Dinheiro' : orc.forma_pagamento === 'boleto' ? '📄 Boleto' : orc.forma_pagamento === 'pagamento_na_entrega' ? '🚚 Pgto Entrega' : orc.forma_pagamento}
                              </span>
                            )}
                            
                          </div>
                          <p className="text-sm font-medium text-gray-800">{orc.clientes?.nome || 'Cliente'}</p>
                          <p className="text-xs text-gray-500">{orc.clientes?.telefone || ''} {orc.clientes?.cidade ? `• ${orc.clientes.cidade}-${orc.clientes.estado}` : ''}</p>
                          <p className="text-xs text-gray-400 mt-1">{new Date(orc.criado_em).toLocaleDateString('pt-BR')} {new Date(orc.criado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</p>
                          {(orc.tipo_entrega === 'entrega' && orc.data_entrega) && (() => {
                            // Prefere endereco_completo (REAL do pedido). Fallback
                            // pro clientes.endereco legacy em orfaos.
                            const ec = orc.endereco_completo;
                            const enderecoExibido = ec
                              ? ec.rua + (ec.numero ? ', ' + ec.numero : '') + (ec.bairro ? ' — ' + ec.bairro : '')
                              : orc.clientes?.endereco
                                ? orc.clientes.endereco + (orc.clientes.numero ? ', ' + orc.clientes.numero : '') + (orc.clientes.bairro ? ' — ' + orc.clientes.bairro : '')
                                : '';
                            return (
                              <p className="text-xs text-blue-600 mt-1">🚛 Entrega: {new Date(orc.data_entrega + 'T12:00:00').toLocaleDateString('pt-BR')}{enderecoExibido ? ' · ' + enderecoExibido : ''}</p>
                            );
                          })()}
                          {(orc.tipo_entrega === 'retirada' && orc.data_retirada) && (
                            <p className="text-xs text-green-600 mt-1">🏪 Retirada: {new Date(orc.data_retirada + 'T12:00:00').toLocaleDateString('pt-BR')}</p>
                          )}
                          {orc.resumo_itens && (
                            <p className="text-xs text-gray-500 mt-0.5 truncate max-w-xs">📦 {orc.resumo_itens}</p>
                          )}
                          {orc.clientes?.recebedor && (
                            <p className="text-xs text-gray-500 mt-0.5">👤 Recebedor: {orc.clientes.recebedor}</p>
                          )}
                          {orc.motorista_nome && (
                            <p className="text-xs text-gray-500 mt-0.5">🚗 {orc.motorista_nome}</p>
                          )}
                        </div>
                        <div className="text-right">
                          <p className="text-lg font-bold text-gray-800">R$ {formatBRL(orc.total)}</p>
                          <p className="text-xs text-gray-500 mb-2">{orc.tipo_entrega === 'entrega' ? 'Entrega' : 'Retirada'}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                {/* Paginacao */}
                {totalOrcamentos > 20 && (
                  <div className="flex items-center justify-between mt-4 pt-3 border-t border-gray-100">
                    <button
                      onClick={() => setPaginaHistorico(p => Math.max(1, p - 1))}
                      disabled={paginaHistorico <= 1 || loadingHistorico}
                      className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed font-medium"
                    >
                      ← Anterior
                    </button>
                    <span className="text-sm text-gray-500">
                      Página {paginaHistorico} de {Math.ceil(totalOrcamentos / 20)}
                    </span>
                    <button
                      onClick={() => setPaginaHistorico(p => p + 1)}
                      disabled={paginaHistorico >= Math.ceil(totalOrcamentos / 20) || loadingHistorico}
                      className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed font-medium"
                    >
                      Próxima →
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ===== FERRAGENS TAB ===== */}
        {abaAtiva === 'ferragens' && (
          <div className="pb-8 space-y-6">

            {/* === FILA DE AMARRACAO: capacidade + previsao === */}
            {ferragemFila && (
              <div className="bg-white rounded-xl shadow-sm border border-orange-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
                    <div>
                      <p className="text-xs text-gray-500">Na fila</p>
                      <p className="font-bold text-gray-800">
                        {ferragemFila.resumo.metros_total.toLocaleString('pt-BR')} m · {ferragemFila.resumo.pedidos} pedido(s)
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500">Fila zera em</p>
                      <p className="font-bold text-gray-800">
                        {ferragemFila.resumo.zera_em
                          ? `${new Date(ferragemFila.resumo.zera_em + 'T12:00:00').toLocaleDateString('pt-BR')} · ${ferragemFila.resumo.dias_uteis} dia(s) útil(eis)`
                          : 'Sem fila 🎉'}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500">Capacidade</p>
                      {editandoCapacidade ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={capacidadeInput}
                            onChange={e => setCapacidadeInput(e.target.value)}
                            className="w-16 text-sm border border-orange-200 rounded px-2 py-1"
                          />
                          <span className="text-xs text-gray-500">m/dia</span>
                          <button onClick={salvarCapacidade} className="text-xs bg-[#F7941D] text-white px-2 py-1 rounded">OK</button>
                          <button onClick={() => setEditandoCapacidade(false)} className="text-xs text-gray-400 px-1">×</button>
                        </div>
                      ) : (
                        <p className="font-bold text-gray-800">
                          {ferragemFila.capacidade_m_dia} m/dia
                          {papelUsuario === 'admin' && (
                            <button
                              onClick={() => { setCapacidadeInput(String(ferragemFila.capacidade_m_dia)); setEditandoCapacidade(true); }}
                              className="ml-2 text-xs text-orange-600 hover:text-orange-800 font-normal"
                            >
                              editar
                            </button>
                          )}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-gray-400 mt-2">
                  Previsão por ordem de chegada, {ferragemFila.capacidade_m_dia} m amarrados por dia útil (seg–sáb). Conta o metro linear das peças (vigas/colunas) de cada pedido.
                </p>
              </div>
            )}

            {/* === SECTION 1: PEDIDOS COM FERRAGEM (PENDENTE) === */}
            <div className="bg-white rounded-xl shadow-sm border border-orange-200 p-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-bold text-orange-700">{'\ud83d\udce6'} Pedidos com Ferragem ({ferragens.length})</h2>
                <div className="flex items-center gap-2">
                  <button onClick={() => imprimirOrdensFerragem(ferragens)} disabled={ferragens.length === 0} className="text-xs text-white bg-orange-500 hover:bg-orange-600 px-2 py-1 rounded disabled:opacity-40 font-semibold">
                    🖨️ Imprimir todas
                  </button>
                  <button onClick={carregarFerragens} disabled={loadingFerragens} className="text-xs text-orange-600 hover:text-orange-800 px-2 py-1 rounded hover:bg-orange-50 border border-orange-200">
                    {loadingFerragens ? 'Carregando...' : 'Atualizar'}
                  </button>
                </div>
              </div>
              {loadingFerragens && <p className="text-sm text-gray-400 text-center py-4">Carregando...</p>}
              {!loadingFerragens && ferragens.length === 0 && (
                <p className="text-sm text-gray-400 text-center py-4">Nenhum pedido com ferragem pendente</p>
              )}
              {!loadingFerragens && ferragens.length > 0 && (
                <div className="space-y-3">
                  {ferragens.map(f => {
                    const cliente = (f.clientes as Record<string, unknown>) || {};
                    const itens = (f.orcamento_itens as Array<Record<string, unknown>>) || [];
                    const itensFerro = itens.filter(it => ehItemFerro({
                      produto_nome: it.produto_nome as string | null,
                      produto_id: it.produto_id as string | number | null | undefined,
                    }));
                    const itensExibir = itensFerro.length > 0 ? itensFerro : itens;
                    return (
                      <div key={f.id as string} className="border border-orange-100 rounded-lg bg-orange-50 p-3">
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-gray-800 truncate">{cliente.nome as string}</p>
                            <p className="text-xs text-gray-500">{cliente.telefone as string}</p>
                            <p className="text-xs text-orange-600 font-mono">{f.codigo as string}</p>
                          </div>
                          <p className="font-bold text-gray-800 text-sm shrink-0">R$ {(Number(f.total) || 0).toLocaleString('pt-BR', {minimumFractionDigits:2})}</p>
                        </div>
                        {Boolean(f.data_entrega || f.data_retirada) && (
                          <p className="text-xs text-gray-600 mb-1">
                            {(f.tipo_entrega as string) === 'retirada' ? 'Retirada: ' : 'Entrega: '}
                            {new Date(((f.data_entrega || f.data_retirada) as string) + 'T00:00:00').toLocaleDateString('pt-BR')}
                          </p>
                        )}
                        {(() => {
                          const prev = previsaoFerragem(f.id as string);
                          if (!prev) return null;
                          return (
                            <p className="text-xs mb-1 inline-block bg-amber-100 border border-amber-200 text-amber-800 rounded px-2 py-0.5">
                              🗓️ Ferragem pronta ~ {new Date(prev.data_pronta + 'T12:00:00').toLocaleDateString('pt-BR')} · {prev.metros.toLocaleString('pt-BR')} m
                            </p>
                          );
                        })()}
                        {itensExibir.length > 0 && (
                          <div className="text-xs text-gray-600 mb-2 space-y-0.5">
                            {itensExibir.slice(0, 5).map((it, i) => (
                              <p key={i}>{Number(it.quantidade) || 0} {(it.unidade as string) || ''} {(it.produto_nome as string) || ''}</p>
                            ))}
                            {itensExibir.length > 5 && <p className="text-gray-400">+{itensExibir.length - 5} item(s)</p>}
                          </div>
                        )}
                        <button
                          onClick={() => passarAoFerreiro(f.id as string)}
                          disabled={passandoAoFerreiro === f.id}
                          className="w-full bg-orange-500 text-white text-xs font-bold py-1.5 rounded-lg hover:bg-orange-600 transition disabled:opacity-50"
                        >
                          {passandoAoFerreiro === f.id ? 'Passando...' : 'Passar ao Ferreiro'}
                        </button>
                        <button
                          onClick={() => imprimirOrdensFerragem([f])}
                          className="w-full mt-1 bg-white border border-orange-300 text-orange-700 text-xs font-bold py-1.5 rounded-lg hover:bg-orange-100 transition"
                        >
                          🖨️ Imprimir ordem
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* === SECTION 2: FERRAGEM EM PRODUCAO === */}
            <div className="bg-white rounded-xl shadow-sm border border-yellow-200 p-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-bold text-yellow-700">{'\ud83d\udd28'} Ferragem em Produção ({ferragensProducao.length})</h2>
                <div className="flex items-center gap-2">
                  <button onClick={() => imprimirOrdensFerragem(ferragensProducao)} disabled={ferragensProducao.length === 0} className="text-xs text-white bg-yellow-600 hover:bg-yellow-700 px-2 py-1 rounded disabled:opacity-40 font-semibold">
                    🖨️ Imprimir todas
                  </button>
                  <button onClick={carregarFerragensProducao} disabled={loadingFerragensProducao} className="text-xs text-yellow-700 hover:text-yellow-900 px-2 py-1 rounded hover:bg-yellow-50 border border-yellow-200">
                    {loadingFerragensProducao ? 'Carregando...' : 'Atualizar'}
                  </button>
                </div>
              </div>
              {loadingFerragensProducao && <p className="text-sm text-gray-400 text-center py-4">Carregando...</p>}
              {!loadingFerragensProducao && ferragensProducao.length === 0 && (
                <p className="text-sm text-gray-400 text-center py-4">Nenhuma ferragem em produção</p>
              )}
              {!loadingFerragensProducao && ferragensProducao.length > 0 && (
                <div className="space-y-3">
                  {ferragensProducao.map(f => {
                    const cliente = (f.clientes as Record<string, unknown>) || {};
                    const itens = (f.orcamento_itens as Array<Record<string, unknown>>) || [];
                    const itensFerro = itens.filter(it => ehItemFerro({
                      produto_nome: it.produto_nome as string | null,
                      produto_id: it.produto_id as string | number | null | undefined,
                    }));
                    const itensExibir = itensFerro.length > 0 ? itensFerro : itens;
                    return (
                      <div key={f.id as string} className="border border-yellow-100 rounded-lg bg-yellow-50 p-3">
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-gray-800 truncate">{cliente.nome as string}</p>
                            <p className="text-xs text-gray-500">{cliente.telefone as string}</p>
                            <p className="text-xs text-yellow-700 font-mono">{f.codigo as string}</p>
                          </div>
                          <p className="font-bold text-gray-800 text-sm shrink-0">R$ {(Number(f.total) || 0).toLocaleString('pt-BR', {minimumFractionDigits:2})}</p>
                        </div>
                        {Boolean(f.data_entrega || f.data_retirada) && (
                          <p className="text-xs text-gray-600 mb-1">
                            {(f.tipo_entrega as string) === 'retirada' ? 'Retirada: ' : 'Entrega: '}
                            {new Date(((f.data_entrega || f.data_retirada) as string) + 'T00:00:00').toLocaleDateString('pt-BR')}
                          </p>
                        )}
                        {(() => {
                          const prev = previsaoFerragem(f.id as string);
                          if (!prev) return null;
                          return (
                            <p className="text-xs mb-1 inline-block bg-amber-100 border border-amber-200 text-amber-800 rounded px-2 py-0.5">
                              🗓️ Ferragem pronta ~ {new Date(prev.data_pronta + 'T12:00:00').toLocaleDateString('pt-BR')} · {prev.metros.toLocaleString('pt-BR')} m
                            </p>
                          );
                        })()}
                        {itensExibir.length > 0 && (
                          <div className="text-xs text-gray-600 mb-2 space-y-0.5">
                            {itensExibir.slice(0, 5).map((it, i) => (
                              <p key={i}>{Number(it.quantidade) || 0} {(it.unidade as string) || ''} {(it.produto_nome as string) || ''}</p>
                            ))}
                            {itensExibir.length > 5 && <p className="text-gray-400">+{itensExibir.length - 5} item(s)</p>}
                          </div>
                        )}
                        <button
                          onClick={() => marcarFerragemPronta(f.id as string)}
                          disabled={marcandoPronta === f.id}
                          className="w-full bg-green-600 text-white text-xs font-bold py-1.5 rounded-lg hover:bg-green-700 transition disabled:opacity-50"
                        >
                          {marcandoPronta === f.id ? 'Marcando...' : '✅ Marcar como Pronta'}
                        </button>
                        <button
                          onClick={() => imprimirOrdensFerragem([f])}
                          className="w-full mt-1 bg-white border border-yellow-400 text-yellow-800 text-xs font-bold py-1.5 rounded-lg hover:bg-yellow-100 transition"
                        >
                          🖨️ Imprimir ordem
                        </button>
                        <button
                          onClick={() => voltarFerragemPendente(f.id as string)}
                          disabled={voltandoFerragemPendente === f.id}
                          className="w-full mt-1 bg-gray-200 text-gray-700 text-xs font-bold py-1.5 rounded-lg hover:bg-gray-300 transition disabled:opacity-50"
                        >
                          {voltandoFerragemPendente === f.id ? 'Voltando...' : '↩️ Voltar para Pendente'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* === SECTION 3: FERRAGENS PRONTAS === */}
            <div className="bg-white rounded-xl shadow-sm border border-green-200 p-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-bold text-green-700">{'\u2705'} Ferragens Prontas ({ferragensProntas.length})</h2>
                <button onClick={carregarFerragensProntas} disabled={loadingFerragensProntas} className="text-xs text-green-600 hover:text-green-800 px-2 py-1 rounded hover:bg-green-50 border border-green-200">
                  {loadingFerragensProntas ? 'Carregando...' : 'Atualizar'}
                </button>
              </div>
              {loadingFerragensProntas && <p className="text-sm text-gray-400 text-center py-4">Carregando...</p>}
              {!loadingFerragensProntas && ferragensProntas.length === 0 && (
                <p className="text-sm text-gray-400 text-center py-4">Nenhuma ferragem pronta</p>
              )}
              {!loadingFerragensProntas && ferragensProntas.length > 0 && (
                <div className="space-y-3">
                  {ferragensProntas.map(f => {
                    const cliente = (f.clientes as Record<string, unknown>) || {};
                    const itens = (f.orcamento_itens as Array<Record<string, unknown>>) || [];
                    const itensFerro = itens.filter(it => ehItemFerro({
                      produto_nome: it.produto_nome as string | null,
                      produto_id: it.produto_id as string | number | null | undefined,
                    }));
                    const itensExibir = itensFerro.length > 0 ? itensFerro : itens;
                    return (
                      <div key={f.id as string} className="border border-green-100 rounded-lg bg-green-50 p-3">
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-gray-800 truncate">{cliente.nome as string}</p>
                            <p className="text-xs text-gray-500">{cliente.telefone as string}</p>
                            <p className="text-xs text-green-700 font-mono">{f.codigo as string}</p>
                          </div>
                          <p className="font-bold text-gray-800 text-sm shrink-0">R$ {(Number(f.total) || 0).toLocaleString('pt-BR', {minimumFractionDigits:2})}</p>
                        </div>
                        {Boolean(f.data_entrega || f.data_retirada) && (
                          <p className="text-xs text-gray-600 mb-1">
                            {(f.tipo_entrega as string) === 'retirada' ? 'Retirada: ' : 'Entrega: '}
                            {new Date(((f.data_entrega || f.data_retirada) as string) + 'T00:00:00').toLocaleDateString('pt-BR')}
                          </p>
                        )}
                        {(() => {
                          const prev = previsaoFerragem(f.id as string);
                          if (!prev) return null;
                          return (
                            <p className="text-xs mb-1 inline-block bg-amber-100 border border-amber-200 text-amber-800 rounded px-2 py-0.5">
                              🗓️ Ferragem pronta ~ {new Date(prev.data_pronta + 'T12:00:00').toLocaleDateString('pt-BR')} · {prev.metros.toLocaleString('pt-BR')} m
                            </p>
                          );
                        })()}
                        {itensExibir.length > 0 && (
                          <div className="text-xs text-gray-600 mb-2 space-y-0.5">
                            {itensExibir.slice(0, 5).map((it, i) => (
                              <p key={i}>{Number(it.quantidade) || 0} {(it.unidade as string) || ''} {(it.produto_nome as string) || ''}</p>
                            ))}
                            {itensExibir.length > 5 && <p className="text-gray-400">+{itensExibir.length - 5} item(s)</p>}
                          </div>
                        )}
                        <button
                          onClick={() => voltarParaProducao(f.id as string)}
                          disabled={voltandoProducao === f.id}
                          className="w-full bg-yellow-600 text-white text-xs font-bold py-1.5 rounded-lg hover:bg-yellow-700 transition disabled:opacity-50"
                        >
                          {voltandoProducao === f.id ? 'Voltando...' : '↩️ Voltar para Produção'}
                        </button>
                        <button
                          onClick={() => abrirDetalhe(f.id as string)}
                          className="w-full mt-1 bg-white border border-gray-300 text-gray-700 text-xs font-bold py-1.5 rounded-lg hover:bg-gray-50 transition"
                        >
                          📋 Ver Pedido Completo
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

          </div>
        )}

        {/* ===== ENTREGAS TAB ===== */}
        {abaAtiva === 'entregas' && (
          <div className="pb-8 space-y-6">

            {entregasSemData.length > 0 && (
              <details className="rounded-xl border border-amber-300 bg-amber-50 p-3">
                <summary className="cursor-pointer text-sm font-semibold text-amber-900">
                  📅 {entregasSemData.length} entrega{entregasSemData.length > 1 ? 's' : ''} confirmada{entregasSemData.length > 1 ? 's' : ''} sem data — o cliente ainda vai combinar o dia
                  {(() => {
                    // Fechado, sem data e sem pagar = pedido fantasma: conta no
                    // faturamento e pode nunca sair. Chama atencao no titulo.
                    const semPagar = entregasSemData.filter(e => (Number(e.total) || 0) - (Number(e.valor_pago) || 0) > 0.01).length;
                    return semPagar > 0 ? <span className="ml-2 text-xs font-semibold text-red-700">· {semPagar} sem pagamento</span> : null;
                  })()}
                </summary>
                <div className="mt-2 divide-y divide-amber-200">
                  {entregasSemData.map(e => {
                    const emAberto = (Number(e.total) || 0) - (Number(e.valor_pago) || 0);
                    return (
                    <div key={e.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium text-gray-800 truncate">{e.clientes?.nome || 'Cliente'} <span className="text-gray-400 font-normal">· {e.codigo}</span>{e.parcialmente_programada && <span className="ml-1 text-[11px] font-normal text-indigo-700">· parte já programada, falta o restante</span>}</p>
                        <p className="text-xs text-gray-500">
                          {[e.endereco_completo?.bairro, e.endereco_completo?.cidade].filter(Boolean).join(' — ') || 'sem endereço'} · R$ {formatBRL(Number(e.total) || 0)} · confirmado em {new Date(e.criado_em).toLocaleDateString('pt-BR')}
                          {emAberto > 0.01 && <span className="ml-1 font-semibold text-red-700">· falta pagar R$ {formatBRL(emAberto)}</span>}
                        </p>
                        <p className={`text-xs ${e.motivo_sem_data ? 'text-amber-900' : 'text-gray-400 italic'}`}>
                          {e.motivo_sem_data ? `Motivo: ${e.motivo_sem_data}` : 'Motivo não informado'}
                        </p>
                      </div>
                      <button onClick={() => abrirDetalhe(e.id)}
                        className="shrink-0 text-xs font-semibold text-amber-900 border border-amber-300 bg-white rounded-lg px-2.5 py-1.5 hover:bg-amber-100">Definir data</button>
                    </div>
                    );
                  })}
                </div>
              </details>
            )}

            {/* Toggle Lista | Mapa */}
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex gap-1 bg-gray-100 rounded-lg p-1 w-fit">
                <button
                  onClick={() => setVistaEntregas('lista')}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium transition ${vistaEntregas === 'lista' ? 'bg-white text-[#F7941D] shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                >📋 Lista</button>
                <button
                  onClick={() => setVistaEntregas('mapa')}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium transition ${vistaEntregas === 'mapa' ? 'bg-white text-[#F7941D] shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                >🗺️ Mapa</button>
              </div>
              {/* O modal de gestao ja existia pronto no arquivo, mas nada o abria. */}
              <button
                onClick={() => setMostrarGestaoMotoristas(true)}
                className="text-xs text-gray-600 hover:text-gray-900 px-3 py-1.5 rounded-lg border border-gray-300 hover:bg-gray-50 whitespace-nowrap"
              >⚙️ Motoristas</button>
            </div>

            {vistaEntregas === 'mapa' ? (
              <>
                <MapaEntregas
                  entregas={entregasMapa}
                  selecionadas={selecionadasSet}
                  onToggleSelecionada={toggleSelecionada}
                  onAbrirPedido={abrirDetalhe}
                  ordemRotaGerada={rotaGerada?.entregas?.map(e => e.id)}
                />
                {selecionadas.length > 0 && (
                  <button
                    onClick={() => { setMotoristaRota(''); setMostrarModalRota(true); }}
                    disabled={loadingRota}
                    className="fixed bottom-6 left-1/2 -translate-x-1/2 z-10 bg-orange-500 hover:bg-orange-600 disabled:opacity-60 text-white font-semibold px-6 py-3 rounded-full shadow-lg flex items-center gap-2"
                  >
                    🚚 {loadingRota ? 'Enviando...' : `Enviar para Rota (${selecionadas.length} ${selecionadas.length === 1 ? 'entrega' : 'entregas'})`}
                  </button>
                )}
              </>
            ) : (
            <>

            {/* === SECTION 0: RETIRADAS PENDENTES === */}
            <div className="bg-white rounded-xl shadow-sm border border-purple-200 p-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-bold text-purple-700">🏪 Retiradas Pendentes {!loadingRetiradas && retiradas.length > 0 && <span className="ml-1 text-sm font-normal text-purple-500">({retiradas.length})</span>}</h2>
                <button onClick={carregarRetiradas} disabled={loadingRetiradas} className="text-xs text-purple-600 hover:text-purple-800 px-2 py-1 rounded hover:bg-purple-50 border border-purple-200">
                  {loadingRetiradas ? 'Carregando...' : '↻ Atualizar'}
                </button>
              </div>
              {loadingRetiradas && <div className="flex justify-center py-4"><div className="animate-spin rounded-full h-6 w-6 border-b-2 border-purple-500"></div></div>}
              {!loadingRetiradas && retiradas.length === 0 && (
                <p className="text-sm text-gray-400 text-center py-4">Nenhuma retirada pendente</p>
              )}
              {!loadingRetiradas && retiradas.length > 0 && (
                <div className="space-y-3">
                  {retiradas.map(r => (
                    <div key={r.id} className="border border-purple-100 rounded-lg bg-purple-50 p-3">
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-gray-800 text-sm">{r.clientes?.nome || 'Cliente'} {r.clientes?.telefone && <span className="text-gray-500 font-normal text-xs">— {r.clientes.telefone}</span>}</p>
                          <p className="text-xs text-purple-600 font-mono">{r.codigo}</p>
                        </div>
                        <p className="font-bold text-gray-800 text-sm shrink-0">R$ {(r.total || 0).toLocaleString('pt-BR', {minimumFractionDigits:2})}</p>
                      </div>
                      {r.resumo_itens && <p className="text-xs text-gray-600 mb-1">📦 {r.resumo_itens}</p>}
                      {(r as any).data_retirada && <p className="text-xs text-gray-500 mb-1">📅 Retirada: {new Date((r as any).data_retirada + 'T12:00:00').toLocaleDateString('pt-BR')}</p>}
                      {(r.forma_pagamento || r.status_pagamento) && (
                        <p className="text-xs text-gray-500 mb-2">
                          {r.forma_pagamento && <span>💳 {r.forma_pagamento.charAt(0).toUpperCase() + r.forma_pagamento.slice(1).replace('_', ' ')}</span>}
                          {r.status_pagamento === 'completo' && <span className="ml-1 text-green-600 font-medium">— ✅ Pago</span>}
                          {r.status_pagamento === 'parcial' && <span className="ml-1 text-orange-600 font-medium">— ⚠️ Parcial</span>}
                        </p>
                      )}
                      <button
                        onClick={async () => {
                          setMarcandoRetirado(r.id);
                          try {
                            const res = await fetch(`/api/orcamentos/${r.id}`, {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ status: 'completo', _previous_status: r.status || 'retirada_pendente' }),
                              cache: 'no-store',
                            });
                            if (!res.ok) alert('Não foi possível marcar como retirado. Tente de novo.');
                            await carregarRetiradas();
                            carregarHistorico();
                          } catch (e) { console.error('Erro ao marcar retirado', e); alert('Não foi possível marcar como retirado. Tente de novo.'); }
                          setMarcandoRetirado(null);
                        }}
                        disabled={marcandoRetirado === r.id}
                        className="w-full bg-purple-600 text-white text-xs font-bold py-1.5 rounded-lg hover:bg-purple-700 transition disabled:opacity-50"
                      >
                        {marcandoRetirado === r.id ? 'Marcando...' : '✅ Marcar Retirado'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* === SECTION 1: PENDENTES === */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h2 className="font-bold text-gray-700">Entregas Pendentes do Dia</h2>
                {papelUsuario === 'admin' && capacidadePeriodo != null && (
                  <label className="flex items-center gap-1.5 text-xs text-gray-600">
                    Teto por período
                    <input type="number" inputMode="numeric" min={1} max={40} defaultValue={capacidadePeriodo} key={capacidadePeriodo}
                      onBlur={async ev => {
                        const v = Math.round(Number(ev.target.value));
                        if (!Number.isFinite(v) || v === capacidadePeriodo) return;
                        const r = await fetch('/api/configuracoes', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chave: 'entregas_capacidade_periodo', valor: v }) });
                        if (r.ok) setCapacidadePeriodo(v); else { alert('Valor inválido (1 a 40).'); ev.target.value = String(capacidadePeriodo); }
                      }}
                      className="w-14 border border-gray-300 rounded-lg px-2 py-1 text-sm text-right" />
                    <span className="text-gray-400">entregas</span>
                  </label>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-3 mb-4">
                <input
                  type="date"
                  value={dataEntregas || (() => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); })()}
                  onChange={e => setDataEntregas(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]"
                />
                <button
                  onClick={carregarEntregasDia}
                  disabled={loadingDia}
                  className="bg-orange-500 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-orange-600 disabled:opacity-50 whitespace-nowrap"
                >
                  {loadingDia ? 'Carregando...' : 'Carregar Entregas'}
                </button>
              </div>

              {entregasDia.length > 0 && (() => {
                // Confirmacao do dia: uma mensagem so, no inicio do dia, para
                // todos. Sem confirmacao e sem atender a ligacao, nao carrega.
                const semEnvio = entregasDia.filter(e => !e.confirmacao_status && telefoneWhatsApp(e.cliente_telefone)).length;
                const nPer = (p: 'manha' | 'tarde' | 'sem') => entregasDia.filter(e => p === 'sem' ? e.periodo_entrega !== 'manha' && e.periodo_entrega !== 'tarde' : e.periodo_entrega === p).length;
                return (
                  <div className="mb-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button onClick={pedirConfirmacaoDia} disabled={pedindoConfirmacao || semEnvio === 0}
                        className={`px-4 py-2 rounded-lg text-sm font-bold min-h-[44px] disabled:cursor-not-allowed ${semEnvio === 0 ? 'bg-green-100 text-green-800 border border-green-300' : 'bg-[#25D366] text-white hover:bg-[#1EBE57] disabled:opacity-50'}`}>
                        {pedindoConfirmacao ? 'Enviando…' : semEnvio === 0 ? '✓ Confirmação enviada a todos' : `📲 Enviar Confirmação (${semEnvio})`}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {([['todos', 'Todos', entregasDia.length], ['manha', 'Manhã', nPer('manha')], ['tarde', 'Tarde', nPer('tarde')], ['sem', 'Sem período', nPer('sem')]] as const)
                        .filter(([k, , n]) => k === 'todos' || n > 0)
                        .map(([k, rotulo, n]) => (
                          <button key={k} onClick={() => { setFiltroPeriodoDia(k); setSelecionadas([]); }}
                            className={`text-xs px-3 py-1.5 rounded-full border min-h-[36px] ${filtroPeriodoDia === k ? 'bg-orange-500 text-white border-orange-500' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'}`}>
                            {rotulo} ({n})
                          </button>
                        ))}
                    </div>
                  </div>
                );
              })()}

              {entregasDia.length > 0 && (
                <div className="mb-3 flex gap-3 items-center">
                  <button onClick={selecionarTodas} className="text-xs text-orange-600 hover:underline">
                    Selecionar todas ({entregasDiaFiltradas.length})
                  </button>
                  {selecionadas.length > 0 && (
                    <span className="text-xs text-gray-500">{selecionadas.length} selecionada(s)</span>
                  )}
                </div>
              )}

              {entregasDia.length > 0 && (
                <div className="space-y-2 mb-4">
                  {entregasDiaFiltradas.map((e, idx) => (
                    <div
                      key={e.id}
                      className={`rounded-lg text-sm overflow-hidden ${
                        selecionadas.includes(e.id)
                          ? 'border-2 border-orange-500 bg-orange-50'
                          : 'border border-gray-200'
                      }`}
                    >
                      <div
                        className={`p-3 flex flex-wrap items-start gap-3 cursor-pointer ${
                          selecionadas.includes(e.id) ? 'hover:bg-orange-100' : 'hover:bg-gray-50'
                        }`}
                        onClick={() => toggleSelecionada(e.id)}
                      >
                        <input
                          type="checkbox"
                          checked={selecionadas.includes(e.id)}
                          onChange={() => toggleSelecionada(e.id)}
                          className="mt-0.5 w-4 h-4 accent-orange-500"
                          onClick={ev => ev.stopPropagation()}
                        />
                        <span className="text-gray-400 text-xs mt-0.5 w-5 text-center shrink-0">{idx + 1}</span>
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold">{e.cliente_nome}</p>
                          <p className="text-gray-600 text-xs truncate">{e.endereco}{e.numero ? ', ' + e.numero : ''}{e.bairro ? ' - ' + e.bairro : ''}</p>
                          {e.distancia_km != null && <p className="text-gray-400 text-xs">{e.distancia_km.toFixed(1)} km do depósito</p>}
                          {e.carga_tipo && e.carga_tipo !== 'completa' && e.itens_resumo && (
                            <p className="text-xs text-indigo-700 font-medium mt-0.5">
                              {e.carga_tipo === 'programada' ? `📦 ${e.codigo} · Entrega #${e.viagem_numero ?? ''} — levar só: ` : '⚠️ PARCIAL — levar só o que falta: '}{e.itens_resumo}
                            </p>
                          )}
                          {/* Periodo e se o pedido de confirmacao ja foi enviado. */}
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded ${e.periodo_entrega === 'manha' ? 'bg-amber-100 text-amber-800' : e.periodo_entrega === 'tarde' ? 'bg-sky-100 text-sky-800' : 'bg-gray-100 text-gray-500'}`}>
                              {e.periodo_entrega === 'manha' || e.periodo_entrega === 'tarde' ? PERIODO_LABEL[e.periodo_entrega] : 'Sem período'}
                            </span>
                            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded ${e.confirmacao_status ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-500'}`}>
                              {e.confirmacao_status ? '📲 Confirmação enviada' : 'Confirmação não enviada'}
                            </span>
                          </div>
                        </div>
                        {/* No celular os botoes descem pra linha de baixo: lado a lado
                            eles espremiam nome e endereco numa coluna de 3 letras. */}
                        <div className="flex w-full justify-end gap-1 pl-10 sm:w-auto sm:pl-0" onClick={ev => ev.stopPropagation()}>
                          <button
                            onClick={() => setExpandedDia(prev => prev.includes(e.id) ? prev.filter(x => x !== e.id) : [...prev, e.id])}
                            className="text-xs text-orange-600 hover:text-orange-700 px-3 py-2 rounded-lg border border-orange-200 hover:bg-orange-50 whitespace-nowrap min-h-[40px]"
                          >
                            {expandedDia.includes(e.id) ? '▲ Recolher' : '▼ Expandir'}
                          </button>
                          {/* Sem atalho de motorista aqui: em Pendentes o pedido
                              ainda nao saiu, e quem leva e definido no envio para
                              rota. Corrigir depois se faz em Em Rota. */}
                          <button onClick={() => abrirDetalhe(e.id)} className="text-xs text-blue-600 hover:text-blue-700 px-3 py-2 rounded-lg border border-blue-200 hover:bg-blue-50 whitespace-nowrap min-h-[40px]">📋 Ver Pedido</button>
                          {/* Sem "Entregue" aqui de proposito: a entrega passa por Em Rota
                              (com motorista) antes de ser concluida. Entrega feita fora
                              do roteiro se conclui abrindo o pedido (Ver Pedido). */}
                        </div>
                      </div>
                      {expandedDia.includes(e.id) && (
                        <div className="border-t border-gray-100 bg-orange-50 px-4 py-3 text-xs space-y-1">
                          {e.itens_resumo && (
                            <div>
                              <span className="font-semibold text-gray-700">📦 Itens: </span>
                              <span className="text-gray-700">{e.itens_resumo}</span>
                            </div>
                          )}
                          <div className="flex gap-4 flex-wrap mt-1">
                            <span><span className="font-semibold text-gray-600">Código:</span> <span className="text-orange-700 font-mono">{e.codigo}</span></span>
                            <span><span className="font-semibold text-gray-600">Total:</span> <span className="font-bold text-gray-800">R$ {(e.total || 0).toLocaleString('pt-BR', {minimumFractionDigits:2})}</span></span>
                            {e.cliente_telefone && <span><span className="font-semibold text-gray-600">Tel:</span> <a href={'tel:' + e.cliente_telefone} className="text-blue-600" onClick={ev => ev.stopPropagation()}>{e.cliente_telefone}</a></span>}
                            {e.recebedor && <span><span className="font-semibold text-gray-600">Recebedor:</span> {e.recebedor}</span>}
                          </div>
                          {e.observacoes && <p className="text-gray-500 italic mt-1">Obs: {e.observacoes}</p>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {entregasDia.length === 0 && !loadingDia && (
                <div className="text-center py-8 text-gray-400">
                  <p className="mb-1">Nenhuma entrega pendente para a data selecionada</p>
                  <p className="text-xs">Selecione uma data e clique em Carregar Entregas</p>
                </div>
              )}

              {selecionadas.length > 0 && (
                <button
                  onClick={() => { setMotoristaRota(''); setMostrarModalRota(true); }}
                  disabled={loadingRota}
                  className="w-full bg-blue-600 text-white px-4 py-3 rounded-lg text-sm font-bold hover:bg-blue-700 disabled:opacity-50 mb-3"
                >
                  {loadingRota ? 'Enviando...' : '🚚 Enviar para Rota (' + selecionadas.length + ' ' + (selecionadas.length === 1 ? 'entrega' : 'entregas') + ')'}
                </button>
              )}

              {rotaGerada && (
                <div className="border border-green-200 bg-green-50 rounded-lg p-4 mb-2">
                  <p className="text-sm font-bold text-green-800 mb-3">✅ Rota gerada!</p>
                  <div className="flex gap-3 mb-3 flex-wrap">
                    {(rotaGerada.distancia_total_km ?? 0) > 0 && (
                      <div className="bg-white border border-green-200 rounded-lg px-3 py-2 text-center">
                        <p className="text-xs text-gray-500">Distância total</p>
                        <p className="font-bold text-gray-800 text-sm">{rotaGerada.distancia_total_km!.toFixed(1)} km</p>
                      </div>
                    )}
                    {(rotaGerada.tempo_estimado_min ?? rotaGerada.duracao_total_min ?? 0) > 0 && (
                      <div className="bg-white border border-green-200 rounded-lg px-3 py-2 text-center">
                        <p className="text-xs text-gray-500">Tempo estimado</p>
                        <p className="font-bold text-gray-800 text-sm">
                          {(() => { const m = rotaGerada.tempo_estimado_min || rotaGerada.duracao_total_min || 0; return m >= 60 ? Math.floor(m/60)+'h '+(m%60)+'min' : m+' min'; })()}
                        </p>
                      </div>
                    )}
                    <div className="bg-white border border-green-200 rounded-lg px-3 py-2 text-center">
                      <p className="text-xs text-gray-500">Paradas</p>
                      <p className="font-bold text-gray-800 text-sm">{rotaGerada.total || rotaGerada.total_entregas || selecionadas.length}</p>
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    {rotaGerada.maps_url && (
                      <a
                        href={rotaGerada.maps_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 block text-center bg-green-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-green-700"
                      >
                        🗺️ Abrir Rota no Google Maps
                      </a>
                    )}
                    <button
                      onClick={imprimirRotaDia}
                      className="flex-1 bg-gray-700 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-gray-800"
                    >
                      🖨️ Imprimir Rota
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* === SECTION 2: EM ROTA === */}
            <div className="bg-white rounded-xl shadow-sm border border-purple-100 p-4">
              <div className="flex items-center gap-2 mb-4">
                <span className="text-lg">🚚</span>
                <h2 className="font-bold text-purple-700">Em Rota</h2>
                {entregasEmRota.length > 0 && (
                  <span className="ml-auto bg-purple-100 text-purple-700 text-xs font-bold px-2 py-1 rounded-full">{entregasEmRota.length}</span>
                )}
              </div>

              {entregasEmRota.length === 0 && (
                <p className="text-center py-6 text-gray-400 text-sm">Nenhuma entrega em rota no momento</p>
              )}

              {entregasEmRota.length > 0 && (
                <div className="space-y-2">
                  {entregasEmRota.map((e, idx) => (
                    <div key={e.id} className="border border-purple-200 rounded-lg text-sm overflow-hidden">
                      <div className="p-3 flex flex-wrap items-start gap-3">
                        <span className="text-purple-400 text-xs mt-0.5 w-5 text-center shrink-0">{idx + 1}</span>
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold">{e.cliente_nome}</p>
                          <p className="text-gray-600 text-xs truncate">{e.endereco}{e.numero ? ', ' + e.numero : ''}{e.bairro ? ' - ' + e.bairro : ''}</p>
                          {e.distancia_km != null && <p className="text-gray-400 text-xs">{e.distancia_km.toFixed(1)} km do depósito</p>}
                          {e.carga_tipo && e.carga_tipo !== 'completa' && e.itens_resumo && (
                            <p className="text-xs text-indigo-700 font-medium mt-0.5">
                              {e.carga_tipo === 'programada' ? `📦 ${e.codigo} · Entrega #${e.viagem_numero ?? ''} — levar só: ` : '⚠️ PARCIAL — levar só o que falta: '}{e.itens_resumo}
                            </p>
                          )}
                          {/* O que o motorista tem que cobrar na porta. Vem do saldo
                              real (total - valor_pago), nao de um rotulo digitado. */}
                          {(e.a_cobrar ?? 0) > 0.01 ? (
                            <p className="inline-block text-xs font-bold text-red-800 bg-red-100 border border-red-300 rounded px-2 py-0.5 mt-1">
                              💰 COBRAR {(e.a_cobrar ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                              {e.forma_pagamento ? ` · ${e.forma_pagamento}` : ''}
                            </p>
                          ) : (
                            <p className="text-xs text-green-700 font-medium mt-0.5">✅ Já pago — só entregar</p>
                          )}
                          {/* Quem esta levando. Clicavel pra corrigir se saiu
                              com o motorista errado. */}
                          <button
                            onClick={() => { setEntregaSelecionadaId(e.id); setMostrarAtribuirMotorista(true); }}
                            className="block text-xs mt-1 text-gray-600 hover:text-gray-900 hover:underline"
                          >
                            {(() => {
                              const m = motoristas.find(x => x.id === e.motorista_id);
                              return m
                                ? '🚗 ' + m.nome + (m.veiculo ? ' (' + m.veiculo + ')' : '')
                                : '🚗 Sem motorista — definir';
                            })()}
                          </button>
                        </div>
                        <div className="flex w-full justify-end gap-2 sm:w-auto sm:shrink-0" onClick={ev => ev.stopPropagation()}>
                          <button
                            onClick={() => setExpandedEmRota(prev => prev.includes(e.id) ? prev.filter(x => x !== e.id) : [...prev, e.id])}
                            className="text-xs text-purple-600 hover:text-purple-700 px-3 py-2 rounded-lg border border-purple-200 hover:bg-purple-50 whitespace-nowrap min-h-[40px]"
                          >
                            {expandedEmRota.includes(e.id) ? '▲ Fechar' : '📦 Ver'}
                          </button>
                          {/* Avisa o cliente no WhatsApp que o caminhao saiu. */}
                          <button
                            onClick={() => avisarCaminhaoACaminho(e)}
                            disabled={!telefoneWhatsApp(e.cliente_telefone) || avisando.has(e.id)}
                            className={`text-xs px-3 py-2 rounded-lg whitespace-nowrap font-medium min-h-[40px] disabled:opacity-40 disabled:cursor-not-allowed ${avisados.has(e.id) || e.aviso_rota_em ? 'bg-green-100 text-green-800 border border-green-300' : 'bg-[#25D366] text-white hover:bg-[#1EBE57]'}`}
                            title={telefoneWhatsApp(e.cliente_telefone) ? 'Avisa pelo sistema que o caminhão está a caminho (sem abrir o WhatsApp)' : 'Cliente sem telefone válido'}
                          >
                            {avisando.has(e.id) ? '…' : avisados.has(e.id) || e.aviso_rota_em ? '✓ Avisado' : '📲 Avisar'}
                          </button>
                          {/* Volta pra Pendentes sem precisar caçar o pedido. */}
                          <button
                            onClick={() => voltarStatusEntrega(e, 'entrega_pendente')}
                            disabled={revertendoStatus === e.id}
                            className="text-xs text-gray-600 hover:text-gray-800 px-3 py-2 rounded-lg border border-gray-200 hover:bg-gray-100 disabled:opacity-50 whitespace-nowrap min-h-[40px]"
                            title="Voltar para Pendentes"
                          >
                            {revertendoStatus === e.id ? '...' : '↩ Pendente'}
                          </button>
                          <button
                            onClick={() => iniciarConclusaoEntrega(e)}
                            disabled={loadingCompleto === e.id}
                            className="text-xs bg-green-500 text-white px-3 py-2 rounded-lg hover:bg-green-600 disabled:opacity-50 whitespace-nowrap font-medium min-h-[40px]"
                          >
                            {loadingCompleto === e.id ? '...' : '✔ Entregue'}
                          </button>
                        </div>
                      </div>
                      {expandedEmRota.includes(e.id) && (
                        <div className="border-t border-purple-100 bg-purple-50 px-4 py-3 text-xs space-y-1">
                          {e.itens_resumo && (
                            <div>
                              <span className="font-semibold text-gray-700">📦 Itens: </span>
                              <span className="text-gray-700">{e.itens_resumo}</span>
                            </div>
                          )}
                          <div className="flex gap-4 flex-wrap mt-1">
                            <span><span className="font-semibold text-gray-600">Código:</span> <span className="text-purple-700 font-mono">{e.codigo}</span></span>
                            <span><span className="font-semibold text-gray-600">Total:</span> <span className="font-bold text-gray-800">R$ {(e.total || 0).toLocaleString('pt-BR', {minimumFractionDigits:2})}</span></span>
                            {e.cliente_telefone && <span><span className="font-semibold text-gray-600">Tel:</span> <a href={'tel:' + e.cliente_telefone} className="text-blue-600">{e.cliente_telefone}</a></span>}
                            {e.recebedor && <span><span className="font-semibold text-gray-600">Recebedor:</span> {e.recebedor}</span>}
                          </div>
                          {e.observacoes && <p className="text-gray-500 italic mt-1">Obs: {e.observacoes}</p>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* === SECTION 3: COMPLETOS === */}
            <div className="bg-white rounded-xl shadow-sm border border-green-100 p-4">
              <div className="flex items-center gap-2 mb-4">
                <span className="text-lg">✅</span>
                <h2 className="font-bold text-green-700">Entregas Completas</h2>
                {entregasCompletas.length > 0 && (
                  <span className="ml-auto bg-green-100 text-green-700 text-xs font-bold px-2 py-1 rounded-full">{entregasCompletas.length}</span>
                )}
              </div>

              {entregasCompletas.length === 0 && (
                <p className="text-center py-6 text-gray-400 text-sm">Nenhuma entrega completa ainda hoje</p>
              )}

              {entregasCompletas.length > 0 && (
                <div className="space-y-2">
                  {entregasCompletas.map((e, idx) => (
                    <div key={e.id} className="border border-green-200 rounded-lg text-sm overflow-hidden opacity-80">
                      <div className="p-3 flex items-start gap-3">
                        <span className="text-green-500 text-sm mt-0.5 w-5 text-center shrink-0">✓</span>
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-gray-600">{e.cliente_nome}{e.viagem_entregue && <span className="ml-2 text-xs font-medium text-indigo-600">Entrega #{e.viagem_numero ?? ''} · resto do pedido segue pendente</span>}</p>
                          <p className="text-gray-500 text-xs truncate">{e.endereco}{e.numero ? ', ' + e.numero : ''}{e.bairro ? ' - ' + e.bairro : ''}</p>
                        </div>
                        <div className="flex gap-2 shrink-0 items-center">
                          <span className="text-xs text-green-600 font-medium">R$ {(e.total || 0).toLocaleString('pt-BR', {minimumFractionDigits:2})}</span>
                          {/* Marcou entregue por engano: volta pra Em Rota. Viagem
                              entregue nao tem volta por aqui: o pedido em si nao e completo. */}
                          {!e.viagem_entregue && <button
                            onClick={() => voltarStatusEntrega(e, 'em_rota')}
                            disabled={revertendoStatus === e.id}
                            className="text-xs text-gray-500 hover:text-gray-800 px-2 py-1 rounded hover:bg-gray-100 disabled:opacity-50 whitespace-nowrap"
                            title="Voltar para Em Rota"
                          >
                            {revertendoStatus === e.id ? '...' : '↩ Em rota'}
                          </button>}
                          <button
                            onClick={() => setExpandedCompleto(prev => prev.includes(e.id) ? prev.filter(x => x !== e.id) : [...prev, e.id])}
                            className="text-xs text-green-500 hover:text-green-700 px-2 py-1 rounded hover:bg-green-50 whitespace-nowrap"
                          >
                            {expandedCompleto.includes(e.id) ? '▲' : '▼'}
                          </button>
                        </div>
                      </div>
                      {expandedCompleto.includes(e.id) && (
                        <div className="border-t border-green-100 bg-green-50 px-4 py-3 text-xs space-y-1">
                          {e.itens_resumo && (
                            <div>
                              <span className="font-semibold text-gray-700">📦 Itens: </span>
                              <span className="text-gray-700">{e.itens_resumo}</span>
                            </div>
                          )}
                          <div className="flex gap-4 flex-wrap mt-1">
                            <span><span className="font-semibold text-gray-600">Código:</span> <span className="text-green-700 font-mono">{e.codigo}</span></span>
                            {e.cliente_telefone && <span><span className="font-semibold text-gray-600">Tel:</span> {e.cliente_telefone}</span>}
                            {e.recebedor && <span><span className="font-semibold text-gray-600">Recebedor:</span> {e.recebedor}</span>}
                          </div>
                          {e.observacoes && <p className="text-gray-500 italic mt-1">Obs: {e.observacoes}</p>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            </>
            )}
          </div>
        )}
      </div>


            {/* ===== CLIENTES TAB ===== */}
        {abaAtiva === 'clientes' && (
          <div className="max-w-6xl mx-auto py-6">
            <div className="flex gap-2 mb-3">
              <input
                type="text"
                value={clientesBusca}
                onChange={e => { setClientesBusca(e.target.value); setClientesPagina(1); }}
                placeholder="Buscar por nome ou telefone..."
                className="flex-1 min-w-0 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]"
              />
              <select
                value={clientesOrdem}
                onChange={e => { setClientesOrdem(e.target.value); setClientesPagina(1); }}
                className="shrink-0 border border-gray-300 rounded-lg px-2 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#F7941D]"
              >
                <option value="ultima_compra">Última compra</option>
                <option value="total">Maior total comprado</option>
                <option value="pedidos">Mais pedidos</option>
                <option value="ticket">Maior ticket médio</option>
                <option value="nome">Ordem alfabética</option>
              </select>
            </div>
            {/* Pedreiros e empreiteiros: relacionamento proximo (brinde, desconto,
                mensagens). Vista rapida = filtro pelas duas tags + lista copiavel. */}
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <button type="button"
                onClick={() => {
                  const ativar = !profissionaisVista;
                  setProfissionaisVista(ativar);
                  setClientesTagsFiltro(ativar ? new Set(['pedreiro', 'empreiteiro']) : new Set());
                  setClientesPagina(1);
                }}
                className={`rounded-lg border px-3 py-1.5 text-sm font-semibold transition ${profissionaisVista ? 'border-amber-400 bg-amber-100 text-amber-900' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
                👷 Pedreiros e empreiteiros{profissionaisVista ? ` (${clientesTotal})` : ''}
              </button>
              {profissionaisVista && (
                <>
                  <button type="button" onClick={copiarListaProfissionais}
                    className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50">
                    {copiouLista ? '✓ Copiado' : '📋 Copiar nomes e telefones'}
                  </button>
                  {papelUsuario === 'admin' && (
                    <label className="flex items-center gap-1.5 text-sm text-gray-700">
                      Desconto profissional
                      <input type="number" inputMode="decimal" min={0} max={30} step={0.5} defaultValue={descontoProfissionalPct}
                        onBlur={async e => {
                          const v = Number(e.target.value.replace(',', '.'));
                          if (!Number.isFinite(v) || v === descontoProfissionalPct) return;
                          const r = await fetch('/api/configuracoes', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chave: 'desconto_profissional_pct', valor: v }) });
                          if (r.ok) setDescontoProfissionalPct(v); else alert('Valor inválido (0 a 30%).');
                        }}
                        className="w-16 border border-gray-300 rounded-lg px-2 py-1 text-sm text-right" />
                      <span className="text-gray-500">% no orçamento</span>
                    </label>
                  )}
                  <span className="text-xs text-gray-500">Marque o tipo no cadastro do cliente, no orçamento ou no pedido (ao lado do nome).</span>
                </>
              )}
            </div>
            {/* Feature 2: chips de tags + min/max valor */}
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-gray-500 mr-1">Tags:</span>
              {TAGS_VALIDAS.map(tag => {
                const ativa = clientesTagsFiltro.has(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      setClientesTagsFiltro(prev => {
                        const novo = new Set(prev);
                        if (novo.has(tag)) novo.delete(tag); else novo.add(tag);
                        return novo;
                      });
                    }}
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                      ativa
                        ? 'border-[#F7941D] bg-[#FFF3E0] text-[#E8850A]'
                        : 'border-gray-200 bg-white text-gray-500 hover:border-gray-300'
                    }`}
                  >
                    {tag.replace(/_/g, ' ')}
                  </button>
                );
              })}
              {clientesTagsFiltro.size > 0 && (
                <button
                  type="button"
                  onClick={() => setClientesTagsFiltro(new Set())}
                  className="text-xs text-gray-400 hover:text-gray-600 underline ml-1"
                >limpar</button>
              )}
            </div>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span className="text-xs text-gray-500">Valor gasto:</span>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                value={clientesMinValor}
                onChange={e => setClientesMinValor(e.target.value)}
                placeholder="mín"
                className="w-24 border border-gray-300 rounded-lg px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-[#F7941D]"
              />
              <span className="text-xs text-gray-400">—</span>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                value={clientesMaxValor}
                onChange={e => setClientesMaxValor(e.target.value)}
                placeholder="máx"
                className="w-24 border border-gray-300 rounded-lg px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-[#F7941D]"
              />
              {(clientesMinValor || clientesMaxValor) && (
                <button
                  type="button"
                  onClick={() => { setClientesMinValor(''); setClientesMaxValor(''); }}
                  className="text-xs text-gray-400 hover:text-gray-600 underline"
                >limpar</button>
              )}
            </div>
            {clientesLoading ? (
              <p className="text-center text-gray-400 text-sm py-10">Carregando...</p>
            ) : clientesLista.length === 0 ? (
              <p className="text-center text-gray-400 text-sm py-10">Nenhum cliente encontrado.</p>
            ) : (
              <>
                <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 text-xs text-gray-500">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Cliente</th>
                        <th className="text-left font-medium px-3 py-2 whitespace-nowrap">Telefone</th>
                        <th className="text-left font-medium px-3 py-2 hidden md:table-cell">Bairro/Cidade</th>
                        <th className="text-right font-medium px-3 py-2">Pedidos</th>
                        <th className="text-right font-medium px-3 py-2 whitespace-nowrap">Total comprado</th>
                        <th className="text-right font-medium px-3 py-2 whitespace-nowrap hidden sm:table-cell">Ticket médio</th>
                        <th className="text-right font-medium px-3 py-2 whitespace-nowrap">Última compra</th>
                      </tr>
                    </thead>
                    <tbody>
                      {clientesLista.map(c => {
                        const ticket = c.qtd_compras > 0 ? (c.total_gasto || 0) / c.qtd_compras : 0;
                        const local = [c.bairro_exibicao, c.cidade_exibicao].filter(Boolean).join(' — ');
                        const dias = c.ultima_compra
                          ? Math.floor((Date.now() - new Date(c.ultima_compra.length === 10 ? `${c.ultima_compra}T12:00:00` : c.ultima_compra).getTime()) / 86400000)
                          : null;
                        return (
                          <tr key={c.id} onClick={() => setClienteProfileId(c.id)}
                            className="border-t border-gray-100 cursor-pointer hover:bg-orange-50 transition">
                            <td className="px-3 py-2.5">
                              <p className="font-semibold text-gray-800">{c.nome || 'Cliente'}</p>
                              {c.tags.length > 0 && (
                                <div className="flex flex-wrap gap-1 mt-0.5">
                                  {/* nao_perturbe vai na frente: e a unica tag que muda o
                                      que o sistema faz com o cliente. */}
                                  {[...c.tags]
                                    .sort((a, b) => Number(b === 'nao_perturbe') - Number(a === 'nao_perturbe'))
                                    .slice(0, 3)
                                    .map(t => (
                                      <span key={t}
                                        className={`text-[10px] rounded-full px-1.5 py-0.5 ${
                                          t === 'nao_perturbe' ? 'bg-red-100 text-red-800 font-semibold' : 'bg-orange-100 text-orange-800'
                                        }`}
                                      >{t === 'nao_perturbe' ? 'não perturbe' : t.replace(/_/g, ' ')}</span>
                                    ))}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-gray-600 whitespace-nowrap">{(c.telefone || '').startsWith('pdv-') ? <span className="text-gray-400">Balcão</span> : formatarTelefoneBR(c.telefone)}</td>
                            <td className="px-3 py-2.5 text-gray-600 hidden md:table-cell">{local || '—'}</td>
                            <td className="px-3 py-2.5 text-right text-gray-700">{c.qtd_compras}</td>
                            <td className="px-3 py-2.5 text-right font-semibold text-gray-900 whitespace-nowrap">R$ {formatBRL(c.total_gasto || 0)}</td>
                            <td className="px-3 py-2.5 text-right text-gray-600 whitespace-nowrap hidden sm:table-cell">{c.qtd_compras > 0 ? `R$ ${formatBRL(ticket)}` : '—'}</td>
                            <td className="px-3 py-2.5 text-right text-gray-600 whitespace-nowrap">
                              {c.ultima_compra ? (
                                <>
                                  {formatarDataBR(c.ultima_compra)}
                                  <span className="block text-[11px] text-gray-400">{dias !== null && dias <= 0 ? 'hoje' : dias === 1 ? 'ontem' : `há ${dias} dias`}</span>
                                </>
                              ) : 'sem compras'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-between mt-4 text-sm">
                  <button
                    onClick={() => setClientesPagina(p => Math.max(1, p - 1))}
                    disabled={clientesPagina <= 1}
                    className="px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600 disabled:opacity-40"
                  >Anterior</button>
                  <span className="text-gray-500">Página {clientesPagina} de {clientesTotalPages} · {clientesTotal} clientes</span>
                  <button
                    onClick={() => setClientesPagina(p => Math.min(clientesTotalPages, p + 1))}
                    disabled={clientesPagina >= clientesTotalPages}
                    className="px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600 disabled:opacity-40"
                  >Próxima</button>
                </div>
              </>
            )}
          </div>
        )}

        {/* ===== FINANCEIRO TAB ===== */}
        {/* So o operacional do balcao (clientes com saldo em aberto). Toda a
            gestao (extratos, fechamento, funcionarios, dashboard) vive em /financeiro. */}
        {abaAtiva === 'financeiro' && (
          <FinanceiroTab simples onAbrirPedido={abrirDetalhe} />
        )}



      {/* Editar nome/endereco do cliente (aba Orcamento ou pedido aberto) */}
      {editandoCliente === 'form' && clienteEncontrado?.id && (() => {
        const endSel = enderecosDoCliente.find(x => x.id === enderecoIdSelecionado) ?? null;
        return (
          <EditarClienteEndereco
            clienteId={clienteEncontrado.id}
            nome={clienteEncontrado.nome || nomeCliente}
            recebedor={recebedor || clienteEncontrado.recebedor}
            endereco={tipoEntrega === 'entrega' ? endSel : null}
            onFechar={() => setEditandoCliente(null)}
            onSalvo={r => {
              setEditandoCliente(null);
              setClienteEncontrado(c => (c ? { ...c, nome: r.nome, recebedor: r.recebedor || null } : c));
              setNomeCliente(r.nome);
              setRecebedor(r.recebedor);
              if (r.endereco) {
                const e = r.endereco;
                setEnderecosDoCliente(lista => lista.map(x => (x.id === e.id ? { ...x, ...e } : x)));
                setEnderecoViaCEP([e.rua, e.bairro, e.cidade ? `${e.cidade}-${e.estado || ''}` : null].filter(Boolean).join(', '));
                setNumeroEndereco(e.numero || '');
                setComplementoEndereco(e.complemento || '');
              }
            }}
          />
        );
      })()}
      {editandoCliente === 'detalhe' && orcamentoDetalhe?.clientes?.id && (
        <EditarClienteEndereco
          clienteId={orcamentoDetalhe.clientes.id}
          nome={orcamentoDetalhe.clientes.nome || ''}
          recebedor={orcamentoDetalhe.clientes.recebedor}
          endereco={orcamentoDetalhe.tipo_entrega === 'entrega' ? orcamentoDetalhe.endereco_completo : null}
          onFechar={() => setEditandoCliente(null)}
          onSalvo={() => { setEditandoCliente(null); abrirDetalhe(orcamentoDetalhe.id); }}
        />
      )}

      {/* Modal Detalhe do Orcamento (Bug 6 fix - edit button restored) */}
      {mostrarDetalhe && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" onClick={() => { setMostrarDetalhe(false); setOrcamentoDetalhe(null); }}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-5xl w-full max-h-[92vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            {loadingDetalhe ? (
              <div className="flex justify-center py-16"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#F7941D]"></div></div>
            ) : orcamentoDetalhe ? (
              <div>
                <div className="px-4 py-3 border-b border-gray-100">
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-[#F7941D] text-base">{orcamentoDetalhe.codigo}</span>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLORS[orcamentoDetalhe.status] || 'bg-gray-100 text-gray-600'}`}>
                        {orcamentoDetalhe.perdido_em
                          ? `Perdido — ${MOTIVOS_PERDA.find(m => m.valor === orcamentoDetalhe.motivo_perda)?.rotulo || 'motivo nao informado'}`
                          : (STATUS_LABELS[orcamentoDetalhe.status] || orcamentoDetalhe.status)}
                      </span>
                    </div>
                    <button onClick={() => { setMostrarDetalhe(false); setOrcamentoDetalhe(null); }} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">&times;</button>
                  </div>
                  <p className="text-xs text-gray-400">Criado em: {new Date(orcamentoDetalhe.criado_em).toLocaleDateString('pt-BR')} {new Date(orcamentoDetalhe.criado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</p>
                  {orcamentoDetalhe.tipo_entrega === 'entrega' && !orcamentoDetalhe.data_entrega
                    && ['entrega_pendente', 'entrega_parcial'].includes(orcamentoDetalhe.status) && (
                    <p className="text-xs text-amber-800 mt-0.5">📅 Sem data de entrega — {orcamentoDetalhe.motivo_sem_data ? `motivo: ${orcamentoDetalhe.motivo_sem_data}` : 'motivo não informado'}</p>
                  )}
                </div>
                <div className="md:grid md:grid-cols-[minmax(0,1fr)_320px]">
                  <div className="min-w-0 md:border-r md:border-gray-100 pb-3">
                <div className="px-4 py-2 border-b border-gray-100">
                  <h3 className="font-bold text-gray-700 mb-1 text-sm">Cliente</h3>
                  <p className="text-sm text-gray-800 font-medium">{orcamentoDetalhe.clientes?.nome || 'Cliente'}</p>
                  {orcamentoDetalhe.clientes?.id && <div className="mt-1"><TipoProfissional clienteId={orcamentoDetalhe.clientes.id} /></div>}
                  {orcamentoDetalhe.clientes?.id && <ContatosCliente clienteId={orcamentoDetalhe.clientes.id} compacto />}
                  {orcamentoDetalhe.clientes?.telefone && <p className="text-sm text-gray-600">📞 {orcamentoDetalhe.clientes.telefone}</p>}
                  {orcamentoDetalhe.clientes?.recebedor && <p className="text-sm text-gray-600">👤 Recebedor: {orcamentoDetalhe.clientes.recebedor}</p>}
                  {orcamentoDetalhe.clientes?.id && (
                    <button
                      onClick={() => {
                        const cid = orcamentoDetalhe.clientes?.id;
                        if (!cid) return;
                        setMostrarDetalhe(false);
                        setOrcamentoDetalhe(null);
                        setClienteProfileId(cid);
                      }}
                      className="mt-2 text-xs font-semibold text-[#F7941D] hover:underline"
                    >👤 Ver perfil do cliente</button>
                  )}
                  {orcamentoDetalhe.clientes?.id && (
                    <button onClick={() => setEditandoCliente('detalhe')}
                      className="mt-2 ml-3 text-xs font-semibold text-[#F7941D] hover:underline">✏️ Editar nome/endereço</button>
                  )}
                </div>
                <div className="px-4 py-2 border-b border-gray-100">
                  <h3 className="font-bold text-gray-700 mb-1 text-sm">Entrega</h3>
                  <p className="text-sm text-gray-800">{orcamentoDetalhe.tipo_entrega === 'entrega' ? '🚚 Entrega no endereço' : '🏪 Retirada na loja'}</p>
                  {orcamentoDetalhe.tipo_entrega === 'entrega' && (() => {
                    // Prefere endereco_completo (REAL gravado no pedido,
                    // Step 2). Fallback pro clientes.endereco legacy quando
                    // endereco_completo for null — orfaos do backfill.
                    const ec = orcamentoDetalhe.endereco_completo;
                    const cl = orcamentoDetalhe.clientes;
                    const partes = ec
                      ? [ec.rua, ec.numero ? `nº ${ec.numero}` : '', ec.complemento, ec.bairro, ec.cidade ? `${ec.cidade}-${ec.estado || ''}` : '']
                      : cl?.endereco
                        ? [cl.endereco, cl.numero ? `nº ${cl.numero}` : '', cl.complemento, cl.bairro, cl.cidade ? `${cl.cidade}-${cl.estado}` : '']
                        : [];
                    const enderecoStr = partes.filter(Boolean).join(', ');
                    return (
                      <>
                        {enderecoStr && <p className="text-sm text-gray-600 mt-1">{enderecoStr}</p>}
                        {orcamentoDetalhe.clientes?.id && (
                          <div className="mt-2">
                            {!mostrarTrocaEndereco ? (
                              <button
                                onClick={abrirTrocaEndereco}
                                className="text-xs font-semibold text-[#F7941D] hover:underline"
                              >🔄 Trocar endereço</button>
                            ) : (
                              <div className="rounded-lg border border-[#F7941D] bg-[#FFF8F0] p-2 space-y-1">
                                <p className="text-xs font-semibold text-[#E8850A] mb-1">Escolha um endereço do cliente</p>
                                {enderecosDetalhe.length === 0 ? (
                                  <p className="text-xs text-gray-500">Carregando ou nenhum endereço cadastrado…</p>
                                ) : (
                                  enderecosDetalhe.map(e => {
                                    const ehAtual = e.id === orcamentoDetalhe.endereco_id;
                                    return (
                                      <button
                                        key={e.id}
                                        onClick={() => trocarEnderecoDetalhe(e.id)}
                                        disabled={trocandoEndereco || ehAtual}
                                        className={`w-full text-left text-xs px-2 py-1.5 rounded border transition ${ehAtual ? 'border-green-300 bg-green-50 text-green-700 cursor-default' : 'border-gray-200 bg-white hover:bg-orange-50 text-gray-700'}`}
                                      >
                                        {ehAtual ? '✓ ' : ''}{formatarEnderecoUI(e)}
                                      </button>
                                    );
                                  })
                                )}
                                <div className="flex gap-2 pt-1">
                                  <button
                                    onClick={() => setMostrarTrocaEndereco(false)}
                                    className="text-xs text-gray-500 hover:text-gray-700 px-2 py-1"
                                  >Cancelar</button>
                                  <span className="text-xs text-gray-400 self-center">Pra criar novo, abra o perfil do cliente.</span>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    );
                  })()}
                  {orcamentoDetalhe.data_entrega && <p className="text-sm text-gray-600 mt-1">📅 Data de entrega: {new Date(orcamentoDetalhe.data_entrega + 'T12:00:00').toLocaleDateString('pt-BR')}{orcamentoDetalhe.periodo_entrega === 'manha' || orcamentoDetalhe.periodo_entrega === 'tarde' ? ' · ' + PERIODO_LABEL[orcamentoDetalhe.periodo_entrega] : ''}</p>}
                  {(orcamentoDetalhe as any).data_retirada && <p className="text-sm text-gray-600 mt-1">📅 Data de retirada: {new Date((orcamentoDetalhe as any).data_retirada + 'T12:00:00').toLocaleDateString('pt-BR')}</p>}
                  {orcamentoDetalhe.reagendamentos > 0 && <p className="text-xs text-orange-600 mt-1">⚠️ Reagendado {orcamentoDetalhe.reagendamentos}x</p>}
                </div>
                <div className="px-4 py-2 border-b border-gray-100">
                  <h3 className="font-bold text-gray-700 mb-2 text-sm">Produtos</h3>
                  <div className="space-y-2">
                    {orcamentoDetalhe.orcamento_itens.length === 0 ? (
                      <p className="text-sm text-gray-500 italic py-2">Nenhum produto registrado. Edite o orçamento para adicionar os produtos.</p>
                    ) : orcamentoDetalhe.orcamento_itens.map(item => (
                      <div key={item.id} className="flex items-center justify-between py-2 border-b border-gray-50 last:border-0">
                        <div className="flex-1">
                          <p className="text-sm font-medium text-gray-800">{item.produto_nome}</p>
                          <p className="text-xs text-gray-500">{item.quantidade} {item.unidade} × R$ {formatBRL(item.preco_unitario)}</p>
                        </div>
                        <p className="font-bold text-[#F7941D] text-sm">R$ {formatBRL(item.subtotal)}</p>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="px-4 py-2 border-b border-gray-100">
                  <div className="flex justify-between mb-1"><span className="text-sm text-gray-600">Subtotal:</span><span className="font-medium">R$ {formatBRL(orcamentoDetalhe.subtotal)}</span></div>
                  {Number(orcamentoDetalhe.desconto_valor) > 0.005 && (
                    <div className="flex justify-between mb-1"><span className="text-sm text-gray-600">Desconto:</span><span className="font-medium text-green-700">− R$ {formatBRL(Number(orcamentoDetalhe.desconto_valor))}</span></div>
                  )}
                  {Number(orcamentoDetalhe.valor_frete) > 0 && (
                    <div className="flex justify-between mb-1"><span className="text-sm text-gray-600">Frete:</span><span className="font-medium">R$ {formatBRL(Number(orcamentoDetalhe.valor_frete))}</span></div>
                  )}
                  <div className="flex justify-between mt-2 pt-2 border-t border-gray-200"><span className="font-bold text-lg">TOTAL:</span><span className="font-bold text-lg text-[#F7941D]">R$ {formatBRL(orcamentoDetalhe.total)}</span></div>
                </div>
                {/* Progresso de entrega (parciais) */}
                {(() => {
                  const itens = orcamentoDetalhe.orcamento_itens || [];
                  const algumEntregue = itens.some(it => Number(it.quantidade_entregue) > 0);
                  if (!algumEntregue && entregasParciais.length === 0) return null;
                  const tudoEntregue = itens.length > 0 && itens.every(it => (Number(it.quantidade_entregue) || 0) + 1e-9 >= Number(it.quantidade));
                  const faltando = itens
                    .map(it => ({ nome: it.produto_nome, unidade: it.unidade, falta: Number(it.quantidade) - (Number(it.quantidade_entregue) || 0) }))
                    .filter(x => x.falta > 1e-9);
                  return (
                    <div className="px-4 py-3 border-b border-gray-100">
                      <h3 className="font-bold text-gray-700 mb-2 text-sm">📦 Progresso de Entrega</h3>
                      <div className="space-y-2">
                        {itens.map(it => {
                          const total = Number(it.quantidade);
                          const entregue = Math.min(total, Number(it.quantidade_entregue) || 0);
                          const pct = total > 0 ? Math.round((entregue / total) * 100) : 0;
                          const completo = entregue + 1e-9 >= total;
                          return (
                            <div key={it.id}>
                              <div className="flex justify-between text-xs">
                                <span className="text-gray-700">{it.produto_nome}</span>
                                <span className={completo ? 'text-green-700 font-medium' : 'text-gray-600'}>
                                  {completo ? `${total} de ${total} ${it.unidade} ✅` : `${entregue} de ${total} ${it.unidade} entregues`}
                                </span>
                              </div>
                              <div className="w-full bg-gray-200 rounded h-1.5 mt-1 overflow-hidden">
                                <div className={`h-full ${completo ? 'bg-green-500' : 'bg-indigo-500'}`} style={{ width: `${pct}%` }} />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      {tudoEntregue ? (
                        <p className="mt-3 text-sm font-bold text-green-700">✅ Tudo entregue</p>
                      ) : faltando.length > 0 ? (
                        <p className="mt-3 text-xs text-orange-700">⚠️ Falta entregar: {faltando.map(f => `${f.falta} ${f.unidade} de ${f.nome}`).join(' · ')}</p>
                      ) : null}
                    </div>
                  );
                })()}
                {/* Histórico de entregas parciais */}
                {entregasParciais.some(ep => ep.status === 'programada') && (
                  <div className="px-4 py-3 border-b border-gray-100">
                    <h3 className="font-bold text-gray-700 mb-2 text-sm">📅 Entregas programadas</h3>
                    <div className="space-y-3">
                      {entregasParciais.filter(ep => ep.status === 'programada').map(ep => (
                        <div key={ep.id} className="border border-indigo-200 rounded-lg p-2 bg-indigo-50/60">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2">
                              <p className="text-sm font-semibold text-indigo-900">Entrega #{ep.numero_entrega}</p>
                              <input type="date" min={todayStr} value={ep.data_entrega || ''} disabled={acaoViagemId === ep.id}
                                onChange={e => mudarDataViagem(ep, e.target.value)}
                                className="text-xs border border-indigo-200 rounded px-1.5 py-0.5 bg-white" />
                            </div>
                            <div className="flex items-center gap-1">
                              <button onClick={() => entregarViagem(ep)} disabled={acaoViagemId === ep.id}
                                className="text-xs bg-green-600 text-white px-2 py-1 rounded hover:bg-green-700 whitespace-nowrap disabled:opacity-50">✓ Entregue</button>
                              <button onClick={() => imprimirEntregaParcial(ep)}
                                className="text-xs bg-[#F7941D] text-white px-2 py-1 rounded hover:bg-[#E8850A] whitespace-nowrap"
                                title="Imprimir só os itens desta viagem">🖨️ Imprimir</button>
                              <button onClick={() => setEntregaParaCancelar(ep)}
                                className="text-xs bg-red-100 text-red-700 px-2 py-1 rounded hover:bg-red-200 whitespace-nowrap">Cancelar</button>
                            </div>
                          </div>
                          <ul className="mt-1 ml-3 text-xs text-gray-700 list-disc">
                            {ep.entregas_parciais_itens.map(epi => (
                              <li key={epi.id}>{epi.orcamento_itens?.produto_nome || '—'}: {epi.quantidade} {epi.orcamento_itens?.unidade || ''}</li>
                            ))}
                          </ul>
                          {ep.observacoes && <p className="mt-1 text-xs text-gray-500 italic">Obs: {ep.observacoes}</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {entregasParciais.some(ep => ep.status !== 'programada') && (
                  <div className="px-4 py-3 border-b border-gray-100">
                    <h3 className="font-bold text-gray-700 mb-2 text-sm">📋 Entregas feitas</h3>
                    <div className="space-y-3">
                      {entregasParciais.filter(ep => ep.status !== 'programada').map(ep => {
                        const dataFmt = ep.data_entrega
                          ? new Date(ep.data_entrega + 'T12:00:00').toLocaleDateString('pt-BR')
                          : new Date(ep.criado_em).toLocaleDateString('pt-BR');
                        return (
                          <div key={ep.id} className="border border-gray-100 rounded-lg p-2 bg-gray-50">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-sm font-semibold text-gray-700">Entrega #{ep.numero_entrega} — {dataFmt}</p>
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => imprimirEntregaParcial(ep)}
                                  className="text-xs bg-[#F7941D] text-white px-2 py-1 rounded hover:bg-[#E8850A] whitespace-nowrap"
                                  title="Imprimir comprovante apenas desta entrega"
                                >🖨️ Imprimir</button>
                                <button
                                  onClick={() => setEntregaParaCancelar(ep)}
                                  className="text-xs bg-red-100 text-red-700 px-2 py-1 rounded hover:bg-red-200 whitespace-nowrap"
                                  title="Cancelar esta entrega parcial"
                                >Cancelar</button>
                              </div>
                            </div>
                            <ul className="mt-1 ml-3 text-xs text-gray-600 list-disc">
                              {ep.entregas_parciais_itens.map(epi => (
                                <li key={epi.id}>
                                  {epi.orcamento_itens?.produto_nome || '—'}: {epi.quantidade} {epi.orcamento_itens?.unidade || ''}
                                </li>
                              ))}
                            </ul>
                            {ep.observacoes && <p className="mt-1 text-xs text-gray-500 italic">Obs: {ep.observacoes}</p>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                {/* Card pricing - details modal */}
                {(() => {
                  const p = montarParcelasCartao(orcamentoDetalhe.total, ACRESCIMO_CARTAO);
                  return (
                    <div className="mx-4 mt-3 bg-orange-50 border border-orange-200 rounded-xl px-3 py-1.5 text-sm">
                      <div className="flex justify-between mb-1"><span className="text-gray-600">💵 À vista (PIX/dinheiro):</span><span className="font-bold">R$ {formatBRL(p.valorAVista)}</span></div>
                      <div className="mb-1"><span className="text-gray-600 block font-medium">💳 Cartão até 3x sem juros:</span>
                        <div className="flex flex-wrap gap-1 mt-1">{p.semJuros.map(par => (<span key={par.n} className="text-xs bg-green-50 border border-green-300 rounded px-2 py-0.5 text-green-700">{par.n}x R$ {formatBRL(par.valor)}</span>))}</div>
                      </div>
                      <div><span className="text-gray-600 block font-medium">💳 Cartão 4x-6x (+8%):</span>
                        <div className="flex flex-wrap gap-1 mt-1">{p.comAcrescimo.map(par => (<span key={par.n} className="text-xs bg-white border border-orange-300 rounded px-2 py-0.5 text-orange-700">{par.n}x R$ {formatBRL(par.valor)}</span>))}</div>
                      </div>
                    </div>
                  );
                })()}
              {orcamentoDetalhe.observacoes && (
            <div className="mt-3 p-3 bg-gray-50 rounded-lg">
              <p className="text-xs text-gray-500 font-medium mb-1">Observações</p>
              <p className="text-sm text-gray-700 whitespace-pre-wrap">{orcamentoDetalhe.observacoes}</p>
            </div>
          )}
                  </div>
                  <div className="p-3 space-y-3 md:sticky md:top-0 md:self-start">
                    {/* Entrega parcial: a folha do caminhao e a da VIAGEM. Fica no topo e
                        em destaque; imprimir o pedido inteiro ja fez o time levar o que
                        nao era pra ir (out/2026). */}
                    {orcamentoDetalhe.tipo_entrega === 'entrega' && entregasParciais.some(ep => ep.status === 'programada') && (
                      <div className="rounded-xl border-2 border-indigo-300 bg-indigo-50 p-3">
                        <h3 className="font-bold text-indigo-900 text-sm mb-1">🚚 Folha do caminhão</h3>
                        <p className="text-[11px] text-indigo-800 mb-2">Pedido com entrega parcial: imprima só a viagem que vai sair.</p>
                        <div className="space-y-1.5">
                          {entregasParciais.filter(ep => ep.status === 'programada').map(ep => (
                            <button key={ep.id} onClick={() => imprimirEntregaParcial(ep)}
                              className="w-full bg-indigo-600 text-white py-2.5 rounded-xl font-bold hover:bg-indigo-700 transition text-sm">
                              🖨️ Imprimir entrega #{ep.numero_entrega}{ep.data_entrega ? ` (${new Date(ep.data_entrega + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })})` : ''}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Notas de entrega: motorista (carga, rota, cobranca) e cliente (instrucoes) */}
                    {orcamentoDetalhe.tipo_entrega === 'entrega' && (() => {
                      const viagens = entregasParciais.filter(ep => ep.status === 'programada');
                      const linhas: Array<{ rotulo: string | null; ep?: EntregaParcial }> = viagens.length > 0
                        ? viagens.map(ep => ({ rotulo: `Entrega #${ep.numero_entrega}${ep.data_entrega ? ` (${new Date(ep.data_entrega + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })})` : ''}`, ep }))
                        : [{ rotulo: null }];
                      return (
                        <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3">
                          <h3 className="font-bold text-blue-900 text-sm mb-1">📝 Notas de entrega</h3>
                          <p className="text-[11px] text-blue-800 mb-2">Motorista: carga, endereço com QR, o que cobrar e canhoto. Cliente: detalhes e instruções para receber.</p>
                          <div className="space-y-2">
                            {linhas.map(l => (
                              <div key={l.ep?.id || 'pedido'}>
                                {l.rotulo && <p className="text-[11px] font-semibold text-blue-900 mb-1">{l.rotulo}</p>}
                                <div className="grid grid-cols-3 gap-1.5">
                                  <button onClick={() => imprimirNotasEntrega(orcamentoDetalhe, 'motorista', l.ep)}
                                    className="bg-blue-700 text-white py-2 rounded-xl font-semibold hover:bg-blue-800 transition text-xs">🚚 Motorista</button>
                                  <button onClick={() => imprimirNotasEntrega(orcamentoDetalhe, 'cliente', l.ep)}
                                    className="border border-blue-300 bg-white text-blue-800 py-2 rounded-xl font-semibold hover:bg-blue-50 transition text-xs">👷 Cliente</button>
                                  <button onClick={() => imprimirNotasEntrega(orcamentoDetalhe, 'ambas', l.ep)}
                                    className="border border-blue-300 bg-white text-blue-800 py-2 rounded-xl font-semibold hover:bg-blue-50 transition text-xs">🖨️ As duas</button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Enviar para o cliente */}
                    <div className="rounded-xl border border-gray-200 p-3">
                      <h3 className="font-bold text-gray-800 text-sm mb-2">Enviar para o cliente</h3>
                      {vendaConfirmadaId === orcamentoDetalhe.id && (
                        <p className="mb-2 rounded-lg bg-green-50 border border-green-200 px-2 py-1.5 text-xs text-green-800">
                          ✓ Venda confirmada. Agora envie o recibo pro cliente.
                        </p>
                      )}
                      <button onClick={() => compartilharWhatsAppDetalhe(orcamentoDetalhe)}
                        className="w-full bg-green-600 text-white py-2.5 rounded-xl font-bold hover:bg-green-700 transition text-sm">
                        {STATUS_VENDA_CONFIRMADA.includes(orcamentoDetalhe.status) ? '📱 Enviar recibo no WhatsApp' : '📱 Enviar orçamento no WhatsApp'}
                      </button>
                      <div className="grid grid-cols-2 gap-1.5 mt-1.5">
                        <button onClick={() => copiarTextoDetalhe(orcamentoDetalhe)}
                          className="border border-gray-300 text-gray-700 py-2 rounded-xl font-medium hover:bg-gray-50 transition text-sm">
                          {textoCopiado ? '✓ Copiado' : 'Copiar texto'}
                        </button>
                        <button onClick={() => {
                            const temParcial = entregasParciais.length > 0
                              || orcamentoDetalhe.orcamento_itens.some(i => (Number(i.quantidade_entregue) || 0) > 1e-9);
                            if (temParcial && orcamentoDetalhe.tipo_entrega === 'entrega'
                              && !window.confirm('Este pedido tem entrega parcial.\n\nImprimir o PEDIDO INTEIRO (todos os itens)?\n\nPara o caminhão, use "Imprimir entrega #" na Folha do caminhão.')) return;
                            imprimirOrcamento(orcamentoDetalhe);
                          }}
                          className="border border-gray-300 text-gray-700 py-2 rounded-xl font-medium hover:bg-gray-50 transition text-sm">
                          🖨️ {entregasParciais.length > 0 && orcamentoDetalhe.tipo_entrega === 'entrega' ? 'Pedido inteiro' : 'Imprimir'}
                        </button>
                      </div>
                    </div>

                    {/* Andamento */}
                    <div className="rounded-xl border border-gray-200 p-3">
                      <h3 className="font-bold text-gray-800 text-sm mb-1">Andamento</h3>
                      <p className="text-xs text-gray-500 mb-2">Status atual: <span className="font-semibold text-gray-700">{STATUS_LABELS[orcamentoDetalhe.status] || orcamentoDetalhe.status}</span></p>
                      <div className="space-y-1.5">
                        {orcamentoDetalhe.status === 'orcamento' && (
                          <div className="rounded-xl bg-[#FFF8F0] border border-[#F7941D]/40 p-2">
                            {orcamentoDetalhe.tipo_entrega === 'entrega' && (
                              <label className="block mb-1.5">
                                <span className="text-xs font-medium text-gray-600">Data de entrega</span>
                                <input type="date" min={todayStr}
                                  disabled={semDataConfirmacao}
                                  value={semDataConfirmacao ? '' : (dataConfirmacao || orcamentoDetalhe.data_entrega || '')}
                                  onChange={e => setDataConfirmacao(e.target.value)}
                                  className="mt-0.5 w-full text-sm border border-gray-300 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-1 focus:ring-[#F7941D] disabled:bg-gray-100 disabled:text-gray-400" />
                                {!semDataConfirmacao && (
                                  <SeletorPeriodo data={dataConfirmacao || orcamentoDetalhe.data_entrega || ''} ignorarId={orcamentoDetalhe.id}
                                    valor={periodoConfirmacao || (orcamentoDetalhe.periodo_entrega === 'manha' || orcamentoDetalhe.periodo_entrega === 'tarde' ? orcamentoDetalhe.periodo_entrega : '')}
                                    onChange={setPeriodoConfirmacao} />
                                )}
                                <span className="mt-1.5 flex items-center gap-1.5 text-xs text-gray-600">
                                  <input type="checkbox" checked={semDataConfirmacao} onChange={e => setSemDataConfirmacao(e.target.checked)} className="accent-[#F7941D]" />
                                  Sem data ainda (cliente vai confirmar)
                                </span>
                                {semDataConfirmacao && (
                                  <input type="text" value={motivoSemDataConfirmacao} onChange={e => setMotivoSemDataConfirmacao(e.target.value)}
                                    placeholder="Por quê? ex.: vai procurar pedreiro, obra não começou, agenda depois de pagar"
                                    className="mt-1.5 w-full text-sm border border-amber-300 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-1 focus:ring-[#F7941D]" />
                                )}
                              </label>
                            )}
                            <button onClick={() => confirmarVenda(orcamentoDetalhe)} disabled={confirmandoVenda}
                              className="w-full bg-[#F7941D] text-white py-2.5 rounded-xl font-bold hover:bg-[#E8850A] transition text-sm disabled:opacity-50">
                              {confirmandoVenda ? 'Confirmando...' : orcamentoDetalhe.tipo_entrega === 'entrega' ? '✅ Confirmar venda (entrega)' : '✅ Confirmar venda (retirada)'}
                            </button>
                            <p className="text-[11px] text-gray-500 mt-1 leading-snug">O cliente fechou? Confirme aqui — o pedido vai pra {orcamentoDetalhe.tipo_entrega === 'entrega' ? 'Entrega Pendente' : 'Retirada Pendente'} e o estoque é baixado.</p>
                          </div>
                        )}
                        <button onClick={() => editarOrcamento(orcamentoDetalhe)}
                          className="w-full border border-gray-300 text-gray-700 py-2 rounded-xl font-medium hover:bg-gray-50 transition text-sm">
                          ✏️ {orcamentoDetalhe.status === 'orcamento' ? 'Editar orçamento' : 'Editar pedido'}
                        </button>
                <div className="space-y-1.5">
                  {(orcamentoDetalhe.status === 'entrega_pendente' || orcamentoDetalhe.status === 'entrega_parcial') && (
                    <>
                      <button onClick={() => abrirRegistrarParcial('programar')} className="w-full bg-indigo-500 text-white py-2 rounded-xl font-bold hover:bg-indigo-600 transition text-sm">📅 Programar entrega parcial</button>
                      {/* "Registrar entrega ja feita" (abrirRegistrarParcial('registrar'))
                          saiu da tela a pedido do Roger em 10/10 — o modo continua
                          no modal se precisar voltar. */}
                      <button onClick={marcarTudoEntregue} disabled={marcandoTudoEntregue} className="w-full bg-green-600 text-white py-2 rounded-xl font-bold hover:bg-green-700 transition text-sm disabled:opacity-50">{marcandoTudoEntregue ? 'Salvando...' : '✅ Marcar Tudo Entregue'}</button>
                    </>
                  )}
                  {/* Em rota / ocorrencia tambem precisam fechar pelo pedido: o
                      cartao de Em Rota so aparece no dia da entrega, e havia
                      pedidos em rota parados desde agosto (15/10). */}
                  {['em_rota', 'ocorrencia'].includes(orcamentoDetalhe.status) && orcamentoDetalhe.tipo_entrega === 'entrega' && (
                    <button onClick={marcarTudoEntregue} disabled={marcandoTudoEntregue} className="w-full bg-green-600 text-white py-2 rounded-xl font-bold hover:bg-green-700 transition text-sm disabled:opacity-50">{marcandoTudoEntregue ? 'Salvando...' : '✅ Marcar Tudo Entregue'}</button>
                  )}
                  {/* Pedido com entrega parcial que foi marcado "completo" pela aba
                      Entregas (ou por engano) sem o restante ter saido: volta pra
                      Entrega Parcial pra programar o que falta (29/10). So aparece
                      quando houve parcial — pedido entregue inteiro de uma vez nao
                      controla quantidade_entregue. */}
                  {orcamentoDetalhe.status === 'completo' && orcamentoDetalhe.tipo_entrega === 'entrega'
                    && (entregasParciais.length > 0 || orcamentoDetalhe.orcamento_itens.some(i => (Number(i.quantidade_entregue) || 0) > 1e-9))
                    && orcamentoDetalhe.orcamento_itens.some(i => Number(i.quantidade) - (Number(i.quantidade_entregue) || 0) > 1e-9) && (
                    <button onClick={reabrirEntrega} disabled={reabrindoEntrega}
                      className="w-full border border-indigo-300 text-indigo-800 bg-indigo-50 py-2 rounded-xl font-bold hover:bg-indigo-100 transition text-sm disabled:opacity-50">
                      {reabrindoEntrega ? 'Salvando...' : '↩️ Reabrir entrega — ainda falta material'}
                    </button>
                  )}
                  {/* Retirada: concluir no proprio pedido (antes so existia em
                      Entregas > Lista > Retiradas Pendentes). Inclui pedido de
                      retirada que ficou com status de entrega pendente. */}
                  {orcamentoDetalhe.tipo_entrega === 'retirada' && ['retirada_pendente', 'entrega_pendente'].includes(orcamentoDetalhe.status) && (
                    <button onClick={() => marcarRetiradoDetalhe(orcamentoDetalhe)} disabled={marcandoRetirado === orcamentoDetalhe.id}
                      className="w-full bg-green-600 text-white py-2 rounded-xl font-bold hover:bg-green-700 transition text-sm disabled:opacity-50">
                      {marcandoRetirado === orcamentoDetalhe.id ? 'Salvando...' : '✅ Marcar como retirado'}
                    </button>
                  )}
                  {/* Feature 9 - Reschedule button */}
                  {!['completo', 'cancelado', 'ocorrencia'].includes(orcamentoDetalhe.status) && orcamentoDetalhe.tipo_entrega === 'entrega'
                    && !entregasParciais.some(ep => ep.status === 'programada') && (
                    <button onClick={() => { setReagendandoId(orcamentoDetalhe.id); setNovoPeriodoEntrega(orcamentoDetalhe.periodo_entrega === 'manha' || orcamentoDetalhe.periodo_entrega === 'tarde' ? orcamentoDetalhe.periodo_entrega : ''); setMostrarReagendar(true); }}
                      className="w-full bg-yellow-500 text-white py-2 rounded-xl font-bold hover:bg-yellow-600 transition text-sm">📅 Reagendar Entrega</button>
                  )}
                  {orcamentoDetalhe.status === 'orcamento' && (
                    perdaAbertaId === orcamentoDetalhe.id ? (
                      <div className="rounded-xl border border-gray-300 bg-gray-50 p-2">
                        <p className="mb-1.5 text-xs font-medium text-gray-600">Por que perdeu? Sai da sequencia de follow-up; a IA continua respondendo o cliente.</p>
                        <div className="grid grid-cols-2 gap-1.5">
                          {MOTIVOS_PERDA.map(m => (
                            <button
                              key={m.valor}
                              onClick={() => marcarComoPerdido(orcamentoDetalhe.id, orcamentoDetalhe.status, m.valor)}
                              className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100"
                            >{m.rotulo}</button>
                          ))}
                        </div>
                        <button onClick={() => setPerdaAbertaId(null)} className="mt-1.5 w-full text-xs text-gray-500 underline">voltar</button>
                      </div>
                    ) : (
                      <button
                        onClick={() => setPerdaAbertaId(orcamentoDetalhe.id)}
                        className="w-full bg-gray-600 text-white py-2 rounded-xl font-bold hover:bg-gray-700 transition text-sm"
                      >✋ Marcar como perdido</button>
                    )
                  )}
                  {/* Unico caso que o seletor de status ainda cobria: o cliente
                      desistiu depois de fechar. Volta o estoque (servidor faz,
                      pelo _previous_status). Completo fica de fora — ja
                      entregue e com pagamento, e devolucao. */}
                  {['entrega_pendente', 'entrega_parcial', 'retirada_pendente', 'em_rota', 'ocorrencia'].includes(orcamentoDetalhe.status) && (
                    <button
                      onClick={() => {
                        if (!window.confirm(`Cancelar a venda ${orcamentoDetalhe.codigo}?\n\nO cliente desistiu: o pedido vira Cancelado e o material volta pro estoque.`)) return;
                        atualizarStatusOrcamento(orcamentoDetalhe.id, 'cancelado', orcamentoDetalhe.status);
                      }}
                      className="w-full border border-red-300 text-red-700 py-2 rounded-xl font-bold hover:bg-red-50 transition text-sm"
                    >✕ Cancelar venda</button>
                  )}
                  {/* Desfazer cancelamento/perda por engano: volta a Orcamento e a
                      atendente confirma a venda de novo (o estoque, se tinha
                      voltado no cancelamento, baixa outra vez no Confirmar venda). */}
                  {/* Venda confirmada por engano: volta pra Orcamento e o estoque
                      volta junto. So antes de sair material (nao em parcial/rota). */}
                  {['entrega_pendente', 'retirada_pendente'].includes(orcamentoDetalhe.status)
                    && !entregasParciais.some(ep => ep.status !== 'programada') && (
                    <button
                      onClick={() => reabrirPedido(orcamentoDetalhe)}
                      className="w-full border border-gray-300 text-gray-700 py-2 rounded-xl font-bold hover:bg-gray-50 transition text-sm"
                    >↩ Voltar para orçamento</button>
                  )}
                  {orcamentoDetalhe.status === 'cancelado' && (
                    <button
                      onClick={() => reabrirPedido(orcamentoDetalhe)}
                      className="w-full border border-gray-300 text-gray-700 py-2 rounded-xl font-bold hover:bg-gray-50 transition text-sm"
                    >↩ Reabrir (voltar pra orçamento)</button>
                  )}
                  {['orcamento', 'cancelado'].includes(orcamentoDetalhe.status) && (
                    <button
                      onClick={() => excluirOrcamento(orcamentoDetalhe.id)}
                      disabled={excluindoId === orcamentoDetalhe.id}
                      className="w-full bg-red-500 text-white py-2 rounded-xl font-bold hover:bg-red-600 transition text-sm disabled:opacity-50"
                    >
                      {excluindoId === orcamentoDetalhe.id ? 'Descartando...' : '🗑️ Descartar orçamento'}
                    </button>
                  )}
                </div>
                      </div>
                    </div>

                    {/* Pagamento. O status nao tem mais seletor: o andamento e
                        pelos botoes acima. */}
                <div>
                  <div className="border border-[#F7941D] rounded-xl bg-[#FFF8F0] p-3">
                    <h3 className="font-bold text-[#F7941D] text-sm mb-2">💰 Pagamento</h3>
                    <div className="space-y-2">
                      {/* Pagamento nao e mais um select: e o saldo real, vindo da
                          soma dos registros em `pagamentos`. Marcar como pago exige
                          registrar o dinheiro que entrou. */}
                      <div>
                        <label className="text-xs font-medium text-gray-600 block mb-1">Pagamento</label>
                        {(() => {
                          const totalOrc = Number(orcamentoDetalhe.total) || 0;
                          const pago = Number(orcamentoDetalhe.valor_pago) || 0;
                          const saldo = totalOrc - pago;
                          const quitado = saldo <= 0.01;
                          return (
                            <div className={`rounded-lg border px-3 py-2 ${quitado ? 'border-green-200 bg-green-50' : 'border-orange-200 bg-orange-50'}`}>
                              <div className="flex items-center justify-between text-sm">
                                <span className={quitado ? 'text-green-800 font-medium' : 'text-orange-900 font-medium'}>
                                  {quitado ? '✅ Pago' : `Em aberto: ${saldo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`}
                                </span>
                                {pago > 0 && !quitado && (
                                  <span className="text-xs text-gray-600">
                                    pago {pago.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                                  </span>
                                )}
                              </div>
                              {!quitado && (
                                <div className="flex flex-wrap gap-2 mt-2">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={pgtoValor}
                                    onChange={e => setPgtoValor(e.target.value)}
                                    placeholder={saldo.toFixed(2)}
                                    className="flex-1 min-w-0 text-sm border border-orange-200 rounded-lg px-2 py-1.5"
                                  />
                                  <select
                                    value={pgtoMetodo}
                                    onChange={e => { setPgtoMetodo(e.target.value); setPgtoParcelas(null); }}
                                    className="text-sm border border-orange-200 rounded-lg px-2 py-1.5 bg-white"
                                  >
                                    <option value="pix">Pix</option>
                                    <option value="debito">Débito</option>
                                    <option value="credito">Crédito</option>
                                    <option value="dinheiro">Dinheiro</option>
                                    <option value="transferencia">Transf.</option>
                                    <option value="boleto">Boleto</option>
                                  </select>
                                  <SeletorParcelas
                                    metodo={pgtoMetodo}
                                    value={pgtoParcelas}
                                    onChange={setPgtoParcelas}
                                    obrigatorio
                                    className="text-sm border border-orange-200 rounded-lg px-2 py-1.5 bg-white"
                                  />
                                  <button
                                    onClick={async () => {
                                      const valorNum = Number((pgtoValor || String(saldo)).replace(',', '.'));
                                      if (!Number.isFinite(valorNum) || valorNum <= 0) { alert('Valor invalido'); return; }
                                      if (pgtoMetodo === 'credito' && !pgtoParcelas) { alert('Informe o número de parcelas'); return; }
                                      const res = await fetch('/api/pagamentos', {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({
                                          orcamento_id: orcamentoDetalhe.id,
                                          valor: valorNum,
                                          metodo: pgtoMetodo,
                                          ...(pgtoMetodo === 'credito' ? { parcelas: pgtoParcelas, parcelas_informadas: true } : {}),
                                        }),
                                      });
                                      const json = await res.json();
                                      if (!res.ok) { alert(json.error || 'Erro ao registrar pagamento'); return; }
                                      setPgtoValor('');
                                      setPgtoParcelas(null);
                                      const atualizado = {
                                        ...orcamentoDetalhe,
                                        valor_pago: Number(json.orcamento?.valor_pago) || 0,
                                        status_pagamento: json.orcamento?.status_pagamento ?? orcamentoDetalhe.status_pagamento,
                                      };
                                      setOrcamentoDetalhe(atualizado);
                                      carregarPagamentosDetalhe(orcamentoDetalhe.id);
                                      carregarHistorico();
                                    }}
                                    className="text-sm bg-[#F7941D] text-white px-3 py-1.5 rounded-lg hover:bg-[#E8850A] transition whitespace-nowrap"
                                  >
                                    Receber
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                        {orcamentoDetalhe.entregue_sem_pagamento && (
                          <p className="mt-1 inline-block text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
                            ⚠️ Entregue sem pagamento
                          </p>
                        )}
                      </div>
                      {/* Admin: pagamentos registrados, com estorno. Corrige pedido
                          marcado como pago por engano — remover o lancamento faz o
                          trigger recalcular e o status volta a pendente/parcial. */}
                      {papelUsuario === 'admin' && pagamentosDetalhe.length > 0 && (
                        <div>
                          <label className="text-xs font-medium text-gray-600 block mb-1">Pagamentos registrados</label>
                          <div className="space-y-1">
                            {pagamentosDetalhe.map(p => (
                              <div key={p.id} className="flex items-center justify-between text-sm border border-gray-200 rounded-lg px-3 py-1.5">
                                <span className="text-gray-700">
                                  {Number(p.valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                                  <span className="text-gray-400"> · {p.metodo} · {new Date(p.data_pagamento).toLocaleDateString('pt-BR')}</span>
                                  {p.origem === 'legado' && <span className="text-gray-400"> · migrado</span>}
                                </span>
                                <button
                                  onClick={() => estornarPagamento(p.id)}
                                  className="text-xs text-red-600 hover:text-red-800 hover:bg-red-50 rounded px-2 py-0.5 whitespace-nowrap"
                                >
                                  Estornar
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-8 text-center text-gray-400">Erro ao carregar detalhes</div>
            )}
          </div>
        </div>
      )}

      {/* Feature 9 - Reschedule Modal */}
      {mostrarReagendar && reagendandoId && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" onClick={() => { setMostrarReagendar(false); setReagendandoId(null); }}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6" onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-bold text-gray-800 mb-4">📅 Reagendar Entrega</h2>
            <input type="date" value={novaDataEntrega} min={todayStr} onChange={e => setNovaDataEntrega(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
            <div className="mb-4">
              <SeletorPeriodo data={novaDataEntrega} valor={novoPeriodoEntrega} onChange={setNovoPeriodoEntrega} ignorarId={reagendandoId} />
            </div>
            <div className="flex gap-3">
              <button onClick={() => { setMostrarReagendar(false); setReagendandoId(null); }}
                className="flex-1 bg-gray-200 text-gray-700 py-2 rounded-lg font-medium hover:bg-gray-300 transition">Cancelar</button>
              <button onClick={() => { if (novaDataEntrega && reagendandoId) reagendarEntrega(reagendandoId, novaDataEntrega); }}
                disabled={!novaDataEntrega || !novoPeriodoEntrega}
                className="flex-1 bg-[#F7941D] text-white py-2 rounded-lg font-bold hover:bg-[#E8850A] transition disabled:opacity-50">Confirmar</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal PDV — Venda Rápida (balcão) */}
      {mostrarPDV && (() => {
        const pdvSubtotal = pdvItens.reduce((s, i) => s + (i.preco_custom ?? i.produto.preco) * i.quantidade, 0);
        const pdvFiltrados = produtos.filter(p => p.vendavel !== false && p.nome.toLowerCase().includes(pdvBusca.toLowerCase()));
        const ajustarQtd = (produtoId: string, delta: number) => {
          setPdvItens(prev => {
            const ex = prev.find(i => i.produto.id === produtoId);
            if (!ex) return prev;
            const nova = ex.quantidade + delta;
            if (nova <= 0) return prev.filter(i => i.produto.id !== produtoId);
            return prev.map(i => i.produto.id === produtoId ? { ...i, quantidade: nova } : i);
          });
        };
        // Preco unitario editavel (ex: saco de agregado a R$5 na retirada).
        // Grava em preco_custom; valor igual ao catalogo limpa o override.
        const ajustarPreco = (produtoId: string, preco: number | null) => {
          setPdvItens(prev => prev.map(i => {
            if (i.produto.id !== produtoId) return i;
            const limpo: { produto: Produto; quantidade: number; preco_custom?: number } = { ...i };
            if (preco === null || preco === i.produto.preco) delete limpo.preco_custom;
            else limpo.preco_custom = preco;
            return limpo;
          }));
        };
        return (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" onClick={() => !salvandoPDV && setMostrarPDV(false)}>
            <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-5" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-bold text-gray-800">🏪 Venda Rápida (PDV)</h2>
                <button onClick={() => setMostrarPDV(false)} disabled={salvandoPDV} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">&times;</button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Cliente *</label>
                  <input type="text" value={pdvNome} onChange={e => setPdvNome(e.target.value)} placeholder="Cliente balcão"
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Telefone (opcional)</label>
                  <input type="tel" value={pdvTelefone} onChange={e => setPdvTelefone(e.target.value)} placeholder="—"
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                </div>
              </div>
              <div className="mb-3">
                <input type="text" value={pdvBusca} onChange={e => setPdvBusca(e.target.value)} placeholder="Buscar produto para adicionar..."
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                {pdvBusca && (
                  <div className="mt-2 max-h-48 overflow-y-auto border border-gray-200 rounded-lg">
                    {pdvFiltrados.slice(0, 20).map(p => (
                      <button key={p.id} type="button" onClick={() => {
                        setPdvItens(prev => {
                          const ex = prev.find(i => i.produto.id === p.id);
                          if (ex) return prev.map(i => i.produto.id === p.id ? { ...i, quantidade: i.quantidade + 1 } : i);
                          return [...prev, { produto: p, quantidade: 1 }];
                        });
                      }} className="w-full flex justify-between items-center text-left px-3 py-2 text-sm hover:bg-orange-50 border-b border-gray-100 last:border-0">
                        <span className="truncate">{p.nome}</span>
                        <span className="text-xs font-semibold text-[#F7941D]">R$ {formatBRL(p.preco)}/{p.unidade}</span>
                      </button>
                    ))}
                    {pdvFiltrados.length === 0 && <p className="text-xs text-gray-400 px-3 py-2">Nenhum produto</p>}
                  </div>
                )}
              </div>
              {pdvItens.length > 0 && (
                <div className="mb-4 border border-gray-200 rounded-lg divide-y divide-gray-100">
                  {pdvItens.map(item => (
                    <div key={item.produto.id} className="flex items-center justify-between p-2">
                      <div className="flex-1 min-w-0 mr-2">
                        <p className="text-sm font-medium text-gray-800 truncate">{item.produto.nome}</p>
                        <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                          <span className="text-xs text-gray-500">R$</span>
                          <input
                            type="number" min={0} step={0.01}
                            value={item.preco_custom ?? item.produto.preco}
                            onChange={e => { const v = parseFloat(e.target.value); ajustarPreco(item.produto.id, isNaN(v) ? null : v); }}
                            className="w-20 text-xs border border-gray-200 rounded px-1.5 py-1 text-gray-700 focus:outline-none focus:ring-1 focus:ring-[#F7941D] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" />
                          <span className="text-xs text-gray-500 whitespace-nowrap">× {item.quantidade} = R$ {formatBRL((item.preco_custom ?? item.produto.preco) * item.quantidade)}</span>
                          {item.preco_custom != null && item.preco_custom !== item.produto.preco && (
                            <span className="text-[10px] text-[#F7941D] font-semibold whitespace-nowrap">✎ alterado</span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button type="button" onClick={() => ajustarQtd(item.produto.id, -1)} className="bg-gray-200 text-gray-700 w-7 h-7 rounded font-bold">−</button>
                        <span className="w-10 text-center text-sm font-semibold">{item.quantidade}</span>
                        <button type="button" onClick={() => ajustarQtd(item.produto.id, 1)} className="bg-gray-200 text-gray-700 w-7 h-7 rounded font-bold">+</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Status pagamento</label>
                  <select value={pdvStatusPagamento} onChange={e => setPdvStatusPagamento(e.target.value as 'pago' | 'pendente')}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D] bg-white">
                    <option value="pago">✅ Pago</option>
                    <option value="pendente">⏳ Pendente</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Forma de pagamento</label>
                  <select value={pdvFormaPagamento} onChange={e => { setPdvFormaPagamento(e.target.value as 'pix' | 'dinheiro' | 'debito' | 'credito'); setPdvParcelas(null); }}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D] bg-white">
                    <option value="pix">PIX</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="debito">Débito</option>
                    <option value="credito">Crédito</option>
                  </select>
                </div>
                {/* Parcelas so importam quando o dinheiro entra agora (pago). */}
                {pdvStatusPagamento === 'pago' && (
                  <SeletorParcelas
                    metodo={pdvFormaPagamento}
                    value={pdvParcelas}
                    onChange={setPdvParcelas}
                    obrigatorio
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D] bg-white"
                  />
                )}
              </div>
              <div className="flex justify-between items-center mb-3 px-1">
                <span className="text-sm text-gray-600">Total:</span>
                <span className="text-xl font-bold text-[#F7941D]">R$ {formatBRL(pdvSubtotal)}</span>
              </div>
              <div className="flex gap-2">
                <button onClick={() => setMostrarPDV(false)} disabled={salvandoPDV}
                  className="flex-1 bg-gray-200 text-gray-700 py-2 rounded-lg font-medium hover:bg-gray-300 transition disabled:opacity-50">Cancelar</button>
                <button onClick={finalizarVendaPDV} disabled={salvandoPDV || pdvItens.length === 0 || !pdvNome.trim()}
                  className="flex-1 bg-green-600 text-white py-2 rounded-lg font-bold hover:bg-green-700 transition disabled:opacity-50">
                  {salvandoPDV ? 'Salvando...' : 'Finalizar Venda'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal Registrar Entrega Parcial */}
      {mostrarRegistrarParcial && orcamentoDetalhe && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" onClick={() => !salvandoParcial && setMostrarRegistrarParcial(false)}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full max-h-[90vh] overflow-y-auto p-5" onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-bold text-gray-800 mb-1">
              {modoParcial === 'programar' ? '📅 Programar entrega parcial' : '📦 Registrar entrega já feita'}
            </h2>
            <p className="text-xs text-gray-500 mb-3">
              {modoParcial === 'programar'
                ? `Pedido ${orcamentoDetalhe.codigo}. Escolha o dia e o que vai nesta viagem. Só conta como entregue quando você marcar "Entregue".`
                : `Pedido ${orcamentoDetalhe.codigo}. Informe o que foi entregue na viagem que já aconteceu.`}
            </p>
            {modoParcial === 'programar' && (
              <div className="mb-3">
                <label className="block text-xs font-medium text-gray-600 mb-1">Data desta entrega *</label>
                <input type="date" min={todayStr} value={dataParcial} onChange={e => setDataParcial(e.target.value)}
                  className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-[#F7941D]" />
              </div>
            )}
            <div className="space-y-2 mb-4">
              {orcamentoDetalhe.orcamento_itens.map(it => {
                const total = Number(it.quantidade);
                const entregue = Number(it.quantidade_entregue) || 0;
                const restante = modoParcial === 'programar' ? livreParaProgramarUI(it.id, total, entregue) : total - entregue;
                if (restante <= 1e-9) return null;
                return (
                  <div key={it.id} className="border border-gray-200 rounded-lg p-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium text-gray-800">{it.produto_nome}</p>
                      <button type="button" onClick={() => setParcialQtds(prev => ({ ...prev, [it.id]: String(restante) }))}
                        className="text-[11px] font-semibold text-indigo-600 hover:underline shrink-0">tudo</button>
                    </div>
                    <p className="text-xs text-gray-500 mb-1">{modoParcial === 'programar' ? 'Sem viagem marcada' : 'Restante'}: {restante} {it.unidade}</p>
                    <input
                      type="number"
                      min="0"
                      max={restante}
                      step="any"
                      placeholder="Quantidade nesta viagem"
                      value={parcialQtds[it.id] ?? ''}
                      onChange={e => setParcialQtds(prev => ({ ...prev, [it.id]: e.target.value }))}
                      className="w-full border border-gray-300 rounded px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-[#F7941D]"
                    />
                  </div>
                );
              })}
            </div>
            <div className="mb-4">
              <label className="block text-xs font-medium text-gray-600 mb-1">Observações (opcional)</label>
              <textarea
                value={parcialObs}
                onChange={e => setParcialObs(e.target.value)}
                rows={2}
                placeholder="Ex: Primeira viagem - só areia e cimento"
                className="w-full border border-gray-300 rounded px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-[#F7941D]"
              />
            </div>
            {/* "E o restante vai quando?" saiu (10/10): o cliente quase nunca sabe.
                O restante sem entrega fica em "entregas sem data" na aba Entregas. */}
            {modoParcial === 'registrar' && (
              <div className="mb-4">
                <label className="block text-xs font-medium text-gray-600 mb-1">Quando vai o restante? (opcional)</label>
                <input type="date" min={todayStr} value={dataProximaParcial} onChange={e => setDataProximaParcial(e.target.value)}
                  className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-[#F7941D]" />
                <p className="text-[11px] text-gray-400 mt-0.5">Em branco, o pedido aparece em &quot;entregas sem data&quot; na aba Entregas até alguém combinar o dia.</p>
              </div>
            )}
            <div className="flex gap-2">
              <button
                onClick={() => setMostrarRegistrarParcial(false)}
                disabled={salvandoParcial}
                className="flex-1 bg-gray-200 text-gray-700 py-2 rounded-lg font-medium hover:bg-gray-300 transition disabled:opacity-50"
              >Cancelar</button>
              <button
                onClick={confirmarEntregaParcial}
                disabled={salvandoParcial}
                className="flex-1 bg-indigo-500 text-white py-2 rounded-lg font-bold hover:bg-indigo-600 transition disabled:opacity-50"
              >{salvandoParcial ? 'Salvando...' : modoParcial === 'programar' ? 'Programar entrega' : 'Registrar entrega'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Confirmar Cancelamento de Entrega Parcial */}
      {entregaParaCancelar && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" onClick={() => !cancelandoParcial && setEntregaParaCancelar(null)}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-5" onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-bold text-gray-800 mb-2">Cancelar entrega parcial</h2>
            <p className="text-sm text-gray-600 mb-4">
              Deseja cancelar a Entrega #{entregaParaCancelar.numero_entrega}? As quantidades voltarão a aparecer como pendentes.
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => setEntregaParaCancelar(null)}
                disabled={cancelandoParcial}
                className="flex-1 bg-gray-200 text-gray-700 py-2 rounded-lg font-medium hover:bg-gray-300 transition disabled:opacity-50"
              >Voltar</button>
              <button
                onClick={() => cancelarEntregaParcial(entregaParaCancelar.id)}
                disabled={cancelandoParcial}
                className="flex-1 bg-red-600 text-white py-2 rounded-lg font-bold hover:bg-red-700 transition disabled:opacity-50"
              >{cancelandoParcial ? 'Cancelando...' : 'Cancelar entrega'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Perfil do Cliente */}
      {/* Duvidas de produto/obra/sistema: atendente e admin (motorista nao). */}
      {papelUsuario !== 'motorista' && <AssistenteTecnico />}

      {clienteProfileId && (
        <ClienteProfile
          clienteId={clienteProfileId}
          onClose={() => setClienteProfileId(null)}
          onAbrirPedido={abrirDetalhe}
        />
      )}





      
      {/* Feature 2 - Floating Cart Button */}
      {itens.length > 0 && abaAtiva === 'produtos' && (
        <div className="fixed bottom-0 left-0 right-0 z-40 p-3">
          <button
            onClick={() => { setAbaAtiva('orcamento'); setEtapaOrcamento('revisao'); }}
            className="w-full bg-[#F7941D] text-white py-4 rounded-xl font-bold text-base shadow-lg hover:bg-[#E8850A] transition flex items-center justify-between px-5"
          >
            <span>🛒 {itens.reduce((a, i) => a + i.quantidade, 0)} itens</span>
            <span>R$ {itens.reduce((a, i) => a + i.quantidade * i.produto.preco, 0).toLocaleString('pt-BR', {minimumFractionDigits:2, maximumFractionDigits:2})}</span>
            <span>Ver Orçamento →</span>
          </button>
        </div>
      )}

{/* Modal: quem vai levar. Aparece ao mandar as selecionadas para a rota.
    Motorista e obrigatorio de proposito — e o unico momento em que o dado
    de quem levou o que pode ser capturado sem custo pra quem opera. */}
      {mostrarModalRota && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" onClick={() => setMostrarModalRota(false)}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6" onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-bold text-gray-800 mb-1">🚚 Quem vai levar?</h2>
            <p className="text-sm text-gray-500 mb-4">
              {selecionadas.length} {selecionadas.length === 1 ? 'entrega' : 'entregas'} para {(() => {
                const [a, m, d] = dataEntregasAlvo().split('-');
                return `${d}/${m}/${a}`;
              })()}
            </p>

            <div className="space-y-2 mb-4">
              {motoristas.length === 0 && (
                <p className="text-sm text-gray-400 text-center py-4">
                  Nenhum motorista cadastrado.<br />Cadastre um abaixo para continuar.
                </p>
              )}
              {motoristas.map(m => (
                <button
                  key={m.id}
                  onClick={() => setMotoristaRota(m.id)}
                  className={`w-full text-left px-4 py-3 rounded-lg border text-sm transition ${
                    motoristaRota === m.id
                      ? 'border-[#F7941D] bg-[#FFF3E0] font-semibold text-gray-800'
                      : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                  }`}
                >
                  {motoristaRota === m.id ? '● ' : '○ '}{m.nome}
                  {m.veiculo && <span className="text-gray-500 font-normal"> — {m.veiculo}</span>}
                </button>
              ))}
            </div>

            <button
              onClick={() => { setMostrarModalRota(false); setMostrarGestaoMotoristas(true); }}
              className="w-full text-xs text-blue-600 hover:text-blue-800 mb-4 py-1"
            >
              ⚙️ Gerenciar motoristas (editar nome, veículo, adicionar)
            </button>

            <div className="flex gap-2">
              <button
                onClick={() => setMostrarModalRota(false)}
                className="flex-1 bg-gray-200 text-gray-700 py-2.5 rounded-lg text-sm font-medium hover:bg-gray-300"
              >
                Cancelar
              </button>
              <button
                onClick={enviarParaRota}
                disabled={!motoristaRota || loadingRota}
                className="flex-1 bg-[#F7941D] text-white py-2.5 rounded-lg text-sm font-bold hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loadingRota ? 'Enviando...' : 'Enviar para rota'}
              </button>
            </div>
          </div>
        </div>
      )}

{/* Modal Atribuir Motorista */}
      {mostrarAtribuirMotorista && entregaSelecionadaId && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" onClick={() => { setMostrarAtribuirMotorista(false); setEntregaSelecionadaId(null); }}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6" onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-bold text-gray-800 mb-4">🚗 Atribuir Motorista</h2>
            <div className="space-y-2 mb-4">
              <button onClick={() => atribuirMotorista(entregaSelecionadaId, null)} disabled={atribuindoMotorista === entregaSelecionadaId} className="w-full text-left px-4 py-3 rounded-lg border border-gray-200 hover:bg-gray-50 text-sm text-gray-600">
                ✕ Remover atribuição
              </button>
              {motoristas.map(m => (
                <button key={m.id} onClick={() => atribuirMotorista(entregaSelecionadaId, m.id)} disabled={atribuindoMotorista === entregaSelecionadaId} className="w-full text-left px-4 py-3 rounded-lg border border-gray-200 hover:bg-[#FFF3E0] hover:border-[#F7941D] text-sm">
                  <span className="font-medium">{m.nome}</span>{m.veiculo && <span className="text-gray-500 ml-2">({m.veiculo})</span>}
                </button>
              ))}
            </div>
            <button onClick={() => { setMostrarAtribuirMotorista(false); setEntregaSelecionadaId(null); }} className="w-full bg-gray-200 text-gray-700 py-2 rounded-lg font-medium">Cancelar</button>
          </div>
        </div>
      )}

      {/* Modal Gestão de Motoristas */}
      {mostrarGestaoMotoristas && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" onClick={() => setMostrarGestaoMotoristas(false)}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full max-h-[80vh] overflow-y-auto p-6" onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-bold text-gray-800 mb-4">⚙️ Gestão de Motoristas</h2>
            <div className="space-y-2 mb-6">
              {motoristas.map(m => (
                <div key={m.id} className="p-3 rounded-lg border border-gray-200">
                  {editandoMotoristaId === m.id ? (
                    <div className="space-y-2">
                      <input type="text" value={editandoMotoristaNome} onChange={e => setEditandoMotoristaNome(e.target.value)}
                        placeholder="Nome" className="w-full border border-gray-300 rounded px-2 py-1 text-sm" />
                      <input type="text" value={editandoMotoristaVeiculo} onChange={e => setEditandoMotoristaVeiculo(e.target.value)}
                        placeholder="Veículo" className="w-full border border-gray-300 rounded px-2 py-1 text-sm" />
                      <input type="text" value={editandoMotoristaTelefone} onChange={e => setEditandoMotoristaTelefone(e.target.value)}
                        placeholder="Telefone" className="w-full border border-gray-300 rounded px-2 py-1 text-sm" />
                      <div className="flex gap-2">
                        <button onClick={() => {
                          fetch('/api/motoristas', { method: 'PATCH', headers: {'Content-Type':'application/json'},
                            body: JSON.stringify({ id: m.id, nome: editandoMotoristaNome, veiculo: editandoMotoristaVeiculo, telefone: editandoMotoristaTelefone })
                          }).then(() => { carregarMotoristas(); setEditandoMotoristaId(null); });
                        }} className="flex-1 text-xs bg-[#F7941D] text-white px-2 py-1 rounded">Salvar</button>
                        <button onClick={() => setEditandoMotoristaId(null)}
                          className="flex-1 text-xs bg-gray-200 text-gray-700 px-2 py-1 rounded">Cancelar</button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-medium text-sm">{m.nome}</p>
                        {m.veiculo && <p className="text-xs text-gray-500">{m.veiculo}</p>}
                        {m.telefone && <p className="text-xs text-gray-400">{m.telefone}</p>}
                      </div>
                      <div className="flex gap-1">
                        <button onClick={() => {
                          setEditandoMotoristaId(m.id);
                          setEditandoMotoristaNome(m.nome);
                          setEditandoMotoristaVeiculo(m.veiculo || '');
                          setEditandoMotoristaTelefone(m.telefone || '');
                        }} className="text-xs text-blue-500 hover:text-blue-700 px-2 py-1">✏️ Editar</button>
                        <button onClick={() => {
                          fetch('/api/motoristas', { method: 'PATCH', headers: {'Content-Type':'application/json'},
                            body: JSON.stringify({ id: m.id, ativo: false }) })
                            .then(() => carregarMotoristas());
                        }} className="text-xs text-red-500 hover:text-red-700 px-2 py-1">Desativar</button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="border-t pt-4">
              <h3 className="font-medium text-gray-700 mb-3">Adicionar Motorista</h3>
              <div className="space-y-2">
                <input type="text" placeholder="Nome *" value={novoMotoristaNome} onChange={e => setNovoMotoristaNome(e.target.value)} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                <input type="text" placeholder="Veículo (ex: Caminhão 3)" value={novoMotoristaVeiculo} onChange={e => setNovoMotoristaVeiculo(e.target.value)} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
              </div>
              <div className="flex gap-2 mt-3">
                <button onClick={() => setMostrarGestaoMotoristas(false)} className="flex-1 bg-gray-200 text-gray-700 py-2 rounded-lg text-sm">Fechar</button>
                <button onClick={criarMotorista} disabled={!novoMotoristaNome.trim()} className="flex-1 bg-[#F7941D] text-white py-2 rounded-lg text-sm font-bold disabled:opacity-50">Adicionar</button>
              </div>
            </div>
          </div>
        </div>
      )}



      {/* === MODAL CALCULADORA DE FERRO === */}
      {/* Cobranca ao concluir entrega com saldo em aberto */}
      {cobrancaEntrega && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-5">
            <div className="flex items-center justify-between mb-1">
              <h3 className="font-bold text-gray-800">Concluir entrega</h3>
              <button onClick={() => setCobrancaEntrega(null)} disabled={cobrancaSalvando} className="text-gray-400 hover:text-gray-600 text-xl leading-none">×</button>
            </div>
            <p className="text-sm text-gray-600">{cobrancaEntrega.cliente_nome} · {cobrancaEntrega.codigo}</p>
            <p className="text-xs text-gray-500 mb-4">
              Em aberto: <strong>{(cobrancaEntrega.a_cobrar ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</strong> de {cobrancaEntrega.total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
            </p>

            <label className="block text-xs font-medium text-gray-600 mb-1">Valor recebido</label>
            <input
              type="text"
              inputMode="decimal"
              value={cobrancaValor}
              onChange={e => setCobrancaValor(e.target.value)}
              className="w-full border border-gray-200 rounded-lg px-3 py-2 mb-3 text-sm"
            />
            <label className="block text-xs font-medium text-gray-600 mb-1">Forma</label>
            <select
              value={cobrancaMetodo}
              onChange={e => { setCobrancaMetodo(e.target.value); setCobrancaParcelas(null); }}
              className="w-full border border-gray-200 rounded-lg px-3 py-2 mb-4 text-sm bg-white"
            >
              <option value="pix">Pix</option>
              <option value="debito">Débito</option>
              <option value="credito">Crédito</option>
              <option value="dinheiro">Dinheiro</option>
              <option value="transferencia">Transferência</option>
              <option value="boleto">Boleto</option>
            </select>
            <SeletorParcelas
              metodo={cobrancaMetodo}
              value={cobrancaParcelas}
              onChange={setCobrancaParcelas}
              obrigatorio
              className="w-full border border-gray-200 rounded-lg px-3 py-2 mb-4 text-sm bg-white"
            />

            <button
              onClick={confirmarCobrancaEntrega}
              disabled={cobrancaSalvando}
              className="w-full bg-[#F7941D] text-white rounded-lg py-2.5 font-medium hover:bg-[#E8850A] transition disabled:opacity-50 mb-2"
            >
              {cobrancaSalvando ? 'Salvando…' : 'Receber e concluir'}
            </button>
            <button
              onClick={marcarEntregueSemPagamento}
              disabled={cobrancaSalvando}
              className="w-full border border-gray-300 text-gray-600 rounded-lg py-2 text-sm font-medium hover:bg-gray-50 transition disabled:opacity-50"
            >
              Entregar sem pagamento
            </button>
            <p className="text-[11px] text-gray-400 mt-2 text-center">
              Sem pagamento, o pedido fica marcado e continua no financeiro como a receber.
            </p>
          </div>
        </div>
      )}

      {showCalculadoraFerro && (
        <CalculadoraFerroModal
          onAdicionarItens={adicionarItensAvulsos}
          onClose={() => setShowCalculadoraFerro(false)}
          metrosJaNoPedido={metrosFerragemCarrinho}
          tabelaSapata={tabelaSapataDoCatalogo(produtos)}
        />
      )}
      {showCalculadoraMadeira && (
        <CalculadoraMadeiraModal
          produtos={produtos.filter(ehProdutoCalculadoraMadeira)}
          onAdicionar={adicionarMadeiraCalculada}
          onClose={() => setShowCalculadoraMadeira(false)}
        />
      )}
      </div>
    </div>
  );
}


