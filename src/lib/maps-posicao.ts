// Posicao do deposito nas buscas locais do Google (Places API, Text Search).
// Server-only. So le: nada aqui altera o perfil da empresa no Google.
//
// E uma APROXIMACAO do Google Maps: a API ordena por relevancia/destaque em
// volta de um ponto, sem o historico de quem busca. Serve para ver tendencia
// (subiu ou caiu) e quem esta na frente, nao como numero exato.

const GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY || "";

// Perfil "Depósito Oliveira" (Av. Inocencio Serafico, Carapicuiba).
export const PLACE_ID_DEPOSITO = process.env.MAPS_PLACE_ID || "ChIJWYrdGtYBz5QRfaUV7FBB5qc";
const LOJA = { lat: -23.5575566, lng: -46.8374716 };

// O que o cliente digita. Trocar aqui muda o que e acompanhado.
export const TERMOS_BUSCA = [
  "depósito de materiais de construção",
  "material de construção",
  "depósito de construção",
  "areia e pedra",
  "cimento",
];

// A loja e 4 pontos a ~3 km (norte, sul, leste, oeste): a posicao muda com
// o lugar de onde a pessoa busca.
const DESVIO_LAT = 0.027;
const DESVIO_LNG = 0.0295;
export const PONTOS = [
  { nome: "loja", lat: LOJA.lat, lng: LOJA.lng },
  { nome: "norte 3km", lat: LOJA.lat + DESVIO_LAT, lng: LOJA.lng },
  { nome: "sul 3km", lat: LOJA.lat - DESVIO_LAT, lng: LOJA.lng },
  { nome: "leste 3km", lat: LOJA.lat, lng: LOJA.lng + DESVIO_LNG },
  { nome: "oeste 3km", lat: LOJA.lat, lng: LOJA.lng - DESVIO_LNG },
];

export function mapsConfigurado(): boolean {
  return Boolean(GOOGLE_MAPS_API_KEY);
}

export type Concorrente = { posicao: number; nome: string; nota: number | null; avaliacoes: number | null; place_id: string };
export type ResultadoBusca = {
  termo: string;
  ponto: string;
  posicao: number | null; // null = fora dos 20 primeiros
  total_resultados: number;
  top5: Concorrente[];
};

export async function buscarPosicao(termo: string, ponto: (typeof PONTOS)[number]): Promise<ResultadoBusca> {
  const url = new URL("https://maps.googleapis.com/maps/api/place/textsearch/json");
  url.searchParams.set("query", termo);
  url.searchParams.set("location", `${ponto.lat},${ponto.lng}`);
  url.searchParams.set("radius", "5000");
  url.searchParams.set("language", "pt-BR");
  url.searchParams.set("region", "br");
  url.searchParams.set("key", GOOGLE_MAPS_API_KEY);
  const resp = await fetch(url, { cache: "no-store" });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data || (data.status !== "OK" && data.status !== "ZERO_RESULTS")) {
    throw new Error(`Places Text Search: HTTP ${resp.status} status ${data?.status ?? "?"} ${data?.error_message ?? ""}`.trim());
  }
  const lista: Array<Record<string, any>> = data.results || [];
  const i = lista.findIndex((r) => r.place_id === PLACE_ID_DEPOSITO);
  return {
    termo,
    ponto: ponto.nome,
    posicao: i >= 0 ? i + 1 : null,
    total_resultados: lista.length,
    top5: lista.slice(0, 5).map((r, k) => ({
      posicao: k + 1,
      nome: String(r.name ?? ""),
      nota: typeof r.rating === "number" ? r.rating : null,
      avaliacoes: typeof r.user_ratings_total === "number" ? r.user_ratings_total : null,
      place_id: String(r.place_id ?? ""),
    })),
  };
}

export type PerfilMaps = { nome: string; nota: number | null; avaliacoes: number | null; tipos: string[] };

// Nota, numero de avaliacoes e categorias do nosso perfil, como o Google expoe.
export async function perfilDoDeposito(): Promise<PerfilMaps> {
  const url = new URL("https://maps.googleapis.com/maps/api/place/details/json");
  url.searchParams.set("place_id", PLACE_ID_DEPOSITO);
  url.searchParams.set("fields", "name,rating,user_ratings_total,types");
  url.searchParams.set("language", "pt-BR");
  url.searchParams.set("key", GOOGLE_MAPS_API_KEY);
  const resp = await fetch(url, { cache: "no-store" });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || data?.status !== "OK") {
    throw new Error(`Places Details: HTTP ${resp.status} status ${data?.status ?? "?"} ${data?.error_message ?? ""}`.trim());
  }
  const r = data.result || {};
  return {
    nome: String(r.name ?? ""),
    nota: typeof r.rating === "number" ? r.rating : null,
    avaliacoes: typeof r.user_ratings_total === "number" ? r.user_ratings_total : null,
    tipos: Array.isArray(r.types) ? r.types.map(String) : [],
  };
}
