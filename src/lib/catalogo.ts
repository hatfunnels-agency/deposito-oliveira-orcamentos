// Catalogo de produtos formatado pro prompt do robo. SERVER-ONLY.
//
// Sem isto o robo nao sabe o que vendemos nem por quanto. Ele entao responde
// pelo historico da conversa — e historico envelhece: em 26/09 areia fina saiu
// a R$ 200 e a media a R$ 210; hoje a tabela diz R$ 220 nas duas. Ele repetiria
// o preco velho e o cliente cobraria o valor que leu.
//
// E tambem o que permite dizer "isso a gente nao trabalha". Em 29/09 um cliente
// mandou uma lista e o robo "confirmou os itens que consegui confirmar" sem ter
// como confirmar nada.
//
// NAO inclui estoque de proposito: `estoque_atual` esta zerado na maior parte
// do catalogo, e um robo lendo zero recusaria venda de coisa que tem no patio.
//
// FERRAGEM MONTADA (vigas/colunas) NAO sai da tabela de produtos: o preco de
// verdade e o da calculadora (src/lib/ferragem-preco.ts). Em 24/11 o robo
// passou R$ 20/m pro Jeferson lendo o produto velho "Ferro Vigas 15x9 & 20x9"
// enquanto a calculadora ja cobrava R$ 23/m; o orcamento das colunas veio a
// R$ 23 e o cliente reclamou. Por isso o bloco de ferragem e gerado aqui a
// partir da mesma tabela que a atendente usa.
import { supabaseAdmin } from '@/lib/supabase';
import { precoBaseTier, ESPACAMENTO_ACRESCIMO, DEGRAUS_VOLUME } from '@/lib/ferragem-preco';

const brl = (n: number) => `R$ ${n.toFixed(2).replace('.', ',')}`;

// Ferro vendido em METRO = ferragem montada (ou ferro de estoque, ja fora por
// vendavel=false). Barra inteira, estribo avulso e sapata continuam do catalogo.
function ehFerragemMontada(p: { categoria: string | null; unidade_venda: string }): boolean {
  return (p.categoria || '').toLowerCase() === 'ferro' && (p.unidade_venda || '').toLowerCase() === 'metro';
}

function blocoFerragem(): string {
  const acresc = (['20', '15', '10'] as const).map(e => `${e}cm +${brl(ESPACAMENTO_ACRESCIMO[e])}/m`).join(', ');
  const degraus = DEGRAUS_VOLUME.map(d => `a partir de ${d.minMetros} m no pedido: -${brl(d.descontoPorMetro)}/m`).join('; ');
  return `## FERRAGEM MONTADA (vigas e colunas) — preco por metro, estribo JA INCLUSO
Mesmo preco para viga e coluna. Estribo a cada 25cm ja vem no preco: NAO some estribo avulso.
- 4 barras 9x15: ${brl(precoBaseTier('9x15', 4))} / metro
- 4 barras 9x20: ${brl(precoBaseTier('9x20', 4))} / metro
- 4 barras medida especial (ex.: 9x25, 10x30): ${brl(precoBaseTier('especial', 4))} / metro
- 6 barras (qualquer medida): ${brl(precoBaseTier('9x15', 6))} / metro
- 8 barras (qualquer medida): ${brl(precoBaseTier('9x15', 8))} / metro
Estribo mais fechado que 25cm: ${acresc}.
Volume (soma de todos os metros de ferragem do pedido): ${degraus}.
Se o cliente nao disse medida e numero de barras, PERGUNTE antes de dar o valor.
Cliente citou "R$ 20 o metro" (preco antigo): o de hoje e ${brl(precoBaseTier('9x15', 4))} para 4 barras 9x15/9x20.`;
}

let cache: { texto: string; quando: number } | null = null;
const TTL_MS = 10 * 60_000;

export async function catalogoParaPrompt(): Promise<string> {
  if (cache && Date.now() - cache.quando < TTL_MS) return cache.texto;

  const { data } = await supabaseAdmin
    .from('produtos')
    .select('nome, preco_venda, unidade_venda, categoria, medidas')
    .eq('ativo', true)
    .neq('vendavel', false)             // ferro em metro: so estoque
    .order('categoria', { ascending: true })
    .order('nome', { ascending: true });

  if (!data?.length) return '';

  const porCategoria = new Map<string, string[]>();
  for (const p of data as Array<{
    nome: string; preco_venda: number; unidade_venda: string; categoria: string | null; medidas?: string | null;
  }>) {
    if (ehFerragemMontada(p)) continue;   // preco vem de blocoFerragem()
    const cat = p.categoria || 'Outros';
    if (!porCategoria.has(cat)) porCategoria.set(cat, []);
    porCategoria.get(cat)!.push(
      `- ${p.nome}: R$ ${Number(p.preco_venda).toFixed(2)} / ${p.unidade_venda || 'un'}${p.medidas ? ` (${p.medidas})` : ''}`,
    );
  }

  const blocos = Array.from(porCategoria.entries())
    .map(([cat, linhas]) => `${cat}:\n${linhas.join('\n')}`)
    .join('\n\n');

  const texto = `## CATALOGO — tudo o que vendemos, com o preco de hoje

${blocos}

${blocoFerragem()}

REGRAS DO CATALOGO, sem excecao:
- Preco e ESTE. Nao use preco que voce viu no historico da conversa: preco
  muda, e o historico envelhece. Se o cliente citar um valor antigo, diga o
  valor de hoje.
- O que NAO esta nesta lista a gente NAO vende. Diga isso com todas as
  letras em vez de "vou confirmar" — o cliente perde menos tempo.
- Numa lista com varios itens, separe o que temos do que nao temos e seja
  explicito sobre cada um.
- Voce NAO tem posicao de estoque. Nunca diga que tem ou que acabou.`;

  cache = { texto, quando: Date.now() };
  return texto;
}
