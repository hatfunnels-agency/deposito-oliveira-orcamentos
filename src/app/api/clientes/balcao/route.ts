import { NextResponse } from 'next/server';
import { obterConsumidorBalcao } from '@/lib/consumidor-balcao';

export const dynamic = 'force-dynamic';

// GET /api/clientes/balcao — devolve (criando na primeira vez) o cadastro
// unico "Consumidor balcão", usado na venda de balcao sem telefone.
export async function GET() {
  const cli = await obterConsumidorBalcao();
  if (!cli) return NextResponse.json({ error: 'Não foi possível abrir o cadastro de balcão' }, { status: 500 });
  return NextResponse.json(cli);
}
