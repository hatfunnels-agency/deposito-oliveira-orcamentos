import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// ============================================================
// FRETE SUGERIDO = CUSTO REAL DA VIAGEM (dez/2026)
// ============================================================
// O deposito so cobra frete em alguns casos (o atendente decide e digita o
// valor no orcamento). Esta rota so SUGERE um valor: o custo de uma viagem
// dedicada, ida e volta, arredondado para cima. Premissas combinadas com o
// Roger no calculo de frete de 02/12/2026 — edite aqui, nao na UI:
const DIESEL_R_POR_LITRO = 7.40;      // preco do diesel em dez/2026
const CONSUMO_KM_POR_LITRO = 4.5;     // caminhao carregado
const MANUTENCAO_R_POR_KM = 0.90;     // pneus + manutencao
const EQUIPE_R_POR_HORA = 46;         // motorista + ajudantes, pela folha atual (~R$460 por 10h)
const MINUTOS_DESCARGA = 30;          // tempo parado na obra
const ARREDONDAR_PARA = 5;            // sugestao arredondada pra cima (R$5)
const FRETE_MINIMO_SUGERIDO = 30;     // abaixo disso nao vale cobrar
const RAIO_GRATIS_KM = 5;             // politica atual: entrega gratis ate 5km
const DISTANCIA_MAXIMA_KM = 30;

function custoViagem(distanciaKm: number, duracaoMin: number) {
  const kmIdaVolta = distanciaKm * 2;
  const custoKm = kmIdaVolta * (DIESEL_R_POR_LITRO / CONSUMO_KM_POR_LITRO + MANUTENCAO_R_POR_KM);
  const horas = (duracaoMin * 2 + MINUTOS_DESCARGA) / 60;
  const custoEquipe = horas * EQUIPE_R_POR_HORA;
  const custo = custoKm + custoEquipe;
  const sugerido = Math.max(FRETE_MINIMO_SUGERIDO, Math.ceil(custo / ARREDONDAR_PARA) * ARREDONDAR_PARA);
  return {
    custo_estimado: Math.round(custo * 100) / 100,
    custo_km: Math.round(custoKm * 100) / 100,
    custo_equipe: Math.round(custoEquipe * 100) / 100,
    frete_sugerido: sugerido,
  };
}

// Coordenadas do Depósito Oliveira
// Av. Inocêncio Seráfico, 4020 - Centro, Carapicuíba - SP, 06380-021
const DEPOSITO_ORIGIN = '-23.5376,-46.8375';

// ============================================================

interface ViaCEPResponse {
  cep: string;
  logradouro: string;
  bairro: string;
  localidade: string;
  uf: string;
  erro?: boolean;
}

interface DistanceMatrixElement {
  distance: { value: number; text: string };
  duration: { value: number; text: string };
  status: string;
}

interface DistanceMatrixResponse {
  rows: Array<{ elements: DistanceMatrixElement[] }>;
  status: string;
  origin_addresses: string[];
  destination_addresses: string[];
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { cep, endereco } = body as { cep?: string; endereco?: string };

    // Aceita o endereco em texto (o que o orcamento ja tem selecionado) ou
    // so o CEP (resolvido via ViaCEP).
    let enderecoCompleto = typeof endereco === 'string' ? endereco.trim() : '';
    if (!enderecoCompleto) {
      if (!cep) {
        return NextResponse.json({ error: 'Informe o endereço ou o CEP' }, { status: 400 });
      }
      const cepLimpo = String(cep).replace(/\D/g, '');
      if (cepLimpo.length !== 8) {
        return NextResponse.json({ error: 'CEP inválido' }, { status: 400 });
      }
      const viaCepRes = await fetch(`https://viacep.com.br/ws/${cepLimpo}/json/`, {
        cache: 'no-store',
      });
      const viaCepData: ViaCEPResponse = await viaCepRes.json();
      if (viaCepData.erro) {
        return NextResponse.json({ error: 'CEP não encontrado' }, { status: 404 });
      }
      enderecoCompleto = `${viaCepData.logradouro}, ${viaCepData.bairro}, ${viaCepData.localidade} - ${viaCepData.uf}, ${cepLimpo}`;
    }

    // 2. Chamar Google Maps Distance Matrix API
    const GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY;
    if (!GOOGLE_MAPS_API_KEY) {
      return NextResponse.json({ error: 'Google Maps API key não configurada' }, { status: 500 });
    }

    const destinationEncoded = encodeURIComponent(enderecoCompleto);
    const distanceMatrixUrl = `https://maps.googleapis.com/maps/api/distancematrix/json?origins=${DEPOSITO_ORIGIN}&destinations=${destinationEncoded}&language=pt-BR&key=${GOOGLE_MAPS_API_KEY}`;

    const gmapsRes = await fetch(distanceMatrixUrl, { cache: 'no-store' });
    const gmapsData: DistanceMatrixResponse = await gmapsRes.json();

    if (gmapsData.status !== 'OK') {
      return NextResponse.json({ error: 'Erro ao calcular distância via Google Maps', details: gmapsData.status }, { status: 500 });
    }

    const element = gmapsData.rows[0]?.elements[0];
    if (!element || element.status !== 'OK') {
      return NextResponse.json({ error: 'Não foi possível calcular a rota para este endereço', details: element?.status }, { status: 400 });
    }

    const distanciaKm = Math.round((element.distance.value / 1000) * 10) / 10; // ex: 12.3
    const duracaoMin = Math.round(element.duration.value / 60); // ex: 25
    const dentroArea = distanciaKm <= DISTANCIA_MAXIMA_KM;
    const c = custoViagem(distanciaKm, duracaoMin);
    const dentroRaioGratis = distanciaKm <= RAIO_GRATIS_KM;

    return NextResponse.json({
      ...c,
      distancia_km: distanciaKm,
      duracao_min: duracaoMin,
      endereco_completo: enderecoCompleto,
      dentro_area: dentroArea,
      dentro_raio_gratis: dentroRaioGratis,
      mensagem: !dentroArea
        ? `Fora da área de entrega (máximo ${DISTANCIA_MAXIMA_KM}km). Distância: ${distanciaKm}km`
        : dentroRaioGratis
          ? `Dentro do raio de ${RAIO_GRATIS_KM}km (entrega grátis pela política atual)`
          : `Frete sugerido: R$ ${c.frete_sugerido.toFixed(2)}`,
    });
  } catch (error) {
    console.error('Erro ao calcular frete:', error);
    return NextResponse.json({ error: 'Erro interno ao calcular frete' }, { status: 500 });
  }
}
