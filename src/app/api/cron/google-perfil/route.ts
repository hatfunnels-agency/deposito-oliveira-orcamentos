import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { supabaseAdmin } from '@/lib/supabase';
import { listarAvaliacoes, perfilConectado, publicarNovidade, responderAvaliacao } from '@/lib/google-perfil';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// Limites fixos: o assistente enfileira, quem decide o teto e este codigo.
const MAX_RESPOSTAS_POR_EXECUCAO = 10;
const MAX_NOVIDADES_POR_7_DIAS = 2;

// GET /api/cron/google-perfil
// Vercel cron (vercel.json, todo dia 10:00 UTC = 07:00 BRT). Auth via Bearer
// CRON_SECRET. Sem autorizacao do Perfil da Empresa, nao faz nada.
//
// 1) Copia as avaliacoes para maps_avaliacoes (o assistente de Google Maps,
//    tarefa agendada no Claude, so alcanca o banco).
// 2) Executa a fila maps_acoes com status 'pendente': responder avaliacao e
//    publicar novidade. Acao 'aguardando_aprovacao' (avaliacao de 3 estrelas
//    ou menos) nao sai daqui ate o dono aprovar.
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) console.error('[cron google-perfil] CRON_SECRET nao configurada no servidor');
  const esperado = Buffer.from(`Bearer ${cronSecret ?? ''}`);
  const recebido = Buffer.from(request.headers.get('authorization') ?? '');
  if (!cronSecret || recebido.length !== esperado.length || !timingSafeEqual(recebido, esperado)) {
    return new NextResponse('Unauthorized', { status: 401 });
  }
  if (!(await perfilConectado())) {
    return NextResponse.json({ ok: true, conectado: false });
  }

  const agora = new Date().toISOString();
  const resumo = { ok: true, conectado: true, avaliacoes: 0, respondidas: 0, publicadas: 0, erros: [] as string[] };

  // ----- 1) avaliacoes -----
  let respondidasNoGoogle = new Set<string>();
  try {
    const avaliacoes = await listarAvaliacoes();
    resumo.avaliacoes = avaliacoes.length;
    respondidasNoGoogle = new Set(avaliacoes.filter(a => a.resposta).map(a => a.review_id));
    if (avaliacoes.length) {
      const { error } = await supabaseAdmin.from('maps_avaliacoes')
        .upsert(avaliacoes.map(a => ({ ...a, atualizado_em: agora })), { onConflict: 'review_id' });
      if (error) throw new Error(error.message);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'erro';
    console.error('[cron google-perfil] avaliacoes', e);
    // Sem a leitura nao da pra saber o que ja foi respondido: nao executa a fila.
    return NextResponse.json({ ...resumo, ok: false, erros: [`avaliacoes: ${msg}`] }, { status: 502 });
  }

  // ----- 2) fila -----
  const { data: fila, error: errFila } = await supabaseAdmin.from('maps_acoes')
    .select('id, tipo, review_id, texto').eq('status', 'pendente').order('criado_em', { ascending: true }).limit(50);
  if (errFila) return NextResponse.json({ ...resumo, ok: false, erros: [errFila.message] }, { status: 500 });

  const seteDias = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
  const { count: novidadesRecentes } = await supabaseAdmin.from('maps_acoes')
    .select('id', { count: 'exact', head: true }).eq('tipo', 'publicar_novidade').eq('status', 'feito').gte('executado_em', seteDias);
  let novidades = novidadesRecentes ?? 0;

  const fechar = async (id: string, status: 'feito' | 'erro' | 'descartado', detalhe: string | null) => {
    await supabaseAdmin.from('maps_acoes').update({ status, detalhe, executado_em: new Date().toISOString() }).eq('id', id);
  };

  for (const a of fila || []) {
    try {
      if (a.tipo === 'responder_avaliacao') {
        if (!a.review_id) { await fechar(a.id, 'erro', 'sem review_id'); continue; }
        // Alguem ja respondeu no Google: nao sobrescreve.
        if (respondidasNoGoogle.has(a.review_id)) { await fechar(a.id, 'descartado', 'avaliacao ja tinha resposta no Google'); continue; }
        if (resumo.respondidas >= MAX_RESPOSTAS_POR_EXECUCAO) continue;   // fica pendente pra amanha
        await responderAvaliacao(a.review_id, a.texto);
        await fechar(a.id, 'feito', null);
        resumo.respondidas++;
      } else if (a.tipo === 'publicar_novidade') {
        if (novidades >= MAX_NOVIDADES_POR_7_DIAS) continue;              // fica pendente
        const nome = await publicarNovidade(a.texto);
        await fechar(a.id, 'feito', nome);
        novidades++;
        resumo.publicadas++;
      } else {
        await fechar(a.id, 'erro', `tipo desconhecido: ${a.tipo}`);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'erro';
      resumo.erros.push(`${a.tipo} ${a.id}: ${msg}`);
      await fechar(a.id, 'erro', msg.slice(0, 500));
    }
  }

  console.log('[cron google-perfil]', JSON.stringify(resumo));
  return NextResponse.json(resumo);
}
