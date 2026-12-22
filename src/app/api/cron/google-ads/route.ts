import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { supabaseAdmin } from '@/lib/supabase';
import { googleAdsConfigurado } from '@/lib/google-ads';
import { campanhasPorDia, negativarTermo, reduzirVerba, termosDeBusca } from '@/lib/google-ads-relatorio';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// Teto por execucao; o assistente enfileira, quem limita e este codigo.
const MAX_NEGATIVACOES_POR_EXECUCAO = 10;

// Data AAAA-MM-DD em Sao Paulo, `dias` atras.
function diaSP(dias: number): string {
  const d = new Date(Date.now() - 3 * 3600 * 1000 - dias * 86400 * 1000);
  return d.toISOString().slice(0, 10);
}

// GET /api/cron/google-ads
// Vercel cron (vercel.json, todo dia 09:45 UTC = 06:45 BRT). Auth via Bearer
// CRON_SECRET, mesmo padrao de /api/cron/financeiro.
//
// Copia para o banco o que o assistente de campanhas (tarefa agendada no
// Claude, docs/financeiro.md secao 13) precisa ler, porque ele so alcanca o
// banco: gasto e resultado por campanha por dia, e os termos de busca dos
// ultimos 30 dias.
//
// Depois executa a fila google_ads_acoes (status 'pendente'), que o assistente
// preenche pela funcao assistente_google_ads_acao: REDUZIR verba diaria e
// NEGATIVAR termo. Sao as unicas alteracoes na conta; aumentar verba, criar,
// pausar ou apagar campanha e mudar lance nao existem aqui.
//
// Regrava os ultimos 14 dias a cada execucao: a conversao offline ("Venda
// Confirmada") chega dias depois do clique e o Google reatribui para tras.
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) console.error('[cron google-ads] CRON_SECRET nao configurada no servidor');
  const esperado = Buffer.from(`Bearer ${cronSecret ?? ''}`);
  const recebido = Buffer.from(request.headers.get('authorization') ?? '');
  if (!cronSecret || recebido.length !== esperado.length || !timingSafeEqual(recebido, esperado)) {
    return new NextResponse('Unauthorized', { status: 401 });
  }
  if (!googleAdsConfigurado()) {
    return NextResponse.json({ ok: false, erro: 'google ads nao configurado' }, { status: 503 });
  }

  const ontem = diaSP(1);
  const agora = new Date().toISOString();
  try {
    const dias = await campanhasPorDia(diaSP(14), ontem);
    if (dias.length) {
      const { error } = await supabaseAdmin
        .from('google_ads_campanhas_dia')
        .upsert(dias.map((d) => ({ ...d, atualizado_em: agora })), { onConflict: 'data,campanha_id' });
      if (error) throw new Error(error.message);
    }

    // Termos: retrato dos ultimos 30 dias. Falha aqui nao derruba as campanhas.
    let termosGravados = 0;
    let erroTermos: string | null = null;
    try {
      const inicio = diaSP(30);
      const termos = await termosDeBusca(inicio, ontem);
      const { error: errDel } = await supabaseAdmin.from('google_ads_termos').delete().neq('termo', '');
      if (errDel) throw new Error(errDel.message);
      if (termos.length) {
        const { error } = await supabaseAdmin.from('google_ads_termos').insert(
          termos.map((t) => ({ ...t, periodo_inicio: inicio, periodo_fim: ontem, atualizado_em: agora })),
        );
        if (error) throw new Error(error.message);
      }
      termosGravados = termos.length;
    } catch (e) {
      erroTermos = e instanceof Error ? e.message : 'erro nos termos';
      console.error('[cron google-ads] termos de busca', e);
    }

    // ----- fila de acoes do assistente -----
    const acoes = { feitas: 0, erros: [] as string[] };
    const { data: fila, error: errFila } = await supabaseAdmin.from('google_ads_acoes')
      .select('id, tipo, campanha_id, termo, correspondencia, valor').eq('status', 'pendente')
      .order('criado_em', { ascending: true }).limit(50);
    if (errFila) acoes.erros.push(errFila.message);
    let negativadas = 0;
    for (const a of fila || []) {
      const fechar = (status: 'feito' | 'erro', detalhe: string | null, antes: unknown = null) =>
        supabaseAdmin.from('google_ads_acoes').update({ status, detalhe, antes, executado_em: new Date().toISOString() }).eq('id', a.id);
      try {
        if (a.tipo === 'reduzir_verba') {
          const anterior = await reduzirVerba(String(a.campanha_id), Number(a.valor));
          await fechar('feito', null, { orcamento_diario: anterior });
        } else if (a.tipo === 'negativar_termo') {
          if (negativadas >= MAX_NEGATIVACOES_POR_EXECUCAO) continue;      // fica pendente pra amanha
          await negativarTermo(String(a.campanha_id), String(a.termo), a.correspondencia === 'EXACT' ? 'EXACT' : 'PHRASE');
          negativadas++;
          await fechar('feito', null);
        } else {
          await fechar('erro', `tipo desconhecido: ${a.tipo}`);
          continue;
        }
        acoes.feitas++;
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'erro';
        acoes.erros.push(`${a.tipo} ${a.id}: ${msg}`);
        await fechar('erro', msg.slice(0, 500));
      }
    }

    const payload = { ok: true, timestamp: agora, linhas_campanha: dias.length, termos: termosGravados, erro_termos: erroTermos, acoes };
    console.log('[cron google-ads]', JSON.stringify(payload));
    return NextResponse.json(payload);
  } catch (e) {
    console.error('[cron google-ads] falha', e);
    return NextResponse.json({ ok: false, erro: e instanceof Error ? e.message : 'Erro interno' }, { status: 500 });
  }
}
