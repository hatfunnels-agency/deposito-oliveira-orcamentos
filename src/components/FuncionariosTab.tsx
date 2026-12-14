'use client';

import { useState, useEffect, useCallback } from 'react';
import { Users, Wallet, CalendarClock, HandCoins, Plus, X, Trash2, Pencil, Paperclip, FileText, AlertTriangle, UserX, Printer } from 'lucide-react';
import { supabaseBrowser } from '@/lib/supabase-client';
import {
  FREQUENCIA_LABELS, TIPO_FALTA_LABELS, brutoDoPeriodo, descontoFaltas, diaria, periodosSeguintesVencidos, valorPeriodo, valorPorExtenso,
  type Frequencia, type TipoFalta,
} from '@/lib/folha';
import {
  BUCKET_DOCUMENTOS, MIMES_ACEITOS, TAMANHO_MAXIMO, TIPOS_DOCUMENTO, type TipoDocumento,
} from '@/lib/documentos-funcionario';

interface Vale {
  id: string;
  data: string;
  valor: number;
  descricao: string | null;
}

interface Falta {
  id: string;
  data: string;
  tipo: TipoFalta;
  desconta_dsr: boolean;
  descricao: string | null;
  valor_desconto?: number | null;
  dsr_desconto?: number | null;
}

interface Funcionario {
  id: string;
  nome: string;
  funcao: string | null;
  telefone: string | null;
  data_admissao: string;
  data_desligamento: string | null;
  ativo: boolean;
  frequencia: Frequencia;
  salario_mensal: number;
  registrado: boolean;
  controle_desde: string;
  direitos_desde: string | null;
  observacoes: string | null;
  proximo: {
    inicio: string;
    fim: string;
    pagamento: string;
    bruto: number;
    proporcional: boolean;
    dias: number;
    dias_periodo: number;
    total_vales: number;
    total_faltas: number;
    dias_falta: number;
    a_receber: number;
    atrasado: boolean;
    dias_ate: number;
  };
  vales_abertos: Vale[];
  faltas_abertas: Falta[];
  ultimo_pagamento: { pago_em: string; valor_liquido: number } | null;
  tempo_casa: { anos: number; meses: number; proximo_aniversario: string };
  documentos: { total: number; tipos: string[]; vencidos: string[]; vencendo: string[] };
  encargos: {
    salario: number;
    fgts: number;
    decimo_terceiro: number;
    ferias: number;
    fgts_provisoes: number;
    custo_total: number;
    acrescimo_pct: number;
  };
}

interface Pagamento {
  id: string;
  funcionario_id: string;
  periodo_inicio: string;
  periodo_fim: string;
  data_prevista: string;
  pago_em: string;
  valor_bruto: number;
  total_vales: number;
  total_faltas: number;
  ajuste: number;
  valor_liquido: number;
  observacoes: string | null;
  funcionarios: { nome: string; frequencia: Frequencia; funcao: string | null; data_admissao: string; salario_mensal: number } | null;
  funcionario_vales: Vale[];
  funcionario_faltas: Falta[];
}

type Vista = 'pagamentos' | 'equipe' | 'historico' | 'encargos';

interface Documento {
  id: string;
  tipo: TipoDocumento;
  descricao: string | null;
  validade: string | null;
  nome_arquivo: string;
  mime: string | null;
  tamanho: number | null;
  criado_em: string;
}

const tipoLabel = (t: string) => TIPOS_DOCUMENTO[t as TipoDocumento] ?? t;

// Documentos basicos de todo funcionario; CNH so pra quem dirige.
const docsEsperados = (f: Funcionario): TipoDocumento[] => {
  const base: TipoDocumento[] = ['rg', 'cpf', 'ctps', 'comprovante_residencia'];
  return /motorista|entregador/i.test(f.funcao ?? '') ? [...base, 'cnh'] : base;
};

const DOC_VAZIO = { tipo: 'rg' as TipoDocumento, validade: '', descricao: '', arquivo: null as File | null };

const brl = (v: number) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (s: string | null | undefined) => (s ? s.split('-').reverse().join('/') : '—');
const dataCurta = (s: string) => s.slice(8, 10) + '/' + s.slice(5, 7);
const DIA_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const diaSemana = (s: string) => DIA_SEMANA[new Date(`${s}T00:00:00Z`).getUTCDay()];

const FREQ_CURTA: Record<Frequencia, string> = { semanal: 'Semanal', quinzenal: 'Quinzenal', mensal: 'Mensal' };
const FREQ_COR: Record<Frequencia, string> = {
  semanal: 'bg-blue-100 text-blue-800',
  quinzenal: 'bg-purple-100 text-purple-800',
  mensal: 'bg-emerald-100 text-emerald-800',
};

// Toda chamada leva o token da sessao: as rotas de funcionarios exigem admin.
async function api(path: string, init: RequestInit = {}) {
  const { data: { session } } = await supabaseBrowser.auth.getSession();
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session?.access_token ?? ''}`,
      ...(init.headers || {}),
    },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Erro na requisição');
  return json;
}

const FORM_VAZIO = {
  nome: '',
  funcao: '',
  telefone: '',
  data_admissao: '',
  frequencia: 'mensal' as Frequencia,
  salario_mensal: '',
  registrado: false,
  controle_desde: '',
  direitos_desde: '',
  observacoes: '',
  ativo: true,
  data_desligamento: '',
};

export default function FuncionariosTab() {
  const [vista, setVista] = useState<Vista>('pagamentos');
  const [funcs, setFuncs] = useState<Funcionario[]>([]);
  const [hoje, setHoje] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [mostrarInativos, setMostrarInativos] = useState(false);
  const [historico, setHistorico] = useState<Pagamento[]>([]);

  // Modais
  const [modalVale, setModalVale] = useState<{ funcionario_id: string; valor: string; data: string; descricao: string } | null>(null);
  // juntar_vencidos: paga tambem os periodos seguintes ja vencidos num
  // registro so (acerto de atrasados, ex.: mes inteiro na virada pra quinzenal).
  // descontar: quanto dos vales abertos desconta agora ('' = automatico: tudo,
  // ou so ate zerar o liquido). O resto fica em aberto pra proxima quinzena.
  const [modalFalta, setModalFalta] = useState<{ funcionario_id: string; data: string; tipo: TipoFalta; desconta_dsr: boolean; descricao: string } | null>(null);
  const [empresaCnpj, setEmpresaCnpj] = useState<string | null>(null);
  const [modalPagar, setModalPagar] = useState<{ f: Funcionario; ajuste: string; pago_em: string; observacoes: string; juntar_vencidos: boolean; descontar: string; valor_pago: string } | null>(null);
  const [modalFunc, setModalFunc] = useState<{ id: string | null; form: typeof FORM_VAZIO } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [expandido, setExpandido] = useState<string | null>(null);
  const [modalDocs, setModalDocs] = useState<Funcionario | null>(null);
  // Extrato do funcionario: pagamentos + vales numa linha do tempo, pra
  // mostrar quando ele vier questionar. pagamentos=null enquanto carrega.
  const [modalExtrato, setModalExtrato] = useState<{ f: Funcionario; pagamentos: Pagamento[] | null } | null>(null);
  const [docs, setDocs] = useState<Documento[]>([]);
  const [novoDoc, setNovoDoc] = useState(DOC_VAZIO);
  const [enviando, setEnviando] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro('');
    try {
      const json = await api(`/api/funcionarios${mostrarInativos ? '?inativos=1' : ''}`);
      setFuncs(json.funcionarios || []);
      setHoje(json.hoje);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }, [mostrarInativos]);

  const carregarHistorico = useCallback(async () => {
    try {
      const json = await api('/api/funcionarios/pagamentos');
      setHistorico(json.pagamentos || []);
      setEmpresaCnpj(json.empresa_cnpj ?? null);
    } catch (e) {
      setErro((e as Error).message);
    }
  }, []);

  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => { if (vista === 'historico') carregarHistorico(); }, [vista, carregarHistorico]);

  const ativos = funcs.filter(f => f.ativo);
  // Desligado aparece aqui ate o acerto final ser pago (a API ja filtra).
  const aPagar = funcs.filter(f => f.ativo || (f.data_desligamento && f.proximo.inicio <= f.data_desligamento));
  const porPagamento = [...aPagar].sort((a, b) => a.proximo.pagamento.localeCompare(b.proximo.pagamento) || a.nome.localeCompare(b.nome));
  const proximos7 = ativos.filter(f => f.proximo.dias_ate <= 7);
  const totalProximos7 = proximos7.reduce((a, f) => a + f.proximo.a_receber, 0);
  const totalVales = ativos.reduce((a, f) => a + f.proximo.total_vales, 0);
  const totalFaltasAbertas = aPagar.reduce((a, f) => a + f.faltas_abertas.filter(x => x.tipo !== 'justificada').length, 0);
  const folhaMensal = ativos.reduce((a, f) => a + Number(f.salario_mensal), 0);
  const custoRegistrado = ativos.reduce((a, f) => a + f.encargos.custo_total, 0);

  // ---------- acoes ----------
  const salvarVale = async () => {
    if (!modalVale) return;
    setSalvando(true);
    try {
      await api('/api/funcionarios/vales', {
        method: 'POST',
        body: JSON.stringify({ ...modalVale, valor: Number(modalVale.valor.replace(',', '.')) }),
      });
      setModalVale(null);
      await carregar();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  const apagarVale = async (v: Vale) => {
    if (!confirm(`Apagar o vale de ${brl(v.valor)} de ${dataBR(v.data)}?`)) return;
    try {
      await api(`/api/funcionarios/vales?id=${v.id}`, { method: 'DELETE' });
      await carregar();
    } catch (e) {
      alert((e as Error).message);
    }
  };

  const abrirFalta = (funcionario_id: string) =>
    setModalFalta({ funcionario_id, data: hoje, tipo: 'falta', desconta_dsr: false, descricao: '' });

  const salvarFalta = async () => {
    if (!modalFalta) return;
    setSalvando(true);
    try {
      const json = await api('/api/funcionarios/faltas', { method: 'POST', body: JSON.stringify(modalFalta) });
      if (json.aviso) alert(json.aviso);
      setModalFalta(null);
      await carregar();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  const apagarFalta = async (x: Falta) => {
    if (!confirm(`Apagar a falta de ${dataBR(x.data)}?`)) return;
    try {
      await api(`/api/funcionarios/faltas?id=${x.id}`, { method: 'DELETE' });
      await carregar();
    } catch (e) {
      alert((e as Error).message);
    }
  };

  // Numeros do modal Pagar (mesma conta na tela e no envio).
  const calculoPagar = (() => {
    if (!modalPagar) return null;
    const f = modalPagar.f;
    const ajuste = Number(modalPagar.ajuste.replace(',', '.')) || 0;
    // Vale com data depois do dia do pagamento fica pro proximo.
    const valesConsiderados = f.vales_abertos.filter(v => v.data <= modalPagar.pago_em && v.valor > 0);
    // Saldo a receber (vale negativo, pagou a menos antes) entra sempre, inteiro.
    const saldoAnterior = Math.round(f.vales_abertos.filter(v => v.data <= modalPagar.pago_em && v.valor < 0).reduce((a, v) => a + v.valor, 0) * 100) / 100;
    const vales = Math.round(valesConsiderados.reduce((a, v) => a + v.valor, 0) * 100) / 100;
    // Periodos seguintes ja vencidos na data do pagamento: podem ir juntos.
    const vencidos = periodosSeguintesVencidos(f, f.proximo, modalPagar.pago_em);
    const juntar = modalPagar.juntar_vencidos && vencidos.length > 0;
    const brutoVencidos = vencidos.reduce((s, p) => s + brutoDoPeriodo(f, p).valor, 0);
    const bruto = Math.round((f.proximo.bruto + (juntar ? brutoVencidos : 0)) * 100) / 100;
    const fimPeriodo = juntar ? vencidos[vencidos.length - 1].fim : f.proximo.fim;
    // Faltas em aberto ate o fim do periodo (mesma conta da API).
    const faltas = descontoFaltas(Number(f.salario_mensal), f.faltas_abertas.filter(x => x.data <= fimPeriodo));
    // Automatico: desconta tudo; se os vales passam do salario, so ate zerar.
    const descontarAuto = Math.min(vales, Math.max(0, Math.round((bruto - saldoAnterior - faltas.total + ajuste) * 100) / 100));
    const digitado = modalPagar.descontar === '' ? NaN : Number(modalPagar.descontar.replace(',', '.'));
    const descontar = Number.isFinite(digitado) ? Math.min(vales, Math.max(0, Math.round(digitado * 100) / 100)) : descontarAuto;
    const ficaAberto = Math.round((vales - descontar) * 100) / 100;
    const liquido = Math.round((bruto - descontar - saldoAnterior - faltas.total + ajuste) * 100) / 100;
    const pagoDigitado = modalPagar.valor_pago === '' ? NaN : Number(modalPagar.valor_pago.replace(',', '.'));
    const valorPago = Number.isFinite(pagoDigitado) && pagoDigitado >= 0 ? Math.round(pagoDigitado * 100) / 100 : liquido;
    const diferenca = Math.round((valorPago - liquido) * 100) / 100;
    return { f, ajuste, valesConsiderados, saldoAnterior, vales, vencidos, juntar, brutoVencidos, bruto, fimPeriodo, faltas, descontar, ficaAberto, liquido, valorPago, diferenca };
  })();

  const confirmarPagamento = async () => {
    if (!modalPagar) return;
    setSalvando(true);
    try {
      const seguintes = modalPagar.juntar_vencidos ? periodosSeguintesVencidos(modalPagar.f, modalPagar.f.proximo, modalPagar.pago_em) : [];
      await api('/api/funcionarios/pagamentos', {
        method: 'POST',
        body: JSON.stringify({
          funcionario_id: modalPagar.f.id,
          pago_em: modalPagar.pago_em,
          ajuste: Number(modalPagar.ajuste.replace(',', '.')) || 0,
          observacoes: modalPagar.observacoes,
          ...(seguintes.length ? { ate_periodo_fim: seguintes[seguintes.length - 1].fim } : {}),
          ...(calculoPagar ? { descontar_vales: calculoPagar.descontar, valor_pago: calculoPagar.valorPago } : {}),
        }),
      });
      setModalPagar(null);
      await carregar();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  const desfazerPagamento = async (p: Pagamento) => {
    if (!confirm(`Desfazer o pagamento de ${brl(p.valor_liquido)} para ${p.funcionarios?.nome}? Os vales voltam a ficar em aberto.`)) return;
    try {
      await api(`/api/funcionarios/pagamentos?id=${p.id}`, { method: 'DELETE' });
      await Promise.all([carregarHistorico(), carregar()]);
    } catch (e) {
      alert((e as Error).message);
    }
  };

  const abrirExtrato = async (f: Funcionario) => {
    setModalExtrato({ f, pagamentos: null });
    try {
      const json = await api(`/api/funcionarios/pagamentos?funcionario_id=${f.id}`);
      setEmpresaCnpj(json.empresa_cnpj ?? null);
      setModalExtrato(prev => (prev && prev.f.id === f.id ? { f, pagamentos: json.pagamentos || [] } : prev));
    } catch (e) {
      setErro((e as Error).message);
      setModalExtrato(null);
    }
  };

  // Linha do tempo do extrato: cada pagamento e cada vale (descontado ou em
  // aberto) vira um evento, do mais novo pro mais antigo.
  const eventosExtrato = (f: Funcionario, pagamentos: Pagamento[]) => {
    type Evento =
      | { tipo: 'pagamento'; data: string; p: Pagamento }
      | { tipo: 'vale'; data: string; v: Vale; pagoEm: string | null }
      | { tipo: 'falta'; data: string; x: Falta; pagoEm: string | null };
    const lista: Evento[] = [];
    for (const p of pagamentos) {
      lista.push({ tipo: 'pagamento', data: p.pago_em, p });
      for (const v of p.funcionario_vales || []) lista.push({ tipo: 'vale', data: v.data, v, pagoEm: p.pago_em });
      for (const x of p.funcionario_faltas || []) lista.push({ tipo: 'falta', data: x.data, x, pagoEm: p.pago_em });
    }
    for (const v of f.vales_abertos) lista.push({ tipo: 'vale', data: v.data, v, pagoEm: null });
    for (const x of f.faltas_abertas) lista.push({ tipo: 'falta', data: x.data, x, pagoEm: null });
    // Mesmo dia: pagamento depois dos vales (o vale e descontado nele).
    return lista.sort((a, b) => b.data.localeCompare(a.data) || (a.tipo === 'pagamento' ? -1 : 1) - (b.tipo === 'pagamento' ? -1 : 1));
  };

  const imprimirExtrato = (f: Funcionario, pagamentos: Pagamento[]) => {
    const win = window.open('', '_blank');
    if (!win) return;
    const esc = (t: string | null | undefined) => String(t ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
    const linhas = eventosExtrato(f, pagamentos).map(ev => {
      if (ev.tipo === 'pagamento') {
        const p = ev.p;
        return `<tr class="pg"><td>${dataBR(p.pago_em)}</td><td><b>Salário</b> ${dataBR(p.periodo_inicio)} a ${dataBR(p.periodo_fim)}` +
          `<div class="sub">bruto ${brl(p.valor_bruto)}${Number(p.total_faltas) > 0 ? ` · faltas ${brl(p.total_faltas)}` : ''} · vales descontados ${brl(p.total_vales)}${Number(p.ajuste) !== 0 ? ` · ajuste ${Number(p.ajuste) > 0 ? '+' : ''}${brl(p.ajuste)}` : ''}${p.observacoes ? ` · ${esc(p.observacoes)}` : ''}</div></td>` +
          `<td class="r"><b>${brl(p.valor_liquido)}</b><div class="sub">pago</div></td></tr>`;
      }
      if (ev.tipo === 'falta') {
        const x = ev.x;
        const desc = Number(x.valor_desconto || 0) + Number(x.dsr_desconto || 0);
        return `<tr><td>${dataBR(x.data)}</td><td>${TIPO_FALTA_LABELS[x.tipo]}${x.desconta_dsr ? ' + DSR' : ''}${x.descricao ? ` · ${esc(x.descricao)}` : ''}` +
          `<div class="sub">${ev.pagoEm ? `descontada no pagamento de ${dataBR(ev.pagoEm)}` : 'em aberto'}</div></td>` +
          `<td class="r vl">${ev.pagoEm && desc > 0 ? `− ${brl(desc)}` : ''}</td></tr>`;
      }
      const v = ev.v;
      const credito = v.valor < 0;
      return `<tr><td>${dataBR(v.data)}</td><td>${credito ? 'Saldo a receber' : 'Vale'}${v.descricao ? ` · ${esc(v.descricao)}` : ''}` +
        `<div class="sub">${ev.pagoEm ? `descontado no pagamento de ${dataBR(ev.pagoEm)}` : 'em aberto'}</div></td>` +
        `<td class="r ${credito ? 'cr' : 'vl'}">${credito ? '+' : '−'} ${brl(Math.abs(v.valor))}</td></tr>`;
    }).join('');
    const totalPago = pagamentos.reduce((a, p) => a + Number(p.valor_liquido), 0);
    const abertos = f.vales_abertos.filter(v => v.valor > 0).reduce((a, v) => a + v.valor, 0);
    const credito = -f.vales_abertos.filter(v => v.valor < 0).reduce((a, v) => a + v.valor, 0);
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Extrato — ${esc(f.nome)}</title><style>
      @page{size:A4 portrait;margin:14mm}body{font-family:Arial,sans-serif;font-size:13px;color:#222;margin:0}
      h1{font-size:20px;margin:0 0 2px;color:#F7941D}.meta{color:#666;font-size:12px;margin-bottom:12px}
      .tot{display:flex;gap:18px;margin:10px 0 14px;font-size:12px}.tot b{display:block;font-size:15px;color:#111}
      table{width:100%;border-collapse:collapse}th{text-align:left;background:#F7941D;color:#fff;padding:6px 8px;font-size:12px}
      td{padding:6px 8px;border-bottom:1px solid #e5e5e5;vertical-align:top}.r{text-align:right;white-space:nowrap}
      .sub{color:#777;font-size:11px}.pg td{background:#fff8ee}.vl{color:#c2410c}.cr{color:#047857}
      .ftr{margin-top:16px;color:#999;font-size:11px}</style></head><body>
      <h1>Extrato de pagamentos — ${esc(f.nome)}</h1>
      <div class="meta">Depósito Oliveira · ${esc(f.funcao || '')} · admissão ${dataBR(f.data_admissao)} · ${FREQUENCIA_LABELS[f.frequencia]} · salário ${brl(f.salario_mensal)}/mês · emitido em ${dataBR(hoje)}</div>
      <div class="tot"><div>Pagamentos<b>${pagamentos.length}</b></div><div>Total pago<b>${brl(totalPago)}</b></div><div>Vales em aberto<b>${brl(abertos)}</b></div>${credito > 0 ? `<div>Saldo a receber<b>${brl(credito)}</b></div>` : ''}</div>
      <table><thead><tr><th>Data</th><th>Lançamento</th><th class="r">Valor</th></tr></thead><tbody>${linhas}</tbody></table>
      <div class="ftr">Vale em aberto é descontado no próximo pagamento. Saldo a receber é valor pago a menos, somado no próximo pagamento.</div>
      </body></html>`);
    win.document.close();
    setTimeout(() => win.print(), 250);
  };

  // Holerite (recibo de pagamento de salario) com assinatura, em duas vias
  // numa folha A4: uma fica com o deposito assinada, outra com o funcionario.
  const imprimirHolerite = (p: Pagamento) => {
    const win = window.open('', '_blank');
    if (!win) return;
    const esc = (t: string | null | undefined) => String(t ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
    const fn = p.funcionarios;
    const nome = fn?.nome ?? '—';
    const faltas = p.funcionario_faltas || [];
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const descDias = r2(faltas.reduce((a, x) => a + Number(x.valor_desconto || 0), 0));
    const descDsr = r2(faltas.reduce((a, x) => a + Number(x.dsr_desconto || 0), 0));
    const diasFalta = faltas.reduce((a, x) => a + (x.tipo === 'falta' ? 1 : x.tipo === 'meio_periodo' ? 0.5 : 0), 0);
    const semanasDsr = faltas.filter(x => Number(x.dsr_desconto || 0) > 0).length;
    const justificadas = faltas.filter(x => x.tipo === 'justificada');
    const vales = (p.funcionario_vales || []).filter(v => v.valor > 0);
    const creditos = (p.funcionario_vales || []).filter(v => v.valor < 0);
    const totalVales = r2(vales.reduce((a, v) => a + Number(v.valor), 0));
    const totalCreditos = r2(-creditos.reduce((a, v) => a + Number(v.valor), 0));
    const ajuste = Number(p.ajuste) || 0;
    // O que foi pago de fato pode diferir do calculado (campo "valor pago").
    const calculado = r2(Number(p.valor_bruto) - Number(p.total_vales) - Number(p.total_faltas || 0) + ajuste);
    const diferenca = r2(Number(p.valor_liquido) - calculado);
    const dias = Math.round((new Date(`${p.periodo_fim}T00:00:00Z`).getTime() - new Date(`${p.periodo_inicio}T00:00:00Z`).getTime()) / 86400000) + 1;

    type Linha = { desc: string; ref: string; prov: number; descto: number };
    const linhas: Linha[] = [{ desc: 'Salário do período', ref: `${dias} dias`, prov: Number(p.valor_bruto), descto: 0 }];
    if (totalCreditos > 0) linhas.push({ desc: 'Saldo a receber de pagamento anterior', ref: '', prov: totalCreditos, descto: 0 });
    if (ajuste > 0) linhas.push({ desc: 'Acréscimos (hora extra, bônus)', ref: '', prov: ajuste, descto: 0 });
    if (diferenca > 0.005) linhas.push({ desc: 'Adiantamento (abate no próximo pagamento)', ref: '', prov: diferenca, descto: 0 });
    if (descDias > 0) linhas.push({ desc: 'Faltas', ref: `${diasFalta.toLocaleString('pt-BR')} dia${diasFalta === 1 ? '' : 's'}`, prov: 0, descto: descDias });
    if (descDsr > 0) linhas.push({ desc: 'DSR (descanso semanal) por falta', ref: `${semanasDsr} sem.`, prov: 0, descto: descDsr });
    if (totalVales > 0) linhas.push({ desc: 'Vales / adiantamentos', ref: `${vales.length}`, prov: 0, descto: totalVales });
    if (ajuste < 0) linhas.push({ desc: 'Outros descontos', ref: '', prov: 0, descto: -ajuste });
    if (diferenca < -0.005) linhas.push({ desc: 'Saldo a receber no próximo pagamento', ref: '', prov: 0, descto: -diferenca });
    const totProv = r2(linhas.reduce((a, l) => a + l.prov, 0));
    const totDesc = r2(linhas.reduce((a, l) => a + l.descto, 0));
    const liquido = Number(p.valor_liquido);
    const num = (v: number) => (v ? v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');

    const detalhes: string[] = [];
    const faltasDesc = faltas.filter(x => x.tipo !== 'justificada');
    if (faltasDesc.length) detalhes.push(`Faltas: ${faltasDesc.map(x => `${dataBR(x.data)}${x.tipo === 'meio_periodo' ? ' (meio período)' : ''}${x.desconta_dsr ? ' (+DSR)' : ''}`).join(', ')}.`);
    if (justificadas.length) detalhes.push(`Faltas justificadas, sem desconto: ${justificadas.map(x => dataBR(x.data)).join(', ')}.`);
    if (vales.length) detalhes.push(`Vales: ${vales.map(v => `${dataBR(v.data)} ${brl(v.valor)}${v.descricao ? ` (${esc(v.descricao)})` : ''}`).join('; ')}.`);
    if (p.observacoes) detalhes.push(`Obs.: ${esc(p.observacoes)}`);

    const via = (qual: string) => `
      <section class="via">
        <div class="topo">
          <div><div class="emp">Depósito Oliveira</div>${empresaCnpj ? `<div class="sub">CNPJ ${empresaCnpj}</div>` : ''}</div>
          <div class="tit"><b>Recibo de pagamento de salário</b><div class="sub">${qual}</div></div>
        </div>
        <table class="cab"><tr>
          <td><span>Funcionário</span>${esc(nome)}</td>
          <td><span>Função</span>${esc(fn?.funcao || '—')}</td>
          <td><span>Admissão</span>${dataBR(fn?.data_admissao)}</td>
        </tr><tr>
          <td><span>Período</span>${dataBR(p.periodo_inicio)} a ${dataBR(p.periodo_fim)}</td>
          <td><span>Pagamento</span>${dataBR(p.pago_em)}</td>
          <td><span>Salário mensal</span>${fn ? brl(fn.salario_mensal) : '—'}</td>
        </tr></table>
        <table class="itens">
          <thead><tr><th>Descrição</th><th class="r">Referência</th><th class="r">Proventos</th><th class="r">Descontos</th></tr></thead>
          <tbody>${linhas.map(l => `<tr><td>${l.desc}</td><td class="r">${l.ref}</td><td class="r">${num(l.prov)}</td><td class="r">${num(l.descto)}</td></tr>`).join('')}</tbody>
          <tfoot>
            <tr><td colspan="2" class="r">Totais</td><td class="r">${num(totProv)}</td><td class="r">${num(totDesc)}</td></tr>
            <tr class="liq"><td colspan="3" class="r">Valor líquido recebido</td><td class="r">${brl(liquido)}</td></tr>
          </tfoot>
        </table>
        ${detalhes.length ? `<div class="det">${detalhes.join('<br>')}</div>` : ''}
        <p class="decl">Declaro ter recebido de Depósito Oliveira a importância líquida de <b>${brl(liquido)}</b> (${valorPorExtenso(liquido)}), referente ao salário do período de ${dataBR(p.periodo_inicio)} a ${dataBR(p.periodo_fim)}, conforme discriminado acima.</p>
        <div class="ass">
          <div>Carapicuíba, ____/____/________</div>
          <div class="linha">${esc(nome)}</div>
        </div>
      </section>`;

    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Holerite — ${esc(nome)} — ${dataBR(p.periodo_fim)}</title><style>
      @page{size:A4 portrait;margin:10mm}body{font-family:Arial,sans-serif;font-size:11.5px;color:#222;margin:0}
      .via{height:136mm;box-sizing:border-box;padding:2mm 0;display:flex;flex-direction:column}
      .via+.via{border-top:1px dashed #999;padding-top:6mm;margin-top:4mm}
      .topo{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #F7941D;padding-bottom:4px;margin-bottom:6px}
      .emp{font-size:16px;font-weight:bold;color:#F7941D}.tit{text-align:right;font-size:13px}.sub{color:#777;font-size:10px}
      table{width:100%;border-collapse:collapse}.cab td{border:1px solid #ddd;padding:3px 6px;width:33%}
      .cab span{display:block;color:#888;font-size:9px;text-transform:uppercase}
      .itens{margin-top:6px}.itens th{background:#f3f3f3;text-align:left;padding:4px 6px;border:1px solid #ddd;font-size:10.5px}
      .itens td{padding:3px 6px;border-left:1px solid #ddd;border-right:1px solid #ddd}.itens tbody tr:last-child td{border-bottom:1px solid #ddd}
      .itens tfoot td{border:1px solid #ddd;font-weight:bold}.liq td{background:#fff3e3;font-size:13px}.r{text-align:right;white-space:nowrap}
      .det{margin-top:5px;font-size:10px;color:#555}.decl{margin:8px 0 0;line-height:1.4}
      .ass{margin-top:auto;display:flex;justify-content:space-between;align-items:flex-end;gap:24px;padding-bottom:2mm}
      .linha{border-top:1px solid #222;min-width:260px;text-align:center;padding-top:3px}
      </style></head><body>${via('Via do Depósito')}${via('Via do Funcionário')}</body></html>`);
    win.document.close();
    setTimeout(() => win.print(), 250);
  };

  const abrirNovoFunc = () => setModalFunc({ id: null, form: { ...FORM_VAZIO, controle_desde: hoje } });
  const abrirEditarFunc = (f: Funcionario) => setModalFunc({
    id: f.id,
    form: {
      nome: f.nome,
      funcao: f.funcao ?? '',
      telefone: f.telefone ?? '',
      data_admissao: f.data_admissao,
      frequencia: f.frequencia,
      salario_mensal: String(f.salario_mensal),
      registrado: f.registrado,
      controle_desde: f.controle_desde,
      direitos_desde: f.direitos_desde ?? '',
      observacoes: f.observacoes ?? '',
      ativo: f.ativo,
      data_desligamento: f.data_desligamento ?? '',
    },
  });

  const salvarFunc = async () => {
    if (!modalFunc) return;
    const { id, form } = modalFunc;
    setSalvando(true);
    try {
      const body = { ...form, salario_mensal: Number(String(form.salario_mensal).replace(',', '.')) };
      await api(id ? `/api/funcionarios/${id}` : '/api/funcionarios', {
        method: id ? 'PATCH' : 'POST',
        body: JSON.stringify(body),
      });
      setModalFunc(null);
      await carregar();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  // ---------- documentos ----------
  const abrirDocs = async (f: Funcionario) => {
    setModalDocs(f);
    setDocs([]);
    setNovoDoc(DOC_VAZIO);
    try {
      const json = await api(`/api/funcionarios/documentos?funcionario_id=${f.id}`);
      setDocs(json.documentos || []);
    } catch (e) {
      alert((e as Error).message);
    }
  };

  const enviarDoc = async () => {
    if (!modalDocs || !novoDoc.arquivo) return;
    const arq = novoDoc.arquivo;
    if (!MIMES_ACEITOS.includes(arq.type)) return alert('Envie foto (JPG, PNG, HEIC) ou PDF.');
    if (arq.size > TAMANHO_MAXIMO) return alert('Arquivo maior que 15 MB.');
    setEnviando(true);
    try {
      // 1) API (admin) gera um token de upload; 2) o arquivo vai direto pro
      // Storage, sem passar pela Vercel; 3) registra o documento.
      const { path, token } = await api('/api/funcionarios/documentos/upload', {
        method: 'POST',
        body: JSON.stringify({ funcionario_id: modalDocs.id, nome_arquivo: arq.name, mime: arq.type, tamanho: arq.size }),
      });
      const { error } = await supabaseBrowser.storage
        .from(BUCKET_DOCUMENTOS)
        .uploadToSignedUrl(path, token, arq, { contentType: arq.type });
      if (error) throw new Error('Falha ao enviar o arquivo: ' + error.message);
      await api('/api/funcionarios/documentos', {
        method: 'POST',
        body: JSON.stringify({
          funcionario_id: modalDocs.id,
          tipo: novoDoc.tipo,
          storage_path: path,
          nome_arquivo: arq.name,
          mime: arq.type,
          tamanho: arq.size,
          validade: novoDoc.validade || null,
          descricao: novoDoc.descricao,
        }),
      });
      setNovoDoc(DOC_VAZIO);
      await Promise.all([abrirDocs(modalDocs), carregar()]);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const verDoc = async (d: Documento) => {
    // Abre a aba ja no clique (senao o navegador bloqueia o pop-up) e
    // depois aponta pro link temporario.
    const aba = window.open('', '_blank');
    try {
      const { url } = await api(`/api/funcionarios/documentos/${d.id}`);
      if (aba) aba.location.href = url;
      else window.location.href = url;
    } catch (e) {
      aba?.close();
      alert((e as Error).message);
    }
  };

  const apagarDoc = async (d: Documento) => {
    if (!modalDocs || !confirm(`Apagar ${tipoLabel(d.tipo)} (${d.nome_arquivo})? O arquivo some de vez.`)) return;
    try {
      await api(`/api/funcionarios/documentos?id=${d.id}`, { method: 'DELETE' });
      await Promise.all([abrirDocs(modalDocs), carregar()]);
    } catch (e) {
      alert((e as Error).message);
    }
  };

  const alertasDocs = ativos.flatMap(f => [
    ...f.documentos.vencidos.map(t => ({ f, txt: `${tipoLabel(t)} de ${f.nome} está vencida`, grave: true })),
    ...f.documentos.vencendo.map(t => ({ f, txt: `${tipoLabel(t)} de ${f.nome} vence em menos de 30 dias`, grave: false })),
  ]);

  // ---------- render ----------
  const quando = (f: Funcionario) => {
    const d = f.proximo.dias_ate;
    if (f.proximo.atrasado) return { txt: `Atrasado (${dataBR(f.proximo.pagamento)})`, cor: 'text-red-600' };
    if (d === 0) return { txt: 'Hoje', cor: 'text-green-700 font-bold' };
    if (d === 1) return { txt: 'Amanhã', cor: 'text-orange-600 font-semibold' };
    return { txt: `${diaSemana(f.proximo.pagamento)} ${dataCurta(f.proximo.pagamento)} · em ${d} dias`, cor: 'text-gray-600' };
  };

  const input = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#F7941D]';
  const label = 'block text-xs font-medium text-gray-600 mb-1';

  return (
    <div className="space-y-4 pb-8">
      {/* Resumo */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border p-4">
          <div className="flex items-center gap-2 text-xs text-gray-500"><CalendarClock size={14} /> A pagar em 7 dias</div>
          <p className="text-xl font-bold text-gray-900 mt-1">{brl(totalProximos7)}</p>
          <p className="text-xs text-gray-500">{proximos7.length} pagamento(s)</p>
        </div>
        <div className="bg-white rounded-xl border p-4">
          <div className="flex items-center gap-2 text-xs text-gray-500"><HandCoins size={14} /> Vales em aberto</div>
          <p className="text-xl font-bold text-orange-600 mt-1">{brl(totalVales)}</p>
          <p className="text-xs text-gray-500">descontados no próximo pagamento</p>
        </div>
        <div className="bg-white rounded-xl border p-4">
          <div className="flex items-center gap-2 text-xs text-gray-500"><Wallet size={14} /> Folha mensal</div>
          <p className="text-xl font-bold text-gray-900 mt-1">{brl(folhaMensal)}</p>
          <p className="text-xs text-gray-500">{ativos.length} funcionário(s) ativo(s)</p>
        </div>
        <div className="bg-white rounded-xl border p-4">
          <div className="flex items-center gap-2 text-xs text-gray-500"><Users size={14} /> Custo se todos registrados</div>
          <p className="text-xl font-bold text-gray-900 mt-1">{brl(custoRegistrado)}</p>
          <p className="text-xs text-gray-500">+{brl(custoRegistrado - folhaMensal)}/mês (estimativa)</p>
        </div>
      </div>

      {/* Navegacao + acoes */}
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div className="flex gap-1 bg-gray-100 rounded-lg p-1 w-fit flex-wrap">
          {([
            ['pagamentos', '💸 Pagamentos'],
            ['equipe', '👷 Equipe'],
            ['historico', '📜 Histórico'],
            ['encargos', '📊 Encargos'],
          ] as [Vista, string][]).map(([k, l]) => (
            <button
              key={k}
              onClick={() => setVista(k)}
              className={`px-3 py-1.5 rounded-md text-sm font-medium transition ${vista === k ? 'bg-white text-[#F7941D] shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
            >{l}</button>
          ))}
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setModalVale({ funcionario_id: ativos[0]?.id ?? '', valor: '', data: hoje, descricao: '' })}
            disabled={!ativos.length}
            className="flex items-center gap-1 px-3 py-2 rounded-lg bg-[#F7941D] text-white text-sm font-medium hover:bg-orange-600 disabled:opacity-50"
          ><HandCoins size={16} /> Lançar vale</button>
          <button
            onClick={() => abrirFalta(ativos[0]?.id ?? '')}
            disabled={!ativos.length}
            className="flex items-center gap-1 px-3 py-2 rounded-lg border border-red-300 text-red-700 text-sm font-medium hover:bg-red-50 disabled:opacity-50"
          ><UserX size={16} /> Registrar falta{totalFaltasAbertas > 0 ? ` (${totalFaltasAbertas} em aberto)` : ''}</button>
          <button
            onClick={abrirNovoFunc}
            className="flex items-center gap-1 px-3 py-2 rounded-lg border border-gray-300 text-sm font-medium hover:bg-gray-50"
          ><Plus size={16} /> Funcionário</button>
        </div>
      </div>

      {erro && <div className="p-3 rounded-lg bg-red-50 text-red-700 text-sm">{erro}</div>}

      {alertasDocs.length > 0 && (
        <div className="space-y-1">
          {alertasDocs.map((a, i) => (
            <button
              key={i}
              onClick={() => abrirDocs(a.f)}
              className={`w-full flex items-center gap-2 text-left p-2 rounded-lg text-sm ${a.grave ? 'bg-red-50 text-red-700' : 'bg-yellow-50 text-yellow-800'}`}
            ><AlertTriangle size={14} /> {a.txt}</button>
          ))}
        </div>
      )}
      {carregando && <p className="text-sm text-gray-500">Carregando…</p>}

      {!carregando && !erro && funcs.length === 0 && vista !== 'historico' && (
        <div className="bg-white rounded-xl border p-8 text-center text-gray-500">
          <p className="mb-3">Nenhum funcionário cadastrado ainda.</p>
          <button onClick={abrirNovoFunc} className="px-4 py-2 rounded-lg bg-[#F7941D] text-white text-sm font-medium">Cadastrar o primeiro</button>
        </div>
      )}

      {/* ===== PAGAMENTOS ===== */}
      {vista === 'pagamentos' && !carregando && porPagamento.length > 0 && (
        <div className="space-y-2">
          {porPagamento.map(f => {
            const q = quando(f);
            const aberto = expandido === f.id;
            return (
              <div key={f.id} className={`bg-white rounded-xl border ${f.proximo.atrasado ? 'border-red-300' : ''}`}>
                <div className="p-4 flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-[180px]">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-gray-900">{f.nome}</span>
                      <span className={`text-[11px] px-2 py-0.5 rounded-full ${FREQ_COR[f.frequencia]}`}>{FREQ_CURTA[f.frequencia]}</span>
                      {!f.ativo && <span className="text-[11px] px-2 py-0.5 rounded-full bg-gray-200 text-gray-700">Acerto final</span>}
                    </div>
                    <p className={`text-sm ${q.cor}`}>{q.txt}</p>
                    <p className="text-xs text-gray-500">
                      Período {dataBR(f.proximo.inicio)} a {dataBR(f.proximo.fim)}
                      {f.proximo.proporcional && ` · proporcional ${f.proximo.dias}/${f.proximo.dias_periodo} dias`}
                    </p>
                  </div>
                  <div className="text-right text-sm min-w-[150px]">
                    <p className="text-gray-500">Salário do período <span className="text-gray-800">{brl(f.proximo.bruto)}</span></p>
                    <button
                      onClick={() => setExpandido(aberto ? null : f.id)}
                      className="text-orange-600 hover:underline"
                    >{f.proximo.total_vales < 0 ? `+ Saldo a receber ${brl(-f.proximo.total_vales)}` : `− Vales (${f.vales_abertos.length}) ${brl(f.proximo.total_vales)}`}</button>
                    {f.faltas_abertas.length > 0 && (
                      <button onClick={() => setExpandido(aberto ? null : f.id)} className="block ml-auto text-red-600 hover:underline">
                        − Faltas ({f.faltas_abertas.length}) {brl(f.proximo.total_faltas)}
                      </button>
                    )}
                    <p className="font-bold text-gray-900 text-base">A receber {brl(f.proximo.a_receber)}</p>
                  </div>
                  <div className="flex flex-col gap-1">
                    <button
                      onClick={() => setModalPagar({ f, ajuste: '', pago_em: hoje, observacoes: '', juntar_vencidos: true, descontar: '', valor_pago: '' })}
                      className="px-3 py-1.5 rounded-lg bg-green-600 text-white text-sm font-medium hover:bg-green-700"
                    >Pagar</button>
                    <button
                      onClick={() => setModalVale({ funcionario_id: f.id, valor: '', data: hoje, descricao: '' })}
                      className="px-3 py-1.5 rounded-lg border text-xs hover:bg-gray-50"
                    >+ Vale</button>
                    <button
                      onClick={() => abrirFalta(f.id)}
                      className="px-3 py-1.5 rounded-lg border border-red-200 text-red-700 text-xs hover:bg-red-50"
                    >+ Falta</button>
                  </div>
                </div>
                {aberto && (
                  <div className="border-t px-4 py-3 bg-gray-50 rounded-b-xl">
                    {f.vales_abertos.length === 0 ? (
                      <p className="text-sm text-gray-500">Nenhum vale em aberto.</p>
                    ) : (
                      <ul className="space-y-1">
                        {f.vales_abertos.map(v => (
                          <li key={v.id} className="flex items-center justify-between text-sm">
                            <span className={v.valor < 0 ? 'text-emerald-700' : ''}>{dataBR(v.data)} · {v.valor < 0 ? `+${brl(-v.valor)}` : brl(v.valor)}{v.descricao ? ` · ${v.descricao}` : ''}</span>
                            <button onClick={() => apagarVale(v)} className="text-gray-400 hover:text-red-600" aria-label="Apagar vale"><Trash2 size={14} /></button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {f.faltas_abertas.length > 0 && (
                      <div className="mt-3 pt-2 border-t">
                        <p className="text-xs font-semibold text-gray-600 mb-1">Faltas em aberto (diária {brl(diaria(Number(f.salario_mensal)))})</p>
                        <ul className="space-y-1">
                          {f.faltas_abertas.map(x => (
                            <li key={x.id} className="flex items-center justify-between text-sm">
                              <span className={x.tipo === 'justificada' ? 'text-gray-500' : 'text-red-700'}>
                                {diaSemana(x.data)} {dataBR(x.data)} · {TIPO_FALTA_LABELS[x.tipo]}{x.desconta_dsr ? ' + DSR' : ''}
                                {x.data > f.proximo.fim && <span className="text-gray-500"> · entra no período seguinte</span>}
                                {x.descricao ? ` · ${x.descricao}` : ''}
                              </span>
                              <button onClick={() => apagarFalta(x)} className="text-gray-400 hover:text-red-600" aria-label="Apagar falta"><Trash2 size={14} /></button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {f.proximo.a_receber < 0 && (
                      <p className="mt-2 text-xs text-red-600">Os vales passaram do salário do período. Ao pagar, o sistema desconta só até zerar e o resto fica em aberto pra próxima quinzena.</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ===== EQUIPE ===== */}
      {vista === 'equipe' && !carregando && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm text-gray-600">
            <input type="checkbox" checked={mostrarInativos} onChange={e => setMostrarInativos(e.target.checked)} />
            Mostrar desligados
          </label>
          <div className="bg-white rounded-xl border overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600 text-left">
                <tr>
                  <th className="px-3 py-2">Nome</th>
                  <th className="px-3 py-2">Admissão</th>
                  <th className="px-3 py-2">Tempo de casa</th>
                  <th className="px-3 py-2">Pagamento</th>
                  <th className="px-3 py-2 text-right">Salário/mês</th>
                  <th className="px-3 py-2 text-right">Por período</th>
                  <th className="px-3 py-2">Carteira</th>
                  <th className="px-3 py-2">Documentos</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {funcs.map(f => (
                  <tr key={f.id} className={`border-t ${f.ativo ? '' : 'opacity-50'}`}>
                    <td className="px-3 py-2">
                      <p className="font-medium">{f.nome}</p>
                      <p className="text-xs text-gray-500">{f.funcao || '—'}{!f.ativo && ` · desligado ${dataBR(f.data_desligamento)}`}</p>
                    </td>
                    <td className="px-3 py-2">{dataBR(f.data_admissao)}</td>
                    <td className="px-3 py-2">
                      {f.tempo_casa.anos > 0 && `${f.tempo_casa.anos}a `}{f.tempo_casa.meses}m
                      <p className="text-xs text-gray-500">{f.direitos_desde ? 'férias vencem' : `faz ${f.tempo_casa.anos + 1} ano(s)`} em {dataBR(f.tempo_casa.proximo_aniversario)}</p>
                    </td>
                    <td className="px-3 py-2"><span className={`text-[11px] px-2 py-0.5 rounded-full ${FREQ_COR[f.frequencia]}`}>{FREQ_CURTA[f.frequencia]}</span></td>
                    <td className="px-3 py-2 text-right">{brl(f.salario_mensal)}</td>
                    <td className="px-3 py-2 text-right">{brl(valorPeriodo(f.frequencia, Number(f.salario_mensal)))}</td>
                    <td className="px-3 py-2">{f.registrado ? 'Sim' : 'Não'}</td>
                    <td className="px-3 py-2">
                      {(() => {
                        const faltam = docsEsperados(f).filter(t => !f.documentos.tipos.includes(t));
                        const alerta = f.documentos.vencidos.length > 0 ? 'text-red-600' : f.documentos.vencendo.length > 0 ? 'text-yellow-700' : 'text-gray-700';
                        return (
                          <button onClick={() => abrirDocs(f)} className={`flex items-center gap-1 hover:text-[#F7941D] ${alerta}`}>
                            <Paperclip size={14} /> {f.documentos.total}
                            {faltam.length > 0 && <span className="text-xs text-gray-400">· faltam {faltam.length}</span>}
                          </button>
                        );
                      })()}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button onClick={() => abrirExtrato(f)} className="inline-flex items-center gap-1 text-gray-600 hover:text-[#F7941D] mr-3 text-xs" title="Extrato de pagamentos e vales"><FileText size={14} /> Extrato</button>
                      <button onClick={() => abrirEditarFunc(f)} className="text-gray-500 hover:text-[#F7941D]" aria-label="Editar"><Pencil size={16} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-gray-500">
            Semanal = salário mensal × 12 ÷ 52 (fecha exato com o mensal no ano). Quinzenal = mensal ÷ 2.
          </p>
        </div>
      )}

      {/* ===== HISTORICO ===== */}
      {vista === 'historico' && (
        <div className="space-y-2">
          {historico.length === 0 && <p className="text-sm text-gray-500">Nenhum pagamento registrado ainda.</p>}
          {historico.map(p => (
            <div key={p.id} className="bg-white rounded-xl border p-4 flex flex-wrap gap-3 items-start">
              <div className="flex-1 min-w-[180px]">
                <p className="font-semibold">{p.funcionarios?.nome ?? '—'}</p>
                <p className="text-xs text-gray-500">
                  Pago em {dataBR(p.pago_em)} · período {dataBR(p.periodo_inicio)} a {dataBR(p.periodo_fim)}
                  {p.pago_em > p.data_prevista && <span className="text-red-600"> · previsto {dataBR(p.data_prevista)}</span>}
                </p>
                {p.funcionario_vales?.length > 0 && (
                  <p className="text-xs text-gray-500 mt-1">
                    Vales: {p.funcionario_vales.map(v => `${dataCurta(v.data)} ${brl(v.valor)}`).join(' · ')}
                  </p>
                )}
                {p.funcionario_faltas?.length > 0 && (
                  <p className="text-xs text-red-600 mt-1">
                    Faltas: {p.funcionario_faltas.map(x => `${dataCurta(x.data)}${x.tipo === 'meio_periodo' ? ' (meio)' : x.tipo === 'justificada' ? ' (just.)' : ''}`).join(' · ')}
                  </p>
                )}
                {p.observacoes && <p className="text-xs text-gray-500 mt-1">Obs.: {p.observacoes}</p>}
              </div>
              <div className="text-right text-sm">
                <p className="text-gray-500">Bruto {brl(p.valor_bruto)}</p>
                {Number(p.total_faltas) > 0 && <p className="text-red-600">− Faltas {brl(p.total_faltas)}</p>}
                <p className="text-orange-600">− Vales {brl(p.total_vales)}</p>
                {Number(p.ajuste) !== 0 && <p className="text-gray-600">Ajuste {Number(p.ajuste) > 0 ? '+' : ''}{brl(p.ajuste)}</p>}
                <p className="font-bold">Pago {brl(p.valor_liquido)}</p>
                <div className="flex gap-3 justify-end mt-1">
                  <button onClick={() => imprimirHolerite(p)} className="inline-flex items-center gap-1 text-xs text-gray-600 hover:text-[#F7941D]"><Printer size={12} /> Holerite</button>
                  <button onClick={() => desfazerPagamento(p)} className="text-xs text-gray-400 hover:text-red-600">desfazer</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ===== ENCARGOS ===== */}
      {vista === 'encargos' && !carregando && ativos.length > 0 && (
        <div className="space-y-2">
          <div className="p-3 rounded-lg bg-blue-50 text-blue-900 text-sm">
            Estimativa do custo mensal <b>se a pessoa for registrada</b> (CLT), com a empresa no Simples Nacional, Anexo I (comércio).
            Nesse caso o INSS patronal já está dentro do DAS, então o custo a mais é o FGTS (8%) e a reserva para 13º e férias + 1/3.
            O INSS do funcionário sai do salário dele e não aumenta o seu custo. Confirme os valores com a contabilidade.
          </div>
          <div className="bg-white rounded-xl border overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600 text-left">
                <tr>
                  <th className="px-3 py-2">Nome</th>
                  <th className="px-3 py-2 text-right">Salário</th>
                  <th className="px-3 py-2 text-right">FGTS 8%</th>
                  <th className="px-3 py-2 text-right">13º (1/12)</th>
                  <th className="px-3 py-2 text-right">Férias + 1/3</th>
                  <th className="px-3 py-2 text-right">FGTS s/ 13º e férias</th>
                  <th className="px-3 py-2 text-right">Custo total/mês</th>
                </tr>
              </thead>
              <tbody>
                {ativos.map(f => (
                  <tr key={f.id} className="border-t">
                    <td className="px-3 py-2">{f.nome}{f.registrado && <span className="ml-1 text-[11px] text-green-700">(registrado)</span>}</td>
                    <td className="px-3 py-2 text-right">{brl(f.encargos.salario)}</td>
                    <td className="px-3 py-2 text-right">{brl(f.encargos.fgts)}</td>
                    <td className="px-3 py-2 text-right">{brl(f.encargos.decimo_terceiro)}</td>
                    <td className="px-3 py-2 text-right">{brl(f.encargos.ferias)}</td>
                    <td className="px-3 py-2 text-right">{brl(f.encargos.fgts_provisoes)}</td>
                    <td className="px-3 py-2 text-right font-semibold">{brl(f.encargos.custo_total)}</td>
                  </tr>
                ))}
                <tr className="border-t bg-gray-50 font-semibold">
                  <td className="px-3 py-2">Total</td>
                  {(['salario', 'fgts', 'decimo_terceiro', 'ferias', 'fgts_provisoes', 'custo_total'] as const).map(k => (
                    <td key={k} className="px-3 py-2 text-right">{brl(ativos.reduce((a, f) => a + f.encargos[k], 0))}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <p className="text-xs text-gray-500">
            Registrar alguém custa cerca de {ativos[0]?.encargos.acrescimo_pct.toLocaleString('pt-BR')}% a mais que o salário, todo mês.
          </p>
        </div>
      )}

      {/* ===== MODAL DOCUMENTOS ===== */}
      {modalExtrato && (() => {
        const f = funcs.find(x => x.id === modalExtrato.f.id) ?? modalExtrato.f;
        const pags = modalExtrato.pagamentos;
        const totalPago = (pags || []).reduce((a, p) => a + Number(p.valor_liquido), 0);
        const abertos = f.vales_abertos.filter(v => v.valor > 0).reduce((a, v) => a + v.valor, 0);
        const credito = -f.vales_abertos.filter(v => v.valor < 0).reduce((a, v) => a + v.valor, 0);
        return (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-2xl w-full max-w-2xl p-5 space-y-3 my-8">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-lg">Extrato de {f.nome}</h3>
                  <p className="text-xs text-gray-500">{FREQUENCIA_LABELS[f.frequencia]} · salário {brl(f.salario_mensal)}/mês · admissão {dataBR(f.data_admissao)}</p>
                </div>
                <div className="flex items-center gap-2">
                  {pags && pags.length + f.vales_abertos.length + f.faltas_abertas.length > 0 && (
                    <button onClick={() => imprimirExtrato(f, pags)} className="px-3 py-1.5 rounded-lg border text-xs hover:bg-gray-50">🖨️ Imprimir</button>
                  )}
                  <button onClick={() => setModalExtrato(null)} aria-label="Fechar"><X size={20} /></button>
                </div>
              </div>

              {pags && (
                <div className="grid grid-cols-3 gap-2 text-sm">
                  <div className="rounded-lg bg-gray-50 p-2"><p className="text-xs text-gray-500">Pagamentos</p><p className="font-bold">{pags.length} · {brl(totalPago)}</p></div>
                  <div className="rounded-lg bg-orange-50 p-2"><p className="text-xs text-gray-500">Vales em aberto</p><p className="font-bold text-orange-700">{brl(abertos)}</p></div>
                  <div className="rounded-lg bg-emerald-50 p-2"><p className="text-xs text-gray-500">Saldo a receber</p><p className="font-bold text-emerald-700">{brl(credito)}</p></div>
                </div>
              )}

              {!pags && <p className="text-sm text-gray-500">Carregando…</p>}
              {pags && pags.length + f.vales_abertos.length + f.faltas_abertas.length === 0 && <p className="text-sm text-gray-500">Nenhum pagamento nem vale registrado ainda.</p>}
              {pags && (
                <ul className="divide-y max-h-[60vh] overflow-y-auto -mx-1 px-1">
                  {eventosExtrato(f, pags).map(ev => ev.tipo === 'falta' ? (
                    <li key={`f-${ev.x.id}`} className="py-2 flex gap-3 items-start">
                      <span className="text-xs text-gray-500 w-20 shrink-0 pt-0.5">{dataBR(ev.x.data)}</span>
                      <div className="flex-1 min-w-0 text-sm">
                        <p>{TIPO_FALTA_LABELS[ev.x.tipo]}{ev.x.desconta_dsr ? ' + DSR' : ''}{ev.x.descricao ? ` · ${ev.x.descricao}` : ''}</p>
                        <p className="text-xs text-gray-500">{ev.pagoEm ? `descontada no pagamento de ${dataBR(ev.pagoEm)}` : 'em aberto'}</p>
                      </div>
                      {ev.pagoEm && Number(ev.x.valor_desconto || 0) + Number(ev.x.dsr_desconto || 0) > 0 && (
                        <span className="text-sm whitespace-nowrap text-red-700">− {brl(Number(ev.x.valor_desconto || 0) + Number(ev.x.dsr_desconto || 0))}</span>
                      )}
                    </li>
                  ) : ev.tipo === 'pagamento' ? (
                    <li key={`p-${ev.p.id}`} className="py-2 flex gap-3 items-start bg-orange-50/60 -mx-2 px-2 rounded">
                      <span className="text-xs text-gray-500 w-20 shrink-0 pt-0.5">{dataBR(ev.p.pago_em)}</span>
                      <div className="flex-1 min-w-0 text-sm">
                        <p className="font-semibold">Salário {dataBR(ev.p.periodo_inicio)} a {dataBR(ev.p.periodo_fim)}</p>
                        <p className="text-xs text-gray-500">
                          bruto {brl(ev.p.valor_bruto)}{Number(ev.p.total_faltas) > 0 && ` · faltas ${brl(ev.p.total_faltas)}`} · vales descontados {brl(ev.p.total_vales)}
                          {Number(ev.p.ajuste) !== 0 && ` · ajuste ${Number(ev.p.ajuste) > 0 ? '+' : ''}${brl(ev.p.ajuste)}`}
                        </p>
                        {ev.p.observacoes && <p className="text-xs text-gray-500">{ev.p.observacoes}</p>}
                      </div>
                      <div className="text-right">
                        <span className="font-bold text-sm whitespace-nowrap">{brl(ev.p.valor_liquido)}</span>
                        <button onClick={() => imprimirHolerite(ev.p)} className="flex items-center gap-1 text-[11px] text-gray-500 hover:text-[#F7941D] ml-auto"><Printer size={11} /> holerite</button>
                      </div>
                    </li>
                  ) : (
                    <li key={`v-${ev.v.id}`} className="py-2 flex gap-3 items-start">
                      <span className="text-xs text-gray-500 w-20 shrink-0 pt-0.5">{dataBR(ev.v.data)}</span>
                      <div className="flex-1 min-w-0 text-sm">
                        <p>{ev.v.valor < 0 ? 'Saldo a receber' : 'Vale'}{ev.v.descricao ? ` · ${ev.v.descricao}` : ''}</p>
                        <p className="text-xs text-gray-500">{ev.pagoEm ? `descontado no pagamento de ${dataBR(ev.pagoEm)}` : 'em aberto'}</p>
                      </div>
                      <span className={`text-sm whitespace-nowrap ${ev.v.valor < 0 ? 'text-emerald-700' : 'text-orange-700'}`}>{ev.v.valor < 0 ? '+' : '−'} {brl(Math.abs(ev.v.valor))}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        );
      })()}

      {modalDocs && (() => {
        const f = funcs.find(x => x.id === modalDocs.id) ?? modalDocs;
        const faltam = docsEsperados(f).filter(t => !docs.some(d => d.tipo === t));
        return (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-2xl w-full max-w-lg p-5 space-y-3 my-8">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-lg">Documentos de {f.nome}</h3>
                <button onClick={() => setModalDocs(null)} aria-label="Fechar"><X size={20} /></button>
              </div>

              {faltam.length > 0 && (
                <p className="text-xs text-gray-500">Faltando: {faltam.map(tipoLabel).join(', ')}</p>
              )}

              {docs.length === 0 ? (
                <p className="text-sm text-gray-500">Nenhum documento ainda.</p>
              ) : (
                <ul className="divide-y border rounded-lg">
                  {docs.map(d => {
                    const vencido = d.validade && hoje && d.validade < hoje;
                    return (
                      <li key={d.id} className="flex items-center gap-3 p-2">
                        <FileText size={18} className="text-gray-400 shrink-0" />
                        <button onClick={() => verDoc(d)} className="flex-1 min-w-0 text-left hover:text-[#F7941D]">
                          <p className="text-sm font-medium">{tipoLabel(d.tipo)}{d.descricao ? ` · ${d.descricao}` : ''}</p>
                          <p className="text-xs text-gray-500 truncate">
                            {d.nome_arquivo}
                            {d.validade && <span className={vencido ? 'text-red-600' : ''}> · validade {dataBR(d.validade)}{vencido ? ' (vencida)' : ''}</span>}
                          </p>
                        </button>
                        <button onClick={() => apagarDoc(d)} className="text-gray-400 hover:text-red-600" aria-label="Apagar documento"><Trash2 size={14} /></button>
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="border-t pt-3 space-y-2">
                <p className="text-sm font-semibold">Adicionar documento</p>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={label}>Tipo</label>
                    <select className={input} value={novoDoc.tipo} onChange={e => setNovoDoc({ ...novoDoc, tipo: e.target.value as TipoDocumento })}>
                      {(Object.keys(TIPOS_DOCUMENTO) as TipoDocumento[]).map(t => <option key={t} value={t}>{TIPOS_DOCUMENTO[t]}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className={label}>Validade (se tiver)</label>
                    <input type="date" className={input} value={novoDoc.validade} onChange={e => setNovoDoc({ ...novoDoc, validade: e.target.value })} />
                  </div>
                  <div className="col-span-2">
                    <label className={label}>Observação (opcional)</label>
                    <input className={input} placeholder="ex.: frente e verso" value={novoDoc.descricao} onChange={e => setNovoDoc({ ...novoDoc, descricao: e.target.value })} />
                  </div>
                  <div className="col-span-2">
                    <label className={label}>Arquivo (foto ou PDF, até 15 MB)</label>
                    <input
                      type="file"
                      accept={MIMES_ACEITOS.join(',')}
                      className="block w-full text-sm"
                      onChange={e => setNovoDoc({ ...novoDoc, arquivo: e.target.files?.[0] ?? null })}
                    />
                  </div>
                </div>
                <button
                  onClick={enviarDoc}
                  disabled={enviando || !novoDoc.arquivo}
                  className="w-full py-2 rounded-lg bg-[#F7941D] text-white font-medium disabled:opacity-50"
                >{enviando ? 'Enviando…' : 'Enviar documento'}</button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ===== MODAL VALE ===== */}
      {modalVale && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-lg">Lançar vale</h3>
              <button onClick={() => setModalVale(null)} aria-label="Fechar"><X size={20} /></button>
            </div>
            <div>
              <label className={label}>Funcionário</label>
              <select className={input} value={modalVale.funcionario_id} onChange={e => setModalVale({ ...modalVale, funcionario_id: e.target.value })}>
                {aPagar.map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className={label}>Valor (R$)</label>
                <input className={input} inputMode="decimal" autoFocus value={modalVale.valor} onChange={e => setModalVale({ ...modalVale, valor: e.target.value })} />
              </div>
              <div>
                <label className={label}>Data</label>
                <input type="date" className={input} value={modalVale.data} onChange={e => setModalVale({ ...modalVale, data: e.target.value })} />
              </div>
            </div>
            <div>
              <label className={label}>Observação (opcional)</label>
              <input className={input} placeholder="ex.: adiantamento, farmácia" value={modalVale.descricao} onChange={e => setModalVale({ ...modalVale, descricao: e.target.value })} />
            </div>
            <button
              onClick={salvarVale}
              disabled={salvando || !modalVale.funcionario_id || !modalVale.valor}
              className="w-full py-2 rounded-lg bg-[#F7941D] text-white font-medium disabled:opacity-50"
            >{salvando ? 'Salvando…' : 'Salvar vale'}</button>
          </div>
        </div>
      )}

      {/* ===== MODAL FALTA ===== */}
      {modalFalta && (() => {
        const f = funcs.find(x => x.id === modalFalta.funcionario_id);
        const prev = f ? descontoFaltas(Number(f.salario_mensal), [{ data: modalFalta.data || hoje, tipo: modalFalta.tipo, desconta_dsr: modalFalta.desconta_dsr }]) : null;
        return (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl w-full max-w-sm p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-lg">Registrar falta</h3>
                <button onClick={() => setModalFalta(null)} aria-label="Fechar"><X size={20} /></button>
              </div>
              <div>
                <label className={label}>Funcionário</label>
                <select className={input} value={modalFalta.funcionario_id} onChange={e => setModalFalta({ ...modalFalta, funcionario_id: e.target.value })}>
                  {aPagar.map(x => <option key={x.id} value={x.id}>{x.nome}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={label}>Dia</label>
                  <input type="date" className={input} value={modalFalta.data} onChange={e => setModalFalta({ ...modalFalta, data: e.target.value })} />
                </div>
                <div>
                  <label className={label}>Tipo</label>
                  <select className={input} value={modalFalta.tipo} onChange={e => setModalFalta({ ...modalFalta, tipo: e.target.value as TipoFalta })}>
                    {(Object.keys(TIPO_FALTA_LABELS) as TipoFalta[]).map(t => <option key={t} value={t}>{TIPO_FALTA_LABELS[t]}</option>)}
                  </select>
                </div>
              </div>
              {modalFalta.tipo !== 'justificada' && (
                <label className="flex items-start gap-2 text-xs text-gray-700 cursor-pointer">
                  <input type="checkbox" className="mt-0.5 accent-[#F7941D]" checked={modalFalta.desconta_dsr}
                    onChange={e => setModalFalta({ ...modalFalta, desconta_dsr: e.target.checked })} />
                  <span>Descontar também o descanso semanal (DSR) da semana. A CLT permite em falta sem justificativa; conta uma vez por semana.</span>
                </label>
              )}
              <div>
                <label className={label}>Observação (opcional)</label>
                <input className={input} placeholder="ex.: não avisou, atestado médico" value={modalFalta.descricao} onChange={e => setModalFalta({ ...modalFalta, descricao: e.target.value })} />
              </div>
              {prev && (
                <p className="text-xs text-gray-600 bg-gray-50 rounded-lg p-2">
                  {modalFalta.tipo === 'justificada'
                    ? 'Falta justificada fica registrada e não desconta do salário.'
                    : <>Desconto de <b>{brl(prev.total)}</b> no próximo pagamento (diária {brl(prev.diaria)} = salário ÷ 30{prev.total_dsr > 0 ? ', mais 1 diária de DSR' : ''}).</>}
                </p>
              )}
              <button
                onClick={salvarFalta}
                disabled={salvando || !modalFalta.funcionario_id || !modalFalta.data}
                className="w-full py-2 rounded-lg bg-red-600 text-white font-medium disabled:opacity-50"
              >{salvando ? 'Salvando…' : 'Salvar falta'}</button>
            </div>
          </div>
        );
      })()}

      {/* ===== MODAL PAGAR ===== */}
      {modalPagar && calculoPagar && (() => {
        const { f, ajuste, valesConsiderados, saldoAnterior, vales, vencidos, juntar, brutoVencidos, bruto, fimPeriodo, faltas, descontar, ficaAberto, liquido, valorPago, diferenca } = calculoPagar;
        return (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl w-full max-w-sm p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-lg">Pagar {f.nome}</h3>
                <button onClick={() => setModalPagar(null)} aria-label="Fechar"><X size={20} /></button>
              </div>
              <p className="text-xs text-gray-500">
                {FREQUENCIA_LABELS[f.frequencia]} · período {dataBR(f.proximo.inicio)} a {dataBR(fimPeriodo)}
              </p>
              {vencidos.length > 0 && (
                <label className="flex items-start gap-2 text-xs text-gray-700 bg-amber-50 border border-amber-200 rounded-lg p-2 cursor-pointer">
                  <input type="checkbox" className="mt-0.5 accent-[#F7941D]" checked={modalPagar.juntar_vencidos}
                    onChange={e => setModalPagar({ ...modalPagar, juntar_vencidos: e.target.checked })} />
                  <span>
                    Juntar {vencidos.length === 1 ? 'o período seguinte, que também já venceu' : `os ${vencidos.length} períodos seguintes, que também já venceram`}: {vencidos.map(p => `${dataBR(p.inicio)} a ${dataBR(p.fim)}`).join(', ')} (+{brl(brutoVencidos)}).
                    Desmarque para pagar só o primeiro período.
                  </span>
                </label>
              )}
              <div className="text-sm space-y-1 bg-gray-50 rounded-lg p-3">
                <div className="flex justify-between"><span>Salário {juntar ? `de ${vencidos.length + 1} períodos` : 'do período'}</span><span>{brl(bruto)}</span></div>
                {saldoAnterior < -0.005 && <div className="flex justify-between text-emerald-700"><span>+ Saldo a receber (pago a menos antes)</span><span>{brl(-saldoAnterior)}</span></div>}
                {faltas.total > 0 && (
                  <div className="flex justify-between text-red-600">
                    <span>− Faltas ({faltas.dias.toLocaleString('pt-BR')} dia{faltas.dias === 1 ? '' : 's'} × {brl(faltas.diaria)}{faltas.semanas_dsr > 0 ? ` + ${faltas.semanas_dsr} DSR` : ''})</span>
                    <span>{brl(faltas.total)}</span>
                  </div>
                )}
                <div className="flex justify-between text-orange-600"><span>− Vales descontados agora</span><span>{brl(descontar)}</span></div>
                {ficaAberto > 0.005 && <div className="flex justify-between text-xs text-gray-500"><span>Fica em aberto pra próxima quinzena</span><span>{brl(ficaAberto)}</span></div>}
                {ajuste !== 0 && <div className="flex justify-between"><span>Ajuste</span><span>{brl(ajuste)}</span></div>}
                <div className="flex justify-between font-bold text-base border-t pt-1"><span>A pagar</span><span>{brl(liquido)}</span></div>
              </div>
              <div>
                <label className={label}>Valor pago (o que saiu de fato)</label>
                <input className={input} inputMode="decimal" placeholder={brl(liquido)} value={modalPagar.valor_pago}
                  onChange={e => setModalPagar({ ...modalPagar, valor_pago: e.target.value })} />
                {diferenca > 0.005 && <p className="text-[11px] text-orange-700 mt-1">Pagou {brl(diferenca)} a mais: vira adiantamento e abate da próxima quinzena.</p>}
                {diferenca < -0.005 && <p className="text-[11px] text-emerald-700 mt-1">Pagou {brl(-diferenca)} a menos: fica como saldo a receber e soma na próxima quinzena.</p>}
              </div>
              {vales > 0.005 && (
                <div>
                  <label className={label}>Descontar dos vales agora (em aberto: {brl(vales)}, {valesConsiderados.length} vale{valesConsiderados.length > 1 ? 's' : ''})</label>
                  <input className={input} inputMode="decimal" placeholder={brl(descontar)} value={modalPagar.descontar}
                    onChange={e => setModalPagar({ ...modalPagar, descontar: e.target.value })} />
                  <p className="text-[11px] text-gray-500 mt-1">Em branco desconta tudo, ou só até zerar o líquido quando os vales passam do salário. O resto continua em aberto.</p>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={label}>Ajuste (+/−)</label>
                  <input className={input} inputMode="decimal" placeholder="ex.: +100 hora extra" value={modalPagar.ajuste} onChange={e => setModalPagar({ ...modalPagar, ajuste: e.target.value })} />
                </div>
                <div>
                  <label className={label}>Pago em</label>
                  <input type="date" className={input} value={modalPagar.pago_em} onChange={e => setModalPagar({ ...modalPagar, pago_em: e.target.value })} />
                </div>
              </div>
              <div>
                <label className={label}>Observação (opcional)</label>
                <input className={input} placeholder="ex.: hora extra, bônus" value={modalPagar.observacoes} onChange={e => setModalPagar({ ...modalPagar, observacoes: e.target.value })} />
              </div>
              <button
                onClick={confirmarPagamento}
                disabled={salvando}
                className="w-full py-2 rounded-lg bg-green-600 text-white font-medium disabled:opacity-50"
              >{salvando ? 'Salvando…' : `Confirmar pagamento de ${brl(liquido)}`}</button>
            </div>
          </div>
        );
      })()}

      {/* ===== MODAL FUNCIONARIO ===== */}
      {modalFunc && (() => {
        const form = modalFunc.form;
        const set = (patch: Partial<typeof FORM_VAZIO>) => setModalFunc({ ...modalFunc, form: { ...form, ...patch } });
        const sal = Number(String(form.salario_mensal).replace(',', '.')) || 0;
        return (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-2xl w-full max-w-md p-5 space-y-3 my-8">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-lg">{modalFunc.id ? 'Editar funcionário' : 'Novo funcionário'}</h3>
                <button onClick={() => setModalFunc(null)} aria-label="Fechar"><X size={20} /></button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="col-span-2">
                  <label className={label}>Nome</label>
                  <input className={input} value={form.nome} onChange={e => set({ nome: e.target.value })} />
                </div>
                <div>
                  <label className={label}>Função</label>
                  <input className={input} placeholder="ex.: motorista" value={form.funcao} onChange={e => set({ funcao: e.target.value })} />
                </div>
                <div>
                  <label className={label}>Telefone</label>
                  <input className={input} inputMode="tel" value={form.telefone} onChange={e => set({ telefone: e.target.value })} />
                </div>
                <div>
                  <label className={label}>Data de admissão</label>
                  <input type="date" className={input} value={form.data_admissao} onChange={e => set({ data_admissao: e.target.value })} />
                </div>
                <div>
                  <label className={label}>Salário mensal (R$)</label>
                  <input className={input} inputMode="decimal" value={form.salario_mensal} onChange={e => set({ salario_mensal: e.target.value })} />
                </div>
                <div className="col-span-2">
                  <label className={label}>Recebe</label>
                  <select className={input} value={form.frequencia} onChange={e => set({ frequencia: e.target.value as Frequencia })}>
                    {(Object.keys(FREQUENCIA_LABELS) as Frequencia[]).map(k => <option key={k} value={k}>{FREQUENCIA_LABELS[k]}</option>)}
                  </select>
                  {sal > 0 && (
                    <p className="text-xs text-gray-500 mt-1">
                      Recebe {brl(valorPeriodo(form.frequencia, sal))} por {form.frequencia === 'semanal' ? 'semana' : form.frequencia === 'quinzenal' ? 'quinzena' : 'mês'} (antes dos vales).
                    </p>
                  )}
                </div>
                <div className="col-span-2">
                  <label className={label}>Controlar pagamentos a partir de</label>
                  <input type="date" className={input} value={form.controle_desde} onChange={e => set({ controle_desde: e.target.value })} />
                  <p className="text-xs text-gray-500 mt-1">O primeiro pagamento que aparece é o primeiro com dia de pagar a partir desta data.</p>
                </div>
                <div className="col-span-2">
                  <label className={label}>Férias e 13º contam desde (opcional)</label>
                  <input type="date" className={input} value={form.direitos_desde} onChange={e => set({ direitos_desde: e.target.value })} />
                  <p className="text-xs text-gray-500 mt-1">Use quando os direitos já foram acertados depois da admissão. Vazio = conta da admissão.</p>
                </div>
                <label className="col-span-2 flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={form.registrado} onChange={e => set({ registrado: e.target.checked })} />
                  Registrado em carteira (CLT)
                </label>
                <div className="col-span-2">
                  <label className={label}>Observações</label>
                  <input className={input} value={form.observacoes} onChange={e => set({ observacoes: e.target.value })} />
                </div>
                {modalFunc.id && (
                  <div className="col-span-2 border-t pt-3 space-y-2">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={!form.ativo}
                        onChange={e => set({ ativo: !e.target.checked, data_desligamento: e.target.checked ? (form.data_desligamento || hoje) : '' })}
                      />
                      Desligado
                    </label>
                    {!form.ativo && (
                      <div>
                        <label className={label}>Data de desligamento</label>
                        <input type="date" className={input} value={form.data_desligamento} onChange={e => set({ data_desligamento: e.target.value })} />
                      </div>
                    )}
                  </div>
                )}
              </div>
              <button
                onClick={salvarFunc}
                disabled={salvando || !form.nome.trim() || !form.data_admissao || !sal}
                className="w-full py-2 rounded-lg bg-[#F7941D] text-white font-medium disabled:opacity-50"
              >{salvando ? 'Salvando…' : 'Salvar'}</button>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
