// Sapata (armadura de fundacao) na calculadora de ferragens — dez/2026.
//
// Modelo: malha de ferro 10mm nas duas direcoes, cada barra com as duas
// pontas dobradas pra cima na altura da sapata. Por sapata:
//   ferros_por_lado barras no sentido do comprimento, cada uma com
//     comprimento + 2 x altura
//   ferros_por_lado barras no sentido da largura, cada uma com
//     largura + 2 x altura
// O padrao (3 ferros por lado, 30cm de altura) reproduz o custo das sapatas
// do catalogo: 40x40 = 6,0m de 10mm (R$18,27), 60x60 = 7,2m, 80x80 = 8,4m.

export const SAPATA_PADRAO = { altura_cm: 30, ferros_por_lado: 3 };
export const SAPATA_TAMANHOS = [40, 50, 60, 80];
export const CUSTO_FERRO_10MM_POR_METRO = 3.045; // R$36,54 / 12m

// Preco de tabela da sapata padrao por lado (cm). Usado se o catalogo nao
// tiver os produtos "Sapata NNxNN" ativos.
export const TABELA_SAPATA_FALLBACK: Array<[number, number]> = [[40, 45], [50, 60], [60, 80], [80, 100]];

export function metrosSapata(larguraCm: number, comprimentoCm: number, alturaCm: number, ferrosPorLado: number): number {
  const dobra = 2 * alturaCm;
  const m = ferrosPorLado * ((comprimentoCm + dobra) + (larguraCm + dobra)) / 100;
  return Math.round(m * 100) / 100;
}

// Preco da sapata padrao (3 ferros, 30cm) para um lado qualquer: interpola
// linearmente na tabela; fora dela, segue a inclinacao do trecho da ponta.
export function precoPadraoPorLado(ladoCm: number, tabela: Array<[number, number]>): number {
  const t = (tabela.length >= 2 ? tabela : TABELA_SAPATA_FALLBACK).slice().sort((a, b) => a[0] - b[0]);
  const exato = t.find(([l]) => l === ladoCm);
  if (exato) return exato[1];
  let a = t[0], b = t[1];
  if (ladoCm > t[t.length - 1][0]) { a = t[t.length - 2]; b = t[t.length - 1]; }
  else {
    for (let i = 0; i < t.length - 1; i++) {
      if (ladoCm >= t[i][0] && ladoCm <= t[i + 1][0]) { a = t[i]; b = t[i + 1]; break; }
    }
  }
  const inclinacao = (b[1] - a[1]) / (b[0] - a[0]);
  return Math.max(20, a[1] + (ladoCm - a[0]) * inclinacao);
}

// Preco = preco de tabela do tamanho x (ferro desta sapata / ferro da padrao).
// Mais ferros ou sapata mais alta sobem o preco na proporcao do ferro.
export function precoSapata(larguraCm: number, comprimentoCm: number, alturaCm: number, ferrosPorLado: number, tabela: Array<[number, number]>): number {
  const ladoMedio = (larguraCm + comprimentoCm) / 2;
  const base = precoPadraoPorLado(ladoMedio, tabela);
  const mPadrao = metrosSapata(ladoMedio, ladoMedio, SAPATA_PADRAO.altura_cm, SAPATA_PADRAO.ferros_por_lado);
  const m = metrosSapata(larguraCm, comprimentoCm, alturaCm, ferrosPorLado);
  if (mPadrao <= 0) return Math.ceil(base);
  return Math.ceil(base * (m / mPadrao));
}

// Extrai a tabela [lado, preco] dos produtos "Sapata 40x40" do catalogo.
export function tabelaSapataDoCatalogo(produtos: Array<{ nome: string; preco: number }>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const p of produtos) {
    const m = (p.nome || '').trim().match(/^sapata\s+(\d+)\s*x\s*(\d+)\s*$/i);
    if (!m || m[1] !== m[2] || !(p.preco > 0)) continue;
    out.push([Number(m[1]), Number(p.preco)]);
  }
  return out.length >= 2 ? out : TABELA_SAPATA_FALLBACK;
}
