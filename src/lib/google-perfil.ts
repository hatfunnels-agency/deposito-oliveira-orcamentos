// Perfil da Empresa no Google (Google Business Profile API). Server-only.
//
// O que este arquivo faz na conta do Google: le avaliacoes, RESPONDE
// avaliacao e PUBLICA novidade. Nada aqui apaga avaliacao, resposta ou
// publicacao, nem altera nome, endereco, categoria ou horario do perfil.
//
// So funciona depois que o Google libera o projeto para a API (pedido feito
// em 21/12/2026) e que um admin autoriza em /api/google-perfil/auth. O
// refresh token fica em google_perfil_tokens, como o do Bling.

import { supabaseAdmin } from '@/lib/supabase';
import { PLACE_ID_DEPOSITO } from '@/lib/maps-posicao';

const CLIENT_ID = process.env.GOOGLE_PERFIL_CLIENT_ID || process.env.GOOGLE_ADS_CLIENT_ID || '';
const CLIENT_SECRET = process.env.GOOGLE_PERFIL_CLIENT_SECRET || process.env.GOOGLE_ADS_CLIENT_SECRET || '';
const ESCOPO = 'https://www.googleapis.com/auth/business.manage';
const V4 = 'https://mybusiness.googleapis.com/v4';

export function perfilConfigurado(): boolean {
  return Boolean(CLIENT_ID && CLIENT_SECRET);
}

// Sem cliente OAuth proprio (GOOGLE_PERFIL_CLIENT_ID), o sistema usa o
// cliente do Google Ads, que e do tipo "app para computador". Esse tipo so
// aceita retorno para o proprio computador (loopback): depois de autorizar,
// o navegador cai numa pagina que nao abre, e o admin cola o endereco dela
// na tela de autorizacao. Com cliente Web proprio, o retorno e direto.
export const MODO_COLAR = !process.env.GOOGLE_PERFIL_CLIENT_ID;
const RETORNO_LOOPBACK = 'http://127.0.0.1:8765/';

export function redirectUri(origem: string): string {
  if (MODO_COLAR) return RETORNO_LOOPBACK;
  const base = (process.env.NEXT_PUBLIC_APP_URL || origem).replace(/\/$/, '');
  return `${base}/api/google-perfil/callback`;
}

export function urlDeAutorizacao(origem: string, state: string): string {
  const p = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(origem),
    response_type: 'code',
    scope: ESCOPO,
    access_type: 'offline',
    prompt: 'consent',           // garante refresh token mesmo em reautorizacao
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p.toString()}`;
}

async function guardar(chave: string, valor: string): Promise<void> {
  const { error } = await supabaseAdmin.from('google_perfil_tokens')
    .upsert({ chave, valor, atualizado_em: new Date().toISOString() }, { onConflict: 'chave' });
  if (error) throw new Error(error.message);
}

async function ler(chave: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from('google_perfil_tokens').select('valor').eq('chave', chave).maybeSingle();
  return data?.valor ? String(data.valor) : null;
}

export async function trocarCodigo(code: string, origem: string): Promise<void> {
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
      redirect_uri: redirectUri(origem), grant_type: 'authorization_code',
    }),
    cache: 'no-store',
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data?.refresh_token) {
    throw new Error(`Google nao devolveu o token (${resp.status}): ${String(data?.error_description || data?.error || 'sem refresh token')}`);
  }
  await guardar('refresh_token', String(data.refresh_token));
  // Local e descoberto de novo na proxima chamada: a conta pode ter mudado.
  await supabaseAdmin.from('google_perfil_tokens').delete().eq('chave', 'local');
}

export async function perfilConectado(): Promise<boolean> {
  return perfilConfigurado() && Boolean(await ler('refresh_token'));
}

async function accessToken(): Promise<string> {
  const refresh = await ler('refresh_token');
  if (!refresh) throw new Error('Perfil da Empresa nao autorizado (abra /api/google-perfil/auth).');
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: refresh, grant_type: 'refresh_token' }),
    cache: 'no-store',
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data?.access_token) throw new Error(`OAuth do Perfil da Empresa falhou (${resp.status}): ${String(data?.error_description || data?.error || '')}`);
  return String(data.access_token);
}

async function chamar<T = any>(token: string, url: string, init: RequestInit = {}): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    cache: 'no-store',
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok) throw new Error(`Perfil da Empresa HTTP ${resp.status}: ${JSON.stringify(data).slice(0, 400)}`);
  return data as T;
}

// "accounts/123/locations/456" do perfil do deposito, achado pelo place_id.
async function localDoDeposito(token: string): Promise<string> {
  const salvo = await ler('local');
  if (salvo) return salvo;
  const contas = await chamar<{ accounts?: Array<{ name: string }> }>(token, 'https://mybusinessaccountmanagement.googleapis.com/v1/accounts');
  for (const c of contas.accounts || []) {
    let pageToken = '';
    for (let i = 0; i < 10; i++) {
      const q = new URLSearchParams({ readMask: 'name,title,metadata', pageSize: '100' });
      if (pageToken) q.set('pageToken', pageToken);
      const r = await chamar<{ locations?: Array<{ name: string; metadata?: { placeId?: string } }>; nextPageToken?: string }>(
        token, `https://mybusinessbusinessinformation.googleapis.com/v1/${c.name}/locations?${q.toString()}`);
      const achado = (r.locations || []).find(l => l.metadata?.placeId === PLACE_ID_DEPOSITO);
      if (achado) {
        const local = `${c.name}/${achado.name}`;      // accounts/x + locations/y
        await guardar('local', local);
        return local;
      }
      pageToken = r.nextPageToken || '';
      if (!pageToken) break;
    }
  }
  throw new Error('A conta autorizada nao administra o perfil do deposito (place_id nao encontrado).');
}

const NOTAS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

export interface AvaliacaoGoogle {
  review_id: string;
  autor: string;
  nota: number | null;
  comentario: string | null;
  criada_em: string | null;
  resposta: string | null;
  respondida_em: string | null;
}

export async function listarAvaliacoes(): Promise<AvaliacaoGoogle[]> {
  const token = await accessToken();
  const local = await localDoDeposito(token);
  const todas: AvaliacaoGoogle[] = [];
  let pageToken = '';
  for (let i = 0; i < 20; i++) {
    const q = new URLSearchParams({ pageSize: '50', orderBy: 'updateTime desc' });
    if (pageToken) q.set('pageToken', pageToken);
    const r = await chamar<{ reviews?: Array<Record<string, any>>; nextPageToken?: string }>(token, `${V4}/${local}/reviews?${q.toString()}`);
    for (const a of r.reviews || []) {
      todas.push({
        review_id: String(a.reviewId),
        autor: String(a.reviewer?.displayName ?? ''),
        nota: NOTAS[String(a.starRating)] ?? null,
        comentario: a.comment ? String(a.comment) : null,
        criada_em: a.createTime ? String(a.createTime) : null,
        resposta: a.reviewReply?.comment ? String(a.reviewReply.comment) : null,
        respondida_em: a.reviewReply?.updateTime ? String(a.reviewReply.updateTime) : null,
      });
    }
    pageToken = r.nextPageToken || '';
    if (!pageToken) break;
  }
  return todas;
}

export async function responderAvaliacao(reviewId: string, texto: string): Promise<void> {
  const token = await accessToken();
  const local = await localDoDeposito(token);
  await chamar(token, `${V4}/${local}/reviews/${encodeURIComponent(reviewId)}/reply`, { method: 'PUT', body: JSON.stringify({ comment: texto }) });
}

export async function publicarNovidade(texto: string): Promise<string | null> {
  const token = await accessToken();
  const local = await localDoDeposito(token);
  const r = await chamar<{ name?: string }>(token, `${V4}/${local}/localPosts`, {
    method: 'POST',
    body: JSON.stringify({ languageCode: 'pt-BR', summary: texto, topicType: 'STANDARD' }),
  });
  return r?.name ?? null;
}
