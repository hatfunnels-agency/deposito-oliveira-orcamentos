'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { RefreshCw, TriangleAlert, Info } from 'lucide-react';
import type { Alerta, FunilWhatsApp, OperacaoDia, Panorama as PanoramaDados, SaldoConta } from '@/lib/financeiro/tipos';
import { apiFinanceiro } from '@/lib/financeiro/cliente-api';
import { brl, dataBR, dataCurta, hojeBRT, pct, rotuloMes } from '@/lib/financeiro/formato';
import { FluxoCaixa30d } from './Graficos';
import IndicadoresMeta from './IndicadoresMeta';
import {
  Aviso, BotaoPrimario, BotaoSecundario, Campo, CampoMoeda, Carregando, Cartao, Erro, Estatistica, INPUT, LinhaValor,
  LinkSecao, Modal, Selo,
} from './Comuns';

// Primeira tela do Roger de manha (antigo Panorama): a meta do mes, a
// operacao do dia (vendas, WhatsApp, entregas, orcamentos, estoque) e o
// dinheiro. A rotina de extrato e conciliacao saiu daqui: quem cuida sao os
// assistentes, e o que travar aparece em Alertas. Numero de fonte parcial
// sempre vem com selo — nunca um valor "limpo" que pareca conferido.

export default function Painel() {
  const [dados, setDados] = useState<PanoramaDados | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [informando, setInformando] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      setDados(await apiFinanceiro<PanoramaDados>('/api/financeiro/panorama'));
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao carregar o painel');
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  if (carregando && !dados) return <Carregando texto="Montando o painel…" />;
  if (erro && !dados) return <Erro mensagem={erro} onTentar={carregar} />;
  if (!dados) return null;

  const { a_receber, a_pagar, mes } = dados;
  const contasBanco = dados.contas.filter(c => c.tipo === 'banco' || c.tipo === 'adquirente');

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h2 className="text-lg font-bold text-gray-800">Painel</h2>
          <p className="text-xs text-gray-500">{dataBR(dados.hoje)}</p>
        </div>
        <button type="button" onClick={carregar} className="inline-flex items-center gap-1 text-xs text-[#C96F00] hover:underline min-h-[40px] px-2">
          <RefreshCw className={`w-3.5 h-3.5 ${carregando ? 'animate-spin' : ''}`} /> Atualizar
        </button>
      </div>

      {erro && <Erro mensagem={erro} onTentar={carregar} />}

      {dados.indicadores && <IndicadoresMeta ind={dados.indicadores} onSalvo={carregar} />}

      {dados.operacao
        ? <Operacao op={dados.operacao} />
        : <Aviso tom="alerta">Não consegui ler a operação do dia (vendas, WhatsApp, entregas). O resto do painel segue valendo.</Aviso>}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Em conta */}
        <Cartao titulo="Em conta" descricao="Saldo informado ou do extrato + o que o sistema sabe que entrou e saiu desde então."
          acao={<BotaoSecundario onClick={() => setInformando(true)} className="min-h-[40px]">Informar saldo</BotaoSecundario>}>
          <div className="divide-y divide-gray-100">
            {dados.contas.map(c => <LinhaConta key={c.conta_id} c={c} />)}
          </div>
          <LinhaValor destaque rotulo="Total disponível"
            valor={dados.total_disponivel === null ? 'informe os saldos' : brl(dados.total_disponivel)}
            selo={dados.total_disponivel !== null && contasBanco.some(c => (c.defasagem_dias ?? 0) > 0) ? <Selo tom="amarelo">estimado</Selo> : undefined} />
          {dados.fatura_cartao_aberta > 0 && (
            <p className="text-xs text-gray-500 mt-1">Fatura do cartão em aberto: {brl(dados.fatura_cartao_aberta)} (não entra no disponível).</p>
          )}
        </Cartao>

        {/* A receber */}
        <Cartao titulo="A receber" acao={<LinkSecao secao="receber" className="text-xs">ver clientes →</LinkSecao>}>
          <LinhaValor rotulo="Em aberto" valor={brl(a_receber.total)} />
          <LinhaValor rotulo="Vencido" valor={brl(a_receber.vencido)} tom={a_receber.vencido > 0 ? 'vermelho' : undefined} />
          <LinhaValor rotulo="Entregue e não pago" valor={brl(a_receber.entregue_nao_pago)} tom={a_receber.entregue_nao_pago > 0 ? 'vermelho' : undefined} />
          <p className="text-xs text-gray-500 mt-1">{a_receber.qtd} pedido(s) · {a_receber.qtd_clientes} cliente(s)</p>
        </Cartao>

        {/* A pagar */}
        <Cartao titulo="A pagar" acao={<LinkSecao secao="pagar" className="text-xs">ver contas →</LinkSecao>}>
          <LinhaValor rotulo={`Atrasado (${a_pagar.qtd_atrasadas})`} valor={brl(a_pagar.atrasado)} tom={a_pagar.atrasado > 0 ? 'vermelho' : 'cinza'} />
          <LinhaValor rotulo={`Hoje (${a_pagar.qtd_hoje})`} valor={brl(a_pagar.hoje)} />
          <LinhaValor rotulo="Próximos 7 dias" valor={brl(a_pagar.proximos_7d)} />
          <LinhaValor rotulo="Próximos 30 dias" valor={brl(a_pagar.proximos_30d)} />
          {a_pagar.folha_proxima && (
            <LinhaValor rotulo={`Folha em ${dataCurta(a_pagar.folha_proxima.data)}`} valor={brl(a_pagar.folha_proxima.valor)} selo={<Selo tom="cinza">previsto</Selo>} />
          )}
          {a_pagar.a_confirmar > 0 && (
            <p className="text-xs text-amber-800 mt-1">{a_pagar.a_confirmar} conta(s) retroativa(s) a confirmar ficam fora do atrasado.</p>
          )}
        </Cartao>

        {/* Mes */}
        <Cartao titulo={`Mês · ${rotuloMes(mes.mes)}`} acao={<LinkSecao secao="fechamento" className="text-xs">fechamento →</LinkSecao>}>
          <LinhaValor rotulo="Faturamento" valor={brl(mes.faturamento)} />
          <LinhaValor rotulo="Lucro bruto" valor={`${brl(mes.lucro_bruto)}${mes.margem_pct !== null ? ` (${pct(mes.margem_pct)})` : ''}`} />
          <LinhaValor rotulo="Despesas realizadas" valor={brl(-mes.despesas_realizadas)} tom="vermelho" />
          <LinhaValor destaque rotulo="Resultado parcial" valor={brl(mes.resultado_parcial)} tom={mes.resultado_parcial < 0 ? 'vermelho' : 'verde'} selo={<Selo tom="amarelo">parcial</Selo>} />
          <LinhaValor rotulo="Projeção de faturamento" valor={brl(mes.projecao_faturamento)}
            selo={<Selo tom="cinza" titulo={`${mes.dias_uteis_passados} de ${mes.dias_uteis_total} dias úteis`}>ritmo atual</Selo>} />
        </Cartao>

      </div>

      {/* Alertas */}
      <Cartao titulo="Alertas" descricao={dados.alertas.length === 0 ? 'Nada pendente.' : undefined}>
        {dados.alertas.length > 0 && (
          <ul className="space-y-1.5">
            {dados.alertas.map((a, i) => <LinhaAlerta key={`${a.secao}-${i}`} a={a} />)}
          </ul>
        )}
      </Cartao>

      <Cartao>
        <FluxoCaixa30d dias={dados.fluxo_30d} entradasAtrasadas={dados.entradas_atrasadas} />
      </Cartao>

      {informando && (
        <ModalInformarSaldo contas={dados.contas.filter(c => c.tipo === 'banco' || c.tipo === 'adquirente' || c.tipo === 'carteira')} onFechar={() => setInformando(false)}
          onSalvo={() => { setInformando(false); carregar(); }} />
      )}
    </div>
  );
}

// Operacao do dia: o que move o negocio alem do dinheiro em conta.
function Operacao({ op }: { op: OperacaoDia }) {
  const { vendas, whatsapp, entregas, orcamentos, estoque } = op;
  const ticket = vendas.pedidos_hoje > 0 ? vendas.hoje / vendas.pedidos_hoje : null;
  return (
    <section>
      <h3 className="text-sm font-semibold text-gray-700 mb-2">Operação hoje</h3>
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <Estatistica rotulo="Vendas hoje" valor={brl(vendas.hoje)}
          detalhe={<>{vendas.pedidos_hoje} pedido(s){ticket !== null && ` · ticket ${brl(ticket)}`} · ontem {brl(vendas.ontem)} · <LinkSecao secao="vendas">ver vendas</LinkSecao></>} />
        <Estatistica rotulo="Contatos no WhatsApp" valor={whatsapp.hoje.contatos}
          detalhe={`pessoas que mandaram mensagem hoje · ontem ${whatsapp.ontem} · ${whatsapp.semana.contatos} em 7 dias`} />
        <Estatistica rotulo="Entregas feitas hoje" valor={entregas.feitas_hoje}
          tom={entregas.atrasadas > 0 ? 'vermelho' : 'neutro'}
          detalhe={`${entregas.para_hoje} ainda para hoje · ${entregas.atrasadas} atrasada(s) · ${entregas.amanha} para amanhã · ${entregas.feitas_semana} em 7 dias`} />
        <Estatistica rotulo="Orçamentos em aberto (7 dias)" valor={orcamentos.abertos_7d}
          detalhe={`${brl(orcamentos.valor_abertos_7d)} esperando resposta · ${orcamentos.criados_hoje} de hoje`} />
        <Estatistica rotulo="Estoque zerado" valor={`${estoque.zerados} de ${estoque.estocaveis}`}
          tom={estoque.zerados > 0 ? 'amarelo' : 'verde'}
          detalhe={<>produtos de estoque com saldo zero no sistema · <LinkSecao secao="estoque">ver estoque</LinkSecao>{entregas.sem_data > 0 && ` · ${entregas.sem_data} entrega(s) sem data`}</>} />
      </div>
      <Cartao className="mt-3" titulo="Funil do WhatsApp" descricao="De quem mandou mensagem, quantos fizeram orçamento e quantos compraram no mesmo período (pelo telefone do cadastro).">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Funil titulo="Hoje" f={whatsapp.hoje} />
          <Funil titulo="Últimos 7 dias" f={whatsapp.semana} />
        </div>
      </Cartao>
    </section>
  );
}

function Funil({ titulo, f }: { titulo: string; f: FunilWhatsApp }) {
  const de = (n: number) => f.contatos > 0 ? ` (${pct((n / f.contatos) * 100, 0)})` : '';
  return (
    <div>
      <p className="text-xs font-medium text-gray-500 mb-1">{titulo}</p>
      <LinhaValor rotulo="Entraram em contato" valor={f.contatos} />
      <LinhaValor rotulo="Fizeram orçamento" valor={`${f.orcaram}${de(f.orcaram)}`} />
      <LinhaValor rotulo="Compraram" valor={`${f.compraram}${de(f.compraram)}`} tom={f.compraram > 0 ? 'verde' : undefined} />
    </div>
  );
}

function LinhaConta({ c }: { c: SaldoConta }) {
  const semBase = c.saldo_estimado === null;
  const defasada = (c.defasagem_dias ?? 0) > 0;
  let detalhe = '';
  if (c.tipo === 'cartao_credito') detalhe = c.fatura_aberta > 0 ? `fatura aberta ${brl(c.fatura_aberta)}` : 'sem compras em aberto';
  else if (c.tipo === 'caixa') detalhe = c.data_base ? `contado ${dataCurta(c.data_base)} + lançamentos` : 'soma dos lançamentos';
  else if (c.tipo === 'carteira') detalhe = `${c.data_base ? `informado ${dataCurta(c.data_base)} + vendas depois · ` : ''}crédito só para cimento · fora do total`;
  else if (semBase) detalhe = 'nenhum saldo informado';
  else detalhe = `${c.origem === 'extrato' ? 'extrato' : c.origem === 'conector' ? 'banco' : 'informado'} ${dataCurta(c.data_base)}${defasada ? ' · ≈ estimado hoje' : ''}`;
  const ajustes = c.pagos_apos_base + c.folha_apos_base;
  return (
    <div className="flex items-center justify-between gap-3 py-2 text-sm">
      <div className="min-w-0">
        <p className="text-gray-800 truncate">{c.nome}</p>
        <p className="text-[11px] text-gray-500">
          {detalhe}
          {ajustes > 0 && ` · −${brl(ajustes)} pagos sem extrato`}
        </p>
      </div>
      <div className="text-right shrink-0">
        {semBase && c.tipo !== 'cartao_credito' && c.tipo !== 'carteira'
          ? <span className="text-xs text-amber-700">informe o saldo</span>
          : <span className={`tabular-nums font-semibold ${(c.saldo_estimado ?? 0) < 0 ? 'text-red-700' : 'text-gray-900'}`}>{brl(c.saldo_estimado ?? 0)}</span>}
        {defasada && !semBase && c.tipo !== 'caixa' && <div><Selo tom="amarelo">estimado</Selo></div>}
      </div>
    </div>
  );
}

function LinhaAlerta({ a }: { a: Alerta }) {
  const cor = a.nivel === 'alto' ? 'bg-red-50 border-red-200 text-red-800' : a.nivel === 'medio' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-gray-50 border-gray-200 text-gray-700';
  const Icone = a.nivel === 'baixo' ? Info : TriangleAlert;
  return (
    <li>
      <LinkSecao secao={a.secao} className={`flex items-start gap-2 text-sm border rounded-lg px-3 py-2 hover:no-underline hover:brightness-95 ${cor} !text-inherit`}>
        <Icone className="w-4 h-4 mt-0.5 shrink-0" />
        <span className="flex-1">{a.texto}</span>
      </LinkSecao>
    </li>
  );
}

// Um numero por dia quando nao ha extrato: vira a base de "Em conta".
function ModalInformarSaldo({ contas, onFechar, onSalvo }: { contas: SaldoConta[]; onFechar: () => void; onSalvo: () => void }) {
  const [contaId, setContaId] = useState(contas[0]?.conta_id ?? '');
  const [data, setData] = useState(hojeBRT());
  const [saldo, setSaldo] = useState<number | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const salvar = async () => {
    if (!contaId) { setErro('Escolha a conta.'); return; }
    if (saldo === null) { setErro('Informe o saldo.'); return; }
    setSalvando(true);
    setErro(null);
    try {
      await apiFinanceiro('/api/financeiro/saldos', { method: 'POST', body: JSON.stringify({ conta_id: contaId, data, saldo }) });
      onSalvo();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao salvar o saldo');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Modal titulo="Informar saldo" onFechar={onFechar}
      rodape={<>
        <BotaoSecundario onClick={onFechar}>Cancelar</BotaoSecundario>
        <BotaoPrimario onClick={salvar} carregando={salvando}>Salvar saldo</BotaoPrimario>
      </>}>
      <p className="text-xs text-gray-500">O saldo que aparece no app do banco agora. Quando o extrato for importado, ele substitui este número.</p>
      <Campo rotulo="Conta">
        <select value={contaId} onChange={e => setContaId(e.target.value)} className={INPUT}>
          {contas.length === 0 && <option value="">Nenhuma conta de banco</option>}
          {contas.map(c => <option key={c.conta_id} value={c.conta_id}>{c.nome}</option>)}
        </select>
      </Campo>
      <Campo rotulo="Data">
        <input type="date" value={data} max={hojeBRT()} onChange={e => e.target.value && setData(e.target.value)} className={INPUT} />
      </Campo>
      <Campo rotulo="Saldo">
        <CampoMoeda value={saldo} onChange={setSaldo} autoFocus />
      </Campo>
      {erro && <Aviso tom="erro">{erro}</Aviso>}
    </Modal>
  );
}
