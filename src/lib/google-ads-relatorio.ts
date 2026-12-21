// Leitura de relatorios do Google Ads (GAQL, Google Ads API REST) para o
// assistente de campanhas (tarefa agendada no Claude, docs/financeiro.md
// secao 13). So LE: nada aqui cria, pausa ou altera campanha, lance ou verba.
//
// Usa as mesmas credenciais do envio de conversao offline
// (src/lib/google-ads.ts); o refresh token precisa do escopo adwords.
// Server-only. Nunca importar de um componente 'use client'.

import { getAccessToken } from "@/lib/google-ads";

// v26 sai do ar em nov/2027 (calendario do Google). Trocar por env sem deploy
// de codigo: GOOGLE_ADS_API_VERSION=v27.
const API_VERSION = process.env.GOOGLE_ADS_API_VERSION || "v26";
const DEVELOPER_TOKEN = process.env.GOOGLE_ADS_DEVELOPER_TOKEN || "";
const LOGIN_CUSTOMER_ID = (process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || "").replace(/\D/g, "");
const CUSTOMER_ID = (process.env.GOOGLE_ADS_CUSTOMER_ID || "").replace(/\D/g, "");

type Linha = Record<string, any>;

const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const reais = (micros: unknown): number => Math.round(num(micros) / 10000) / 100;
const arred2 = (n: number): number => Math.round(n * 100) / 100;

// Roda uma consulta GAQL e devolve todas as paginas.
async function consultar(query: string): Promise<Linha[]> {
  const token = await getAccessToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "login-customer-id": LOGIN_CUSTOMER_ID,
  };
  if (DEVELOPER_TOKEN) headers["developer-token"] = DEVELOPER_TOKEN;

  const url = `https://googleads.googleapis.com/${API_VERSION}/customers/${CUSTOMER_ID}/googleAds:search`;
  const linhas: Linha[] = [];
  let pageToken: string | undefined;
  // Teto de paginas: conta pequena, 10 paginas (100 mil linhas) ja e erro.
  for (let i = 0; i < 10; i++) {
    const resp = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(pageToken ? { query, pageToken } : { query }),
      cache: "no-store",
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok) {
      throw new Error(`Google Ads API HTTP ${resp.status}: ${JSON.stringify(data).slice(0, 600)}`);
    }
    linhas.push(...((data?.results as Linha[]) || []));
    pageToken = data?.nextPageToken || undefined;
    if (!pageToken) break;
  }
  return linhas;
}

export type CampanhaDia = {
  data: string;
  campanha_id: string;
  campanha: string;
  status: string;
  tipo: string;
  orcamento_diario: number;
  impressoes: number;
  cliques: number;
  custo: number;
  conversoes: number;
  valor_conversoes: number;
};

// Uma linha por campanha por dia, de `de` a `ate` (AAAA-MM-DD, fuso da conta).
export async function campanhasPorDia(de: string, ate: string): Promise<CampanhaDia[]> {
  const linhas = await consultar(
    `SELECT segments.date, campaign.id, campaign.name, campaign.status, ` +
      `campaign.advertising_channel_type, campaign_budget.amount_micros, ` +
      `metrics.impressions, metrics.clicks, metrics.cost_micros, ` +
      `metrics.conversions, metrics.conversions_value ` +
      `FROM campaign ` +
      `WHERE segments.date BETWEEN '${de}' AND '${ate}' AND campaign.status != 'REMOVED'`,
  );
  return linhas.map((l) => ({
    data: String(l.segments?.date),
    campanha_id: String(l.campaign?.id),
    campanha: String(l.campaign?.name ?? ""),
    status: String(l.campaign?.status ?? ""),
    tipo: String(l.campaign?.advertisingChannelType ?? ""),
    orcamento_diario: reais(l.campaignBudget?.amountMicros),
    impressoes: Math.round(num(l.metrics?.impressions)),
    cliques: Math.round(num(l.metrics?.clicks)),
    custo: reais(l.metrics?.costMicros),
    conversoes: arred2(num(l.metrics?.conversions)),
    valor_conversoes: arred2(num(l.metrics?.conversionsValue)),
  }));
}

export type TermoBusca = {
  termo: string;
  campanha_id: string;
  campanha: string;
  impressoes: number;
  cliques: number;
  custo: number;
  conversoes: number;
  valor_conversoes: number;
};

// Termos de busca do periodo, somados, os 300 que mais gastaram. Campanhas
// sem termo de busca (ex.: Performance Max) simplesmente nao aparecem.
export async function termosDeBusca(de: string, ate: string): Promise<TermoBusca[]> {
  const linhas = await consultar(
    `SELECT search_term_view.search_term, campaign.id, campaign.name, ` +
      `metrics.impressions, metrics.clicks, metrics.cost_micros, ` +
      `metrics.conversions, metrics.conversions_value ` +
      `FROM search_term_view ` +
      `WHERE segments.date BETWEEN '${de}' AND '${ate}' AND metrics.clicks > 0 ` +
      `ORDER BY metrics.cost_micros DESC LIMIT 300`,
  );
  // A view vem por grupo de anuncio: soma por termo + campanha.
  const mapa = new Map<string, TermoBusca>();
  for (const l of linhas) {
    const termo = String(l.searchTermView?.searchTerm ?? "").trim();
    const campanha_id = String(l.campaign?.id);
    if (!termo) continue;
    const chave = `${campanha_id}|${termo}`;
    const t =
      mapa.get(chave) ||
      { termo, campanha_id, campanha: String(l.campaign?.name ?? ""), impressoes: 0, cliques: 0, custo: 0, conversoes: 0, valor_conversoes: 0 };
    t.impressoes += Math.round(num(l.metrics?.impressions));
    t.cliques += Math.round(num(l.metrics?.clicks));
    t.custo = arred2(t.custo + reais(l.metrics?.costMicros));
    t.conversoes = arred2(t.conversoes + num(l.metrics?.conversions));
    t.valor_conversoes = arred2(t.valor_conversoes + num(l.metrics?.conversionsValue));
    mapa.set(chave, t);
  }
  return [...mapa.values()];
}
