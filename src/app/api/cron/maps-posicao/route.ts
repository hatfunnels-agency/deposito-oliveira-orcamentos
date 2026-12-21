import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { supabaseAdmin } from '@/lib/supabase';
import { PONTOS, TERMOS_BUSCA, buscarPosicao, mapsConfigurado, perfilDoDeposito } from '@/lib/maps-posicao';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// GET /api/cron/maps-posicao
// Vercel cron (vercel.json, segunda e quinta 09:50 UTC = 06:50 BRT). Auth via
// Bearer CRON_SECRET, mesmo padrao de /api/cron/financeiro.
//
// Mede a posicao do deposito nas buscas locais do Google (5 termos x 5
// pontos = 25 consultas por execucao) e guarda o retrato do nosso perfil
// (nota, avaliacoes, categorias). Quem le e o assistente de Google Maps
// (tarefa agendada no Claude, docs/financeiro.md secao 13), que so alcanca o
// banco. So LE do Google; nao altera o perfil.
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) console.error('[cron maps-posicao] CRON_SECRET nao configurada no servidor');
  const esperado = Buffer.from(`Bearer ${cronSecret ?? ''}`);
  const recebido = Buffer.from(request.headers.get('authorization') ?? '');
  if (!cronSecret || recebido.length !== esperado.length || !timingSafeEqual(recebido, esperado)) {
    return new NextResponse('Unauthorized', { status: 401 });
  }
  if (!mapsConfigurado()) {
    return NextResponse.json({ ok: false, erro: 'GOOGLE_MAPS_API_KEY nao configurada' }, { status: 503 });
  }

  // Dia em Sao Paulo: uma medicao por dia (rodar de novo regrava).
  const data = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  const agora = new Date().toISOString();
  const erros: string[] = [];
  const linhas: Array<Record<string, unknown>> = [];

  for (const termo of TERMOS_BUSCA) {
    // Os 5 pontos do termo em paralelo; termos em sequencia para nao estourar cota.
    const r = await Promise.allSettled(PONTOS.map((p) => buscarPosicao(termo, p)));
    r.forEach((x, i) => {
      if (x.status === 'fulfilled') {
        linhas.push({ data, termo, ponto: x.value.ponto, posicao: x.value.posicao, total_resultados: x.value.total_resultados, top5: x.value.top5, medido_em: agora });
      } else {
        erros.push(`${termo} @ ${PONTOS[i].nome}: ${x.reason instanceof Error ? x.reason.message : 'erro'}`);
      }
    });
  }

  try {
    if (linhas.length) {
      const { error } = await supabaseAdmin.from('maps_posicoes').upsert(linhas, { onConflict: 'data,termo,ponto' });
      if (error) throw new Error(error.message);
    }
    try {
      const perfil = await perfilDoDeposito();
      const { error } = await supabaseAdmin.from('maps_perfil')
        .upsert({ data, nota: perfil.nota, avaliacoes: perfil.avaliacoes, tipos: perfil.tipos, medido_em: agora }, { onConflict: 'data' });
      if (error) throw new Error(error.message);
    } catch (e) {
      erros.push(`perfil: ${e instanceof Error ? e.message : 'erro'}`);
    }

    const payload = { ok: linhas.length > 0, timestamp: agora, medicoes: linhas.length, erros };
    console.log('[cron maps-posicao]', JSON.stringify(payload));
    return NextResponse.json(payload, { status: linhas.length > 0 ? 200 : 502 });
  } catch (e) {
    console.error('[cron maps-posicao] falha', e);
    return NextResponse.json({ ok: false, erro: e instanceof Error ? e.message : 'Erro interno', erros }, { status: 500 });
  }
}
