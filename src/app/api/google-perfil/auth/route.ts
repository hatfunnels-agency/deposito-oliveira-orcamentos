import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { ehAdminPeloCookie } from '@/lib/sessao-cookie';
import { MODO_COLAR, perfilConfigurado, urlDeAutorizacao } from '@/lib/google-perfil';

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
  const url = urlDeAutorizacao(request.nextUrl.origin, state);
  // Cliente de computador: o Google devolve para 127.0.0.1, que nao abre. A
  // pagina abaixo abre o consentimento em outra aba e recebe o endereco colado.
  const resp = MODO_COLAR
    ? new NextResponse(paginaColar(url), { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    : NextResponse.redirect(url);
  resp.cookies.set('google_perfil_state', state, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 600, path: '/api/google-perfil' });
  return resp;
}

function paginaColar(url: string): string {
  const href = url.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Conectar o Perfil da Empresa</title></head>
<body style="font-family:-apple-system,sans-serif;max-width:640px;margin:40px auto;padding:20px;line-height:1.5">
<h2>Conectar o Perfil da Empresa no Google</h2>
<ol>
<li><a href="${href}" target="_blank" rel="noopener">Abrir a autorização do Google</a> (abre em outra aba). Entre com a conta dona do perfil do depósito e aceite.</li>
<li>O Google vai mandar você para uma página que <b>não abre</b> (endereço começando com <code>http://127.0.0.1:8765</code>). É o esperado.</li>
<li>Copie o endereço inteiro dessa página, cole aqui e clique em Concluir. Faça isso em até 10 minutos.</li>
</ol>
<form method="post" action="/api/google-perfil/callback">
<input name="endereco" required placeholder="http://127.0.0.1:8765/?state=...&code=..." style="width:100%;padding:10px;font-size:14px;box-sizing:border-box">
<button type="submit" style="margin-top:12px;padding:10px 20px;font-size:15px">Concluir</button>
</form>
</body></html>`;
}
