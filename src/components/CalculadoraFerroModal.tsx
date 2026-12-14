'use client';
import { useState } from 'react';
import {
  type Espacamento, type Medida, type Barras,
  ESPACAMENTO_M, ESPACAMENTO_ACRESCIMO, precoBaseTier, precoFerragemPorMetro,
  descontoVolume, proximoDegrau,
} from '@/lib/ferragem-preco';
import {
  SAPATA_PADRAO, SAPATA_TAMANHOS, CUSTO_FERRO_10MM_POR_METRO, TABELA_SAPATA_FALLBACK,
  metrosSapata, precoSapata,
} from '@/lib/sapata';

export interface DetalheFerro {
  tipo_ferro: string;
  metros: number;
}

interface ItemAvulso {
  nome: string;
  quantidade: number;
  preco: number;
  preco_custo: number;
  especificacoes?: string;
  unidade?: string;
  detalhamento_ferro?: DetalheFerro[];
}

interface Props {
  onAdicionarItens: (itens: ItemAvulso[]) => void;
  onClose: () => void;
  // Metros de ferragem que ja estao no pedido em construcao. O degrau por
  // volume olha o pedido inteiro (ja adicionado + esta linha).
  metrosJaNoPedido?: number;
  // [lado em cm, preco] das sapatas padrao do catalogo (3 ferros, 30cm).
  tabelaSapata?: Array<[number, number]>;
}

// Tabela de preco, espacamento e degrau por volume: src/lib/ferragem-preco.ts
// (compartilhado com o OrcamentoApp, que reprecifica as linhas ja no pedido).

// Constantes de custo do fornecedor (CMV). Nota: `estribo_4mm_por_metro`
// e nome legado da constante; o estribo real e ferro 4,2mm (convencao do
// schema ferragem_consumo usa 'ferro_4_2mm_estribo').
const FERRO_CUSTO = {
  barra_10mm_por_metro: 3.045,    // R$36,54 / 12m
  estribo_4mm_por_metro: 0.745,   // R$8,94 / 12m (ferro 4,2mm)
  comprimento_estribo: {
    '9x15': 0.58,   // 2*(0.09+0.15)+0.10
    '9x20': 0.68,   // 2*(0.09+0.20)+0.10
    'especial': 0.68,
  } as Record<string, number>,
};

function calcularCustoPorMetro(barras: number, medida: string, espacamentoM: number): number {
  const custoBarras = barras * FERRO_CUSTO.barra_10mm_por_metro;
  const estriboPorMetro = 1 / espacamentoM;
  const compEstribo = FERRO_CUSTO.comprimento_estribo[medida] ?? 0.68;
  const custoEstribos = estriboPorMetro * compEstribo * FERRO_CUSTO.estribo_4mm_por_metro;
  return custoBarras + custoEstribos;
}

type TipoElemento = 'coluna' | 'viga' | 'sapata' | 'cinta' | 'outro';
const TIPO_LABELS: Record<TipoElemento, string> = {
  coluna: 'Coluna',
  viga: 'Viga',
  sapata: 'Sapata',
  cinta: 'Cinta',
  outro: 'Outro',
};

export default function CalculadoraFerroModal({ onAdicionarItens, onClose, metrosJaNoPedido = 0, tabelaSapata = TABELA_SAPATA_FALLBACK }: Props) {
  const [medida, setMedida] = useState<Medida>('9x15');
  const [barras, setBarras] = useState<Barras>(4);
  const [tipo, setTipo] = useState<TipoElemento>('coluna');
  const [medidaEspecial, setMedidaEspecial] = useState('');
  const [quantidade, setQuantidade] = useState<number>(1);
  const [metrosPorPeca, setMetrosPorPeca] = useState<number>(0);
  const [espacamento, setEspacamento] = useState<Espacamento>('25');
  const [obs, setObs] = useState('');
  // Sapata: tamanho (largura x comprimento), altura e ferros por lado.
  const [sapLargura, setSapLargura] = useState<number>(40);
  const [sapComprimento, setSapComprimento] = useState<number>(40);
  const [sapAltura, setSapAltura] = useState<number>(SAPATA_PADRAO.altura_cm);
  const [sapFerros, setSapFerros] = useState<number>(SAPATA_PADRAO.ferros_por_lado);
  const ehSapata = tipo === 'sapata';
  const sapValida = sapLargura > 0 && sapComprimento > 0 && sapAltura >= 0 && sapFerros > 0 && quantidade > 0;
  const sapMetrosUn = sapValida ? metrosSapata(sapLargura, sapComprimento, sapAltura, sapFerros) : 0;
  const sapPrecoUn = sapValida ? precoSapata(sapLargura, sapComprimento, sapAltura, sapFerros, tabelaSapata) : 0;
  const sapCustoUn = Math.round(sapMetrosUn * CUSTO_FERRO_10MM_POR_METRO * 100) / 100;
  const sapMargem = sapPrecoUn > 0 ? ((sapPrecoUn - sapCustoUn) / sapPrecoUn) * 100 : 0;
  const sapEhPadrao = sapAltura === SAPATA_PADRAO.altura_cm && sapFerros === SAPATA_PADRAO.ferros_por_lado;

  const espacamentoM = ESPACAMENTO_M[espacamento];
  const metrosTotal = quantidade * metrosPorPeca;
  const metrosNoPedido = metrosJaNoPedido + metrosTotal;
  const desconto = descontoVolume(metrosNoPedido);
  const proximo = proximoDegrau(metrosNoPedido);
  const precoPorMetro = precoFerragemPorMetro(medida, barras, espacamento, metrosNoPedido);
  const precoSemDegrau = precoBaseTier(medida, barras) + ESPACAMENTO_ACRESCIMO[espacamento];
  const custoPorMetro = calcularCustoPorMetro(barras, medida, espacamentoM);
  const totalValor = metrosTotal * precoPorMetro;
  const totalCusto = metrosTotal * custoPorMetro;
  const margemPct = precoPorMetro > 0 ? ((precoPorMetro - custoPorMetro) / precoPorMetro) * 100 : 0;

  const handleAdicionarSapata = () => {
    if (!sapValida) return;
    const obsLimpa = obs.trim();
    const fmt = (n: number) => String(n).replace('.', ',');
    // Sem a palavra "barras" nem "Estribo" no nome: o parser das pecas
    // (parseNomeFerragem) usaria isso pra reprecificar por metro.
    const nome = 'Sapata ' + fmt(sapLargura) + 'x' + fmt(sapComprimento) + ' h' + fmt(sapAltura) + 'cm'
      + ' • ' + sapFerros + ' ferros 10mm por lado (' + fmt(sapMetrosUn) + 'm de ferro/un)'
      + (obsLimpa ? ' • Obs: ' + obsLimpa : '');
    onAdicionarItens([{
      nome,
      quantidade,
      preco: sapPrecoUn,
      preco_custo: sapCustoUn,
      especificacoes: obsLimpa || undefined,
      unidade: 'un',
      detalhamento_ferro: [
        { tipo_ferro: 'ferro_10mm', metros: Math.round(sapMetrosUn * quantidade * 100) / 100 },
      ],
    }]);
    onClose();
  };

  const handleAdicionar = () => {
    if (ehSapata) { handleAdicionarSapata(); return; }
    if (metrosTotal <= 0) return;
    const nomeMedida = medida === '9x15' ? '9×15' : medida === '9x20' ? '9×20' : (medidaEspecial || 'Especial');
    const tipoPlural = quantidade > 1 ? TIPO_LABELS[tipo] + 's' : TIPO_LABELS[tipo];
    const barrasLabel = medida === 'especial' ? barras + ' barras (especial)' : barras + ' barras';
    const obsLimpa = obs.trim();
    // Espacamento e observacao ficam embutidos no nome pra sobreviver a
    // persistencia (orcamento_itens nao tem colunas proprias) e aparecer
    // nos cards e na impressao do ferreiro.
    const nome = quantidade + ' ' + tipoPlural + ' ' + metrosPorPeca + 'm ' + nomeMedida + ' ' + barrasLabel
      + ' • Estribo ' + espacamento + 'cm | ' + metrosTotal + 'm'
      + (obsLimpa ? ' • Obs: ' + obsLimpa : '');

    // Detalhamento por tipo de ferro pra persistir em ferragem_consumo
    // (Batch B Fase 2). ferro_10mm = metros_de_peca * num_barras.
    // ferro_4_2mm_estribo = metros_de_peca * (perimetro_estribo / espacamento).
    const compEstribo = FERRO_CUSTO.comprimento_estribo[medida] ?? 0.68;
    const metrosEstribo = (metrosTotal * compEstribo) / espacamentoM;
    const detalhamento_ferro: DetalheFerro[] = [
      { tipo_ferro: 'ferro_10mm', metros: Math.round(metrosTotal * barras * 100) / 100 },
      { tipo_ferro: 'ferro_4_2mm_estribo', metros: Math.round(metrosEstribo * 100) / 100 },
    ];

    onAdicionarItens([{
      nome,
      quantidade: metrosTotal,
      preco: precoPorMetro,
      preco_custo: custoPorMetro,
      especificacoes: obsLimpa || undefined,
      detalhamento_ferro,
    }]);
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl w-full max-w-md shadow-xl max-h-[90vh] flex flex-col">
        <div className="p-6 overflow-y-auto">
          <div className="flex justify-between items-center mb-6">
            <h2 className="text-xl font-bold text-gray-800">Calculadora de Ferro</h2>
            <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">&times;</button>
          </div>

          <div className="space-y-5">
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Tipo do elemento</label>
              <div className="grid grid-cols-5 gap-1">
                {(Object.entries(TIPO_LABELS) as [TipoElemento, string][]).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setTipo(key)}
                    className={"p-2 rounded-lg border-2 text-xs font-medium transition-colors " +
                      (tipo === key ? 'border-[#F7941D] bg-orange-50 text-[#F7941D]' : 'border-gray-200 text-gray-600 hover:border-gray-300')}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {ehSapata ? (
              <>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Tamanho da sapata (cm)</label>
                  <div className="grid grid-cols-4 gap-2">
                    {SAPATA_TAMANHOS.map(l => (
                      <button key={l} onClick={() => { setSapLargura(l); setSapComprimento(l); }}
                        className={"p-2 rounded-lg border-2 text-sm font-bold transition-colors " +
                          (sapLargura === l && sapComprimento === l ? 'border-[#F7941D] bg-orange-50 text-[#F7941D]' : 'border-gray-200 text-gray-600 hover:border-gray-300')}>
                        {l}×{l}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2 mt-2">
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">Largura (cm)</label>
                      <input type="number" min="10" step="5" value={sapLargura || ''} onChange={e => setSapLargura(parseFloat(e.target.value) || 0)} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">Comprimento (cm)</label>
                      <input type="number" min="10" step="5" value={sapComprimento || ''} onChange={e => setSapComprimento(parseFloat(e.target.value) || 0)} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">Altura (cm)</label>
                    <input type="number" min="0" step="5" value={sapAltura || ''} onChange={e => setSapAltura(parseFloat(e.target.value) || 0)} placeholder="30" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-lg font-medium focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                    <p className="text-[11px] text-gray-400 mt-1">Dobra de cada ponta do ferro</p>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">Ferros por lado</label>
                    <input type="number" min="2" step="1" value={sapFerros || ''} onChange={e => setSapFerros(parseInt(e.target.value) || 0)} placeholder="3" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-lg font-medium focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                    <p className="text-[11px] text-gray-400 mt-1">10mm, nas duas direções</p>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Qtd de sapatas</label>
                  <input type="number" min="1" step="1" value={quantidade || ''} onChange={e => setQuantidade(parseInt(e.target.value) || 1)} placeholder="Ex: 6" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-lg font-medium focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
                </div>
              </>
            ) : (
              <>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Medida do estribo</label>
              <div className="grid grid-cols-3 gap-2">
                <button onClick={() => setMedida('9x15')} className={"p-3 rounded-lg border-2 text-sm font-medium transition-colors " + (medida === '9x15' ? 'border-[#F7941D] bg-orange-50 text-[#F7941D]' : 'border-gray-200 text-gray-600 hover:border-gray-300')}>
                  <div className="font-bold">9×15</div>
                  <div className="text-xs opacity-75">R$23/m</div>
                </button>
                <button onClick={() => setMedida('9x20')} className={"p-3 rounded-lg border-2 text-sm font-medium transition-colors " + (medida === '9x20' ? 'border-[#F7941D] bg-orange-50 text-[#F7941D]' : 'border-gray-200 text-gray-600 hover:border-gray-300')}>
                  <div className="font-bold">9×20</div>
                  <div className="text-xs opacity-75">R$23/m</div>
                </button>
                <button onClick={() => setMedida('especial')} className={"p-3 rounded-lg border-2 text-sm font-medium transition-colors " + (medida === 'especial' ? 'border-[#F7941D] bg-orange-50 text-[#F7941D]' : 'border-gray-200 text-gray-600 hover:border-gray-300')}>
                  <div className="font-bold">Especial</div>
                  <div className="text-xs opacity-75">R$28/m</div>
                </button>
              </div>
              {medida === 'especial' && (
                <input type="text" value={medidaEspecial} onChange={e => setMedidaEspecial(e.target.value)} placeholder="Ex: 9×25, 10×30..." className="mt-2 w-full border border-orange-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
              )}
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Quantidade de Barras</label>
              <div className="grid grid-cols-3 gap-2">
                <button onClick={() => setBarras(4)} className={"p-3 rounded-lg border-2 text-sm font-medium transition-colors " + (barras === 4 ? 'border-[#F7941D] bg-orange-50 text-[#F7941D]' : 'border-gray-200 text-gray-600 hover:border-gray-300')}>
                  <div className="font-bold">4 Barras</div>
                  <div className="text-xs opacity-75">{medida === 'especial' ? 'R$28/m' : 'R$23/m'}</div>
                </button>
                <button onClick={() => setBarras(6)} className={"p-3 rounded-lg border-2 text-sm font-medium transition-colors " + (barras === 6 ? 'border-[#F7941D] bg-orange-50 text-[#F7941D]' : 'border-gray-200 text-gray-600 hover:border-gray-300')}>
                  <div className="font-bold">6 Barras</div>
                  <div className="text-xs opacity-75">R$38/m</div>
                </button>
                <button onClick={() => setBarras(8)} className={"p-3 rounded-lg border-2 text-sm font-medium transition-colors " + (barras === 8 ? 'border-[#F7941D] bg-orange-50 text-[#F7941D]' : 'border-gray-200 text-gray-600 hover:border-gray-300')}>
                  <div className="font-bold">8 Barras</div>
                  <div className="text-xs opacity-75">R$45/m</div>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Espaçamento do estribo</label>
              <div className="grid grid-cols-4 gap-2">
                {(['25', '20', '15', '10'] as Espacamento[]).map(e => (
                  <button
                    key={e}
                    onClick={() => setEspacamento(e)}
                    className={"p-3 rounded-lg border-2 text-sm font-medium transition-colors " +
                      (espacamento === e ? 'border-[#F7941D] bg-orange-50 text-[#F7941D]' : 'border-gray-200 text-gray-600 hover:border-gray-300')}
                  >
                    <div className="font-bold">{e}cm</div>
                    <div className="text-xs opacity-75">{ESPACAMENTO_ACRESCIMO[e] === 0 ? 'padrão' : '+R$' + ESPACAMENTO_ACRESCIMO[e]}</div>
                  </button>
                ))}
              </div>
              {espacamento !== '25' && (
                <p className="mt-2 text-xs text-orange-600">Estribo mais fechado que 25cm: +R${ESPACAMENTO_ACRESCIMO[espacamento]}/m no preço.</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Qtd de peças</label>
                <input type="number" min="1" step="1" value={quantidade || ''} onChange={e => setQuantidade(parseInt(e.target.value) || 1)} placeholder="Ex: 4" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-lg font-medium focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Metros por peça</label>
                <input type="number" min="0" step="0.5" value={metrosPorPeca || ''} onChange={e => setMetrosPorPeca(parseFloat(e.target.value) || 0)} placeholder="Ex: 5" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-lg font-medium focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
              </div>
            </div>

              </>
            )}

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Observação <span className="font-normal text-gray-400">(opcional)</span></label>
              <input type="text" value={obs} onChange={e => setObs(e.target.value)} placeholder="Ex: Cortar em barras de 3m" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F7941D]" />
            </div>

            {ehSapata ? (
            <div className="bg-orange-50 border border-orange-200 rounded-lg p-4">
              <div className="flex justify-between items-center text-sm text-gray-600 mb-1">
                <span>Ferro 10mm por sapata</span>
                <span className="font-semibold">{sapMetrosUn.toLocaleString('pt-BR')} m</span>
              </div>
              <div className="flex justify-between items-center text-sm text-gray-600 mb-1">
                <span>Preço por sapata</span>
                <span className="font-semibold">R$ {sapPrecoUn.toFixed(2).replace('.', ',')}</span>
              </div>
              <div className="flex justify-between items-center text-sm text-gray-500 mb-1">
                <span>Custo por sapata (CMV)</span>
                <span className="font-semibold">R$ {sapCustoUn.toFixed(2).replace('.', ',')} <span className="text-xs text-green-600">({sapMargem.toFixed(1)}% margem)</span></span>
              </div>
              {!sapEhPadrao && (
                <div className="text-xs text-gray-500 mb-1">Preço ajustado pelo ferro a mais/menos em relação à sapata padrão ({SAPATA_PADRAO.ferros_por_lado} ferros, {SAPATA_PADRAO.altura_cm}cm).</div>
              )}
              <div className="flex justify-between items-center font-bold text-[#F7941D] text-lg border-t border-orange-200 pt-2 mt-1">
                <span>Total ({quantidade} un)</span>
                <span>R$ {(sapPrecoUn * quantidade).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
              </div>
              <div className="flex justify-between items-center text-xs text-gray-400 mt-1">
                <span>Ferro 10mm total</span>
                <span>{(Math.round(sapMetrosUn * quantidade * 100) / 100).toLocaleString('pt-BR')} m</span>
              </div>
            </div>
            ) : (
            <div className="bg-orange-50 border border-orange-200 rounded-lg p-4">
              <div className="flex justify-between items-center text-sm text-gray-600 mb-1">
                <span>Preço por metro</span>
                <span className="font-semibold">R$ {precoPorMetro.toFixed(2).replace('.', ',')}</span>
              </div>
              <div className="flex justify-between items-center text-sm text-gray-500 mb-1">
                <span>Custo por metro (CMV)</span>
                <span className="font-semibold">R$ {custoPorMetro.toFixed(2).replace('.', ',')} <span className="text-xs text-green-600">({margemPct.toFixed(1)}% margem)</span></span>
              </div>
              {desconto > 0 ? (
                <div className="flex justify-between items-center text-sm text-green-700 mb-1">
                  <span>Degrau por volume ({metrosNoPedido}m no pedido)</span>
                  <span className="font-semibold">−R${desconto}/m <span className="text-xs text-gray-400 line-through">R${precoSemDegrau}</span></span>
                </div>
              ) : proximo ? (
                <div className="text-xs text-gray-500 mb-1">
                  A partir de {proximo.minMetros}m no pedido: −R${proximo.descontoPorMetro}/m (faltam {Math.max(0, Math.ceil((proximo.minMetros - metrosNoPedido) * 10) / 10)}m)
                </div>
              ) : null}
              <div className="flex justify-between items-center text-sm text-gray-600 mb-1">
                <span>Metragem total</span>
                <span className="font-semibold">
                  {metrosTotal > 0 ? quantidade + ' peça(s) × ' + metrosPorPeca + 'm = ' + metrosTotal + 'm' : 'Informe as medidas'}
                </span>
              </div>
              <div className="flex justify-between items-center text-sm text-gray-600 mb-1">
                <span>Item</span>
                <span className="font-semibold text-right text-xs max-w-[200px]">
                  {TIPO_LABELS[tipo]} {medida === '9x15' ? '9×15' : medida === '9x20' ? '9×20' : (medidaEspecial || 'Especial')} — {barras} barras — estribo {espacamento}cm
                </span>
              </div>
              <div className="flex justify-between items-center font-bold text-[#F7941D] text-lg border-t border-orange-200 pt-2 mt-1">
                <span>Total</span>
                <span>R$ {totalValor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
              </div>
              {metrosTotal > 0 && (
                <div className="flex justify-between items-center text-xs text-gray-400 mt-1">
                  <span>Custo total</span>
                  <span>R$ {totalCusto.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                </div>
              )}
            </div>
            )}
          </div>
        </div>

        <div className="px-6 py-4 border-t border-gray-100 flex gap-3 shrink-0">
            <button onClick={onClose} className="flex-1 px-4 py-2 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50 font-medium">
              Cancelar
            </button>
            <button onClick={handleAdicionar} disabled={ehSapata ? !sapValida : metrosTotal <= 0} className="flex-1 px-4 py-2 bg-[#F7941D] text-white rounded-lg hover:bg-[#E8850A] disabled:opacity-50 font-bold">
              Adicionar ao Orçamento
            </button>
          </div>
      </div>
    </div>
  );
}
