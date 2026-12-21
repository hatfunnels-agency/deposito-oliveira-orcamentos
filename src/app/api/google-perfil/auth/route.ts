import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { ehAdminPeloCookie } from '@/lib/sessao-cookie';
import { perfilConfigurado, urlDeAutorizacao } from '@/lib/google-perfil';

export const dynamic = 'force-dynamic';

// GET /api/google-perfil/auth — abre o consentimento do Google para o
// sistema gerenciar o Perfil da Empresa (responder avaliacao, publicar
// novidade). So admin logado; aberto por link, entao a sessao vem do cookie.
export async function GET(request: NextRequest) {
  if (!(await ehAdminPeloCookie(request))) {
    return NextResponse.redirect(new URL('/login', request.url));
  }
  if (!perfilConfigurado()) {
    return NextResponse.json({ error: 'GOOGLE_PERFIL_CLIENT_ID/SECRET nao configurados' }, { status: 500 });
  }
  const state = randomBytes(16).toString('hex');
  const resp = NextResponse.redirect(urlDeAutorizacao(request.nextUrl.origin, state));
  resp.cookies.set('google_perfil_state', state, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 600, path: '/api/google-perfil' });
  return resp;
}
