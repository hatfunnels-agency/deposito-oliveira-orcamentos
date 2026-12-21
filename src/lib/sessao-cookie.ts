// Sessao de admin a partir do COOKIE do Supabase, para rotas /api abertas
// por navegacao (um link, um redirecionamento do Google), onde nao ha como
// mandar o header Authorization. Server-only.
import type { NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

// Mesmo nome fixo de src/proxy.ts (preso ao ref do projeto Supabase).
const COOKIE = 'sb-vfdoaocrafbcktnkhyvo-auth-token';

function lerCookie(request: NextRequest): string | null {
  const direto = request.cookies.get(COOKIE)?.value;
  if (direto) return direto;
  // Cookie grande vem em pedacos: nome.0, nome.1...
  let junto = '';
  for (let i = 0; i < 10; i++) {
    const parte = request.cookies.get(`${COOKIE}.${i}`)?.value;
    if (!parte) break;
    junto += parte;
  }
  return junto || null;
}

/** true quando o cookie traz uma sessao valida de um usuario admin ativo. */
export async function ehAdminPeloCookie(request: NextRequest): Promise<boolean> {
  const bruto = lerCookie(request);
  if (!bruto) return false;
  try {
    let texto = decodeURIComponent(bruto);
    if (texto.startsWith('base64-')) texto = Buffer.from(texto.slice(7), 'base64').toString('utf8');
    const token = JSON.parse(texto)?.access_token;
    if (!token) return false;
    const { data: { user }, error } = await supabaseAdmin.auth.getUser(String(token));
    if (error || !user) return false;
    const { data: perfil } = await supabaseAdmin.from('usuarios').select('papel, ativo').eq('id', user.id).single();
    return Boolean(perfil && perfil.ativo !== false && perfil.papel === 'admin');
  } catch {
    return false;
  }
}
