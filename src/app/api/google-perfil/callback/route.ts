import { NextRequest, NextResponse } from 'next/server';
import { ehAdminPeloCookie } from '@/lib/sessao-cookie';
import { trocarCodigo } from '@/lib/google-perfil';

export const dynamic = 'force-dynamic';

const pagina = (titulo: string, texto: string, ok: boolean) => new NextResponse(
  `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${titulo}</title></head>
<body style="font-family:-apple-system,sans-serif;max-width:600px;margin:40px auto;padding:20px">
<h2 style="color:${ok ? '#16a34a' : '#dc2626'}">${titulo}</h2><p>${texto}</p><a href="/financeiro">Voltar à Gestão</a></body></html>`,
  { status: ok ? 200 : 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
);

// GET /api/google-perfil/callback — volta do consentimento do Google. Troca o
// codigo pelo refresh token e guarda em google_perfil_tokens. O token nunca
// aparece na pagina. So conclui para admin logado e com o `state` que esta
// sessao gerou (cookie), para ninguem ligar outra conta do Google por link.
export async function GET(request: NextRequest) {
  return concluir(request, request.nextUrl.searchParams);
}

// POST: o admin colou o endereco da pagina 127.0.0.1 (cliente OAuth de
// computador, ver MODO_COLAR em src/lib/google-perfil.ts). Mesma conferencia
// de sessao e de `state` do GET.
export async function POST(request: NextRequest) {
  let colado = '';
  try {
    colado = String((await request.formData()).get('endereco') ?? '').trim();
  } catch { /* cai no erro abaixo */ }
  let p: URLSearchParams;
  try {
    p = new URL(colado).searchParams;
  } catch {
    return pagina('Endereço inválido', 'Cole o endereço inteiro da página que não abriu, começando com http://127.0.0.1:8765.', false);
  }
  return concluir(request, p);
}

async function concluir(request: NextRequest, p: URLSearchParams) {
  if (!(await ehAdminPeloCookie(request))) return pagina('Sessão expirada', 'Faça login como administrador e tente de novo.', false);
  const esperado = request.cookies.get('google_perfil_state')?.value;
  if (!esperado || p.get('state') !== esperado) return pagina('Autorização inválida', 'O pedido não partiu desta sessão. Abra o link de autorização de novo.', false);
  if (p.get('error')) return pagina('Autorização recusada', 'O Google não liberou o acesso. Nada foi alterado.', false);
  const code = p.get('code');
  if (!code) return pagina('Autorização incompleta', 'O Google não devolveu o código. Tente de novo.', false);
  try {
    await trocarCodigo(code, request.nextUrl.origin);
    const resp = pagina('Perfil da Empresa conectado', 'O sistema já pode ler as avaliações e executar as respostas e novidades da fila. A primeira leitura roda no próximo ciclo da manhã.', true);
    resp.cookies.delete('google_perfil_state');
    return resp;
  } catch (e) {
    console.error('[google-perfil callback]', e);
    return pagina('Não consegui concluir', 'A troca do código pelo acesso falhou. Veja os logs do servidor e tente de novo.', false);
  }
}
