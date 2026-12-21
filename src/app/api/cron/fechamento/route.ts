import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { supabaseAdmin } from '@/lib/supabase';
import { fechamentoMensal } from '@/lib/financeiro/fechamento';
import { ehMes, mesAnterior, mesSP } from '@/lib/financeiro/datas';

export const dynamic = 'force-dynamic';
// Mesmo teto de /api/financeiro/fechamento: le muitas tabelas.
export const maxDuration = 300;

// GET /api/cron/fechamento[?mes=AAAA-MM]
// Vercel cron (vercel.json, dias 2 a 6 de cada mes, 09:30 UTC = 06:30 BRT,
// depois do cron financeiro das 06:00 que traz o extrato). Auth via Bearer
// CRON_SECRET, mesmo padrao de /api/cron/financeiro.
//
// Calcula o Fechamento do mes anterior com fechamentoMensal() e guarda o
// retrato em fechamentos_mensais. Quem le e o assistente financeiro (tarefa
// agendada no Claude, docs/financeiro.md secao 13): ele nao alcanca as rotas
// do app, so o banco, entao a DRE do mes precisa estar gravada.
//
// Roda 5 dias seguidos de proposito: extrato e upload manual chegam
// atrasados, e cada execucao regrava o retrato (upsert por mes). O retrato
// e uma copia: a tela Fechamento continua calculando na hora.
//
// ?mes=AAAA-MM gera um mes especifico (preencher meses antigos, a mao).
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) console.error('[cron fechamento] CRON_SECRET nao configurada no servidor');
  const esperado = Buffer.from(`Bearer ${cronSecret ?? ''}`);
  const recebido = Buffer.from(request.headers.get('authorization') ?? '');
  if (!cronSecret || recebido.length !== esperado.length || !timingSafeEqual(recebido, esperado)) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  const param = request.nextUrl.searchParams.get('mes');
  if (param && !ehMes(param)) {
    return NextResponse.json({ error: 'Mês inválido (use AAAA-MM).' }, { status: 400 });
  }
  const mes = param || mesAnterior(mesSP());

  try {
    const dados = await fechamentoMensal(mes, { comparativo: true });
    const { error } = await supabaseAdmin
      .from('fechamentos_mensais')
      .upsert({ mes, dados, gerado_em: new Date().toISOString() }, { onConflict: 'mes' });
    if (error) throw new Error(error.message);

    const payload = {
      ok: true,
      timestamp: new Date().toISOString(),
      mes,
      faturamento: dados.vendas.faturamento,
      lucro_operacao_realizado: dados.resultado.realizado.lucro_operacao,
    };
    console.log('[cron fechamento]', JSON.stringify(payload));
    return NextResponse.json(payload);
  } catch (e) {
    console.error(`[cron fechamento] falha ao gerar o fechamento de ${mes}`, e);
    return NextResponse.json(
      { ok: false, mes, erro: e instanceof Error ? e.message : 'Erro interno' },
      { status: 500 },
    );
  }
}
