// Calculo da folha: periodos de pagamento, valor por periodo e encargos.
//
// Funcoes puras sobre datas 'YYYY-MM-DD' (sem fuso: tudo em UTC por
// dentro, so pra aritmetica de dias). Usado pela API e pela tela.

export type Frequencia = 'semanal' | 'quinzenal' | 'mensal';

export const FREQUENCIA_LABELS: Record<Frequencia, string> = {
  semanal: 'Semanal (sábado)',
  quinzenal: 'Quinzenal (dias 15 e 30)',
  mensal: 'Mensal (dia 5)',
};

/** Quantos periodos seguidos podem ir num pagamento so (acerto de atrasados). */
export const MAX_PERIODOS_POR_PAGAMENTO = 12;

export interface Periodo {
  inicio: string;     // primeiro dia trabalhado do periodo
  fim: string;        // ultimo dia trabalhado do periodo
  pagamento: string;  // dia de pagar
}

const toDate = (s: string) => new Date(`${s}T00:00:00Z`);
const toStr = (d: Date) => d.toISOString().slice(0, 10);
const ymd = (y: number, m: number, d: number) => toStr(new Date(Date.UTC(y, m, d)));

export const somarDias = (s: string, n: number) => {
  const d = toDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return toStr(d);
};

export const diasEntre = (a: string, b: string) =>
  Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86400000);

/** Hoje no fuso de Sao Paulo (o servidor da Vercel roda em UTC). */
export const hojeSP = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

/**
 * Periodo que contem a data `s`.
 *   semanal   -> domingo a sabado, paga no proprio sabado
 *   quinzenal -> 1 a 15 paga dia 15; 16 ao fim do mes paga dia 30 (ou o
 *                ultimo dia, em fevereiro). Mudou em 29/10/2026: antes pagava
 *                dia 20 e dia 5 do mes seguinte.
 *   mensal    -> mes inteiro, paga dia 5 do mes seguinte
 */
export function periodoContendo(freq: Frequencia, s: string): Periodo {
  const d = toDate(s);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  if (freq === 'semanal') {
    const inicio = somarDias(s, -d.getUTCDay());
    const fim = somarDias(inicio, 6);
    return { inicio, fim, pagamento: fim };
  }
  if (freq === 'quinzenal') {
    if (d.getUTCDate() <= 15) {
      return { inicio: ymd(y, m, 1), fim: ymd(y, m, 15), pagamento: ymd(y, m, 15) };
    }
    const ultimoDia = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return { inicio: ymd(y, m, 16), fim: ymd(y, m + 1, 0), pagamento: ymd(y, m, Math.min(30, ultimoDia)) };
  }
  return { inicio: ymd(y, m, 1), fim: ymd(y, m + 1, 0), pagamento: ymd(y, m + 1, 5) };
}

/**
 * Periodos seguintes ao `primeiro` cujo dia de pagar ja chegou em `pagoEm`
 * (sem contar o proprio `primeiro`). E o que pode ir junto num unico
 * pagamento quando a pessoa esta com mais de um periodo atrasado — caso
 * da virada pra quinzenal em out/2026, em que o mes inteiro foi acertado
 * de uma vez no dia 30.
 */
export function periodosSeguintesVencidos(f: FuncionarioBase, primeiro: Periodo, pagoEm: string): Periodo[] {
  const lista: Periodo[] = [];
  let p = periodoContendo(f.frequencia, somarDias(primeiro.fim, 1));
  while (p.pagamento <= pagoEm && lista.length < MAX_PERIODOS_POR_PAGAMENTO - 1) {
    if (f.data_desligamento && p.inicio > f.data_desligamento) break;
    lista.push(p);
    p = periodoContendo(f.frequencia, somarDias(p.fim, 1));
  }
  return lista;
}

/** Valor cheio de um periodo a partir do salario mensal. */
export function valorPeriodo(freq: Frequencia, salarioMensal: number) {
  // mensal x 12 / 52: no ano fecha exato com 12 salarios.
  // (mensal / 4 daria 52 x 1/4 = 13 salarios por ano.)
  const v = freq === 'semanal' ? (salarioMensal * 12) / 52
    : freq === 'quinzenal' ? salarioMensal / 2
    : salarioMensal;
  return Math.round(v * 100) / 100;
}

export interface FuncionarioBase {
  frequencia: Frequencia;
  salario_mensal: number;
  data_admissao: string;
  data_desligamento: string | null;
  controle_desde: string;
}

/**
 * Proximo periodo a pagar.
 * Com historico: o periodo seguinte ao ultimo pago.
 * Sem historico: o primeiro cujo dia de pagar cai a partir de
 * `controle_desde` (e que tenha pelo menos um dia apos a admissao).
 */
export function proximoPeriodo(f: FuncionarioBase, ultimoFimPago: string | null): Periodo {
  if (ultimoFimPago) return periodoContendo(f.frequencia, somarDias(ultimoFimPago, 1));
  let p = periodoContendo(f.frequencia, somarDias(f.controle_desde, -40));
  while (p.pagamento < f.controle_desde || p.fim < f.data_admissao) {
    p = periodoContendo(f.frequencia, somarDias(p.fim, 1));
  }
  return p;
}

/**
 * Bruto do periodo, proporcional se a pessoa entrou ou saiu no meio.
 * Proporcao por dias corridos do periodo.
 */
export function brutoDoPeriodo(f: FuncionarioBase, p: Periodo) {
  const cheio = valorPeriodo(f.frequencia, f.salario_mensal);
  const ini = f.data_admissao > p.inicio ? f.data_admissao : p.inicio;
  const fim = f.data_desligamento && f.data_desligamento < p.fim ? f.data_desligamento : p.fim;
  if (ini === p.inicio && fim === p.fim) return { valor: cheio, proporcional: false, dias: 0, diasPeriodo: 0 };
  const diasPeriodo = diasEntre(p.inicio, p.fim) + 1;
  const dias = Math.max(0, diasEntre(ini, fim) + 1);
  return {
    valor: Math.round((cheio * dias / diasPeriodo) * 100) / 100,
    proporcional: true,
    dias,
    diasPeriodo,
  };
}

/**
 * Custo mensal estimado se a pessoa for registrada (CLT), empresa no
 * Simples Nacional, Anexo I (comercio): o INSS patronal (CPP) ja esta
 * dentro do DAS, entao o custo extra e FGTS + provisao de 13o e ferias.
 * E estimativa — o valor exato vem da contabilidade.
 */
export function encargosMensais(salarioMensal: number) {
  const r = (v: number) => Math.round(v * 100) / 100;
  const fgts = salarioMensal * 0.08;
  const decimoTerceiro = salarioMensal / 12;
  const ferias = (salarioMensal / 12) * (4 / 3); // ferias + 1/3
  const fgtsProvisoes = (decimoTerceiro + ferias) * 0.08;
  const total = salarioMensal + fgts + decimoTerceiro + ferias + fgtsProvisoes;
  return {
    salario: r(salarioMensal),
    fgts: r(fgts),
    decimo_terceiro: r(decimoTerceiro),
    ferias: r(ferias),
    fgts_provisoes: r(fgtsProvisoes),
    custo_total: r(total),
    acrescimo_pct: salarioMensal > 0 ? r(((total / salarioMensal) - 1) * 100) : 0,
  };
}

/** Tempo de casa e proximo aniversario de admissao (vencimento do periodo aquisitivo de ferias). */
export function tempoDeCasa(admissao: string, hoje: string) {
  const a = toDate(admissao);
  const h = toDate(hoje);
  let meses = (h.getUTCFullYear() - a.getUTCFullYear()) * 12 + (h.getUTCMonth() - a.getUTCMonth());
  if (h.getUTCDate() < a.getUTCDate()) meses -= 1;
  meses = Math.max(0, meses);
  const anos = Math.floor(meses / 12);
  let prox = ymd(a.getUTCFullYear() + anos + 1, a.getUTCMonth(), a.getUTCDate());
  if (prox <= hoje) prox = ymd(a.getUTCFullYear() + anos + 2, a.getUTCMonth(), a.getUTCDate());
  return { anos, meses: meses % 12, total_meses: meses, proximo_aniversario: prox };
}

const FREQUENCIAS: Frequencia[] = ['semanal', 'quinzenal', 'mensal'];

/** Valida e normaliza o corpo de criar/editar. Retorna string = erro. */
export function camposFuncionario(body: Record<string, unknown>, parcial: boolean) {
  const out: Record<string, unknown> = {};
  const data = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

  if ('nome' in body || !parcial) {
    const nome = String(body.nome ?? '').trim();
    if (!nome) return 'Informe o nome.';
    out.nome = nome;
  }
  if ('frequencia' in body || !parcial) {
    if (!FREQUENCIAS.includes(body.frequencia as Frequencia)) return 'Forma de pagamento inválida.';
    out.frequencia = body.frequencia;
  }
  if ('salario_mensal' in body || !parcial) {
    const s = Number(body.salario_mensal);
    if (!Number.isFinite(s) || s < 0) return 'Salário inválido.';
    out.salario_mensal = s;
  }
  if ('data_admissao' in body || !parcial) {
    if (!data(body.data_admissao)) return 'Data de admissão inválida.';
    out.data_admissao = body.data_admissao;
  }
  if ('data_desligamento' in body) {
    if (body.data_desligamento && !data(body.data_desligamento)) return 'Data de desligamento inválida.';
    out.data_desligamento = body.data_desligamento || null;
  }
  if ('direitos_desde' in body) {
    if (body.direitos_desde && !data(body.direitos_desde)) return 'Data dos direitos inválida.';
    out.direitos_desde = body.direitos_desde || null;
  }
  if ('controle_desde' in body) {
    if (!data(body.controle_desde)) return 'Data de início do controle inválida.';
    out.controle_desde = body.controle_desde;
  }
  for (const k of ['funcao', 'telefone', 'observacoes'] as const) {
    if (k in body) out[k] = String(body[k] ?? '').trim() || null;
  }
  for (const k of ['ativo', 'registrado'] as const) {
    if (k in body) out[k] = Boolean(body[k]);
  }
  return out;
}

// ---------- faltas ----------

export type TipoFalta = 'falta' | 'meio_periodo' | 'justificada';

export const TIPO_FALTA_LABELS: Record<TipoFalta, string> = {
  falta: 'Falta (dia inteiro)',
  meio_periodo: 'Meio período',
  justificada: 'Justificada (atestado/abonada)',
};

export interface FaltaBase {
  id?: string;
  data: string;
  tipo: TipoFalta;
  desconta_dsr: boolean;
}

/** Diaria = salario mensal / 30 (mes comercial, como a CLT). */
export const diaria = (salarioMensal: number) => Math.round((salarioMensal / 30) * 100) / 100;

/**
 * Desconto das faltas: 1 diaria por falta, meia por meio periodo, nada
 * para justificada. Falta injustificada com `desconta_dsr` tira tambem o
 * descanso semanal remunerado da semana (domingo a sabado): +1 diaria por
 * semana, lancada na primeira falta daquela semana.
 */
export function descontoFaltas(salarioMensal: number, faltas: FaltaBase[]) {
  const d = diaria(salarioMensal);
  const r = (v: number) => Math.round(v * 100) / 100;
  const ordenadas = [...faltas].sort((a, b) => a.data.localeCompare(b.data));
  const semanasComDsr = new Set<string>();
  let dias = 0;
  const itens = ordenadas.map(f => {
    const valor = f.tipo === 'falta' ? d : f.tipo === 'meio_periodo' ? r(d / 2) : 0;
    dias += f.tipo === 'falta' ? 1 : f.tipo === 'meio_periodo' ? 0.5 : 0;
    let dsr = 0;
    if (f.tipo !== 'justificada' && f.desconta_dsr) {
      const semana = somarDias(f.data, -toDate(f.data).getUTCDay());
      if (!semanasComDsr.has(semana)) {
        semanasComDsr.add(semana);
        dsr = d;
      }
    }
    return { ...f, valor_desconto: valor, dsr_desconto: dsr };
  });
  const totalDias = r(itens.reduce((a, i) => a + i.valor_desconto, 0));
  const totalDsr = r(itens.reduce((a, i) => a + i.dsr_desconto, 0));
  return { diaria: d, itens, dias, semanas_dsr: semanasComDsr.size, total_dias: totalDias, total_dsr: totalDsr, total: r(totalDias + totalDsr) };
}

const UNIDADES = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const DEZENAS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const CENTENAS = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];

function extensoAte999(n: number): string {
  if (n === 0) return '';
  if (n === 100) return 'cem';
  const c = Math.floor(n / 100), resto = n % 100;
  const partes: string[] = [];
  if (c) partes.push(CENTENAS[c]);
  if (resto < 20) { if (resto) partes.push(UNIDADES[resto]); }
  else {
    const dz = Math.floor(resto / 10), u = resto % 10;
    partes.push(u ? `${DEZENAS[dz]} e ${UNIDADES[u]}` : DEZENAS[dz]);
  }
  return partes.join(' e ');
}

/** Valor em reais por extenso (para o recibo). Ex.: 1040.5 -> "mil e quarenta reais e cinquenta centavos". */
export function valorPorExtenso(valor: number): string {
  const centavosTotal = Math.round(Math.abs(valor) * 100);
  const reais = Math.floor(centavosTotal / 100);
  const centavos = centavosTotal % 100;
  const milhares = Math.floor(reais / 1000), resto = reais % 1000;
  let txtReais = '';
  if (milhares) txtReais = milhares === 1 ? 'mil' : `${extensoAte999(milhares)} mil`;
  if (resto) txtReais += (txtReais ? (resto < 100 || resto % 100 === 0 ? ' e ' : ' ') : '') + extensoAte999(resto);
  const partes: string[] = [];
  if (reais) partes.push(`${txtReais} ${reais === 1 ? 'real' : 'reais'}`);
  if (centavos) partes.push(`${extensoAte999(centavos)} ${centavos === 1 ? 'centavo' : 'centavos'}`);
  return partes.join(' e ') || 'zero reais';
}
