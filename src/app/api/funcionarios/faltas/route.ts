import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { exigirAdmin } from '@/lib/auth-admin';
import { type TipoFalta } from '@/lib/folha';

export const dynamic = 'force-dynamic';

const TIPOS: TipoFalta[] = ['falta', 'meio_periodo', 'justificada'];

/**
 * POST /api/funcionarios/faltas — { funcionario_id, data, tipo?, desconta_dsr?, descricao? }
 * Anota a falta em aberto. O desconto e calculado no pagamento do periodo
 * que contem a data (src/lib/folha.ts, descontoFaltas).
 */
export async function POST(request: NextRequest) {
  const negado = await exigirAdmin(request);
  if (negado) return negado;
  try {
    const body = await request.json();
    if (!body.funcionario_id) return NextResponse.json({ error: 'Escolha o funcionário.' }, { status: 400 });
    if (typeof body.data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.data)) {
      return NextResponse.json({ error: 'Data da falta inválida.' }, { status: 400 });
    }
    const tipo = (body.tipo ?? 'falta') as TipoFalta;
    if (!TIPOS.includes(tipo)) return NextResponse.json({ error: 'Tipo de falta inválido.' }, { status: 400 });

    const { data: f } = await supabaseAdmin
      .from('funcionarios').select('id').eq('id', body.funcionario_id).maybeSingle();
    if (!f) return NextResponse.json({ error: 'Funcionário não encontrado.' }, { status: 404 });

    // Falta num periodo ja pago nao entra mais no desconto: avisa em vez de
    // deixar ela "perdida" em aberto ate o proximo pagamento.
    const { data: ult } = await supabaseAdmin
      .from('funcionario_pagamentos')
      .select('periodo_fim')
      .eq('funcionario_id', f.id)
      .order('periodo_fim', { ascending: false })
      .limit(1)
      .maybeSingle();
    const periodoPago = !!ult && body.data <= ult.periodo_fim;

    const { data, error } = await supabaseAdmin
      .from('funcionario_faltas')
      .insert({
        funcionario_id: f.id,
        data: body.data,
        tipo,
        desconta_dsr: tipo !== 'justificada' && Boolean(body.desconta_dsr),
        descricao: String(body.descricao ?? '').trim() || null,
      })
      .select()
      .single();
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'Já existe falta registrada nesse dia.' }, { status: 409 });
      throw error;
    }
    return NextResponse.json({ ...data, aviso: periodoPago ? 'Esse dia é de um período já pago: o desconto vai entrar no próximo pagamento.' : null });
  } catch (e) {
    console.error('Erro em POST /api/funcionarios/faltas:', e);
    return NextResponse.json({ error: 'Erro ao registrar falta' }, { status: 500 });
  }
}

/** DELETE /api/funcionarios/faltas?id= — so falta em aberto (ja descontada nao se apaga). */
export async function DELETE(request: NextRequest) {
  const negado = await exigirAdmin(request);
  if (negado) return negado;
  try {
    const id = request.nextUrl.searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'id obrigatório' }, { status: 400 });
    const { data, error } = await supabaseAdmin
      .from('funcionario_faltas')
      .delete()
      .eq('id', id)
      .is('pagamento_id', null)
      .select('id');
    if (error) throw error;
    if (!data?.length) {
      return NextResponse.json({ error: 'Falta já descontada num pagamento (ou não encontrada). Desfaça o pagamento antes.' }, { status: 409 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error('Erro em DELETE /api/funcionarios/faltas:', e);
    return NextResponse.json({ error: 'Erro ao apagar falta' }, { status: 500 });
  }
}
