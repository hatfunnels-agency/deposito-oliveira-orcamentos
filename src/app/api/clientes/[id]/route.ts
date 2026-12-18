import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import type { CompraResumo } from '@/lib/types';
import { filtrarTagsObraAtiva } from '@/lib/tags';
import { filtroTelefoneCliente, limparTelefonesExtras } from '@/lib/telefones';
import { TELEFONE_CONSUMIDOR_BALCAO } from '@/lib/consumidor-balcao';

export const dynamic = 'force-dynamic';

// GET /api/clientes/[id]
// Retorna o cliente (campos na raiz, sem wrapper) + arrays enderecos,
// tags e compras, mais os agregados total_compras/qtd_compras/ultima_compra.
export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const params = await ctx.params;
    // 1 query principal + 3 auxiliares, todas em paralelo
    const [clienteRes, enderecosRes, tagsRes, comprasRes] = await Promise.all([
      supabaseAdmin
        .from('clientes')
        .select('*')
        .eq('id', params.id)
        .single(),
      supabaseAdmin
        .from('enderecos_clientes')
        .select('id, apelido, cep, rua, numero, complemento, bairro, cidade, estado, observacoes, is_padrao, criado_em, lat, lng, geocoded_em, geocode_status')
        .eq('cliente_id', params.id)
        .order('is_padrao', { ascending: false })
        .order('criado_em', { ascending: false }),
      supabaseAdmin
        .from('cliente_tags')
        .select('tag, data_aplicacao, origem')
        .eq('cliente_id', params.id)
        .order('data_aplicacao', { ascending: false }),
      supabaseAdmin
        .from('orcamentos')
        .select('id, codigo, criado_em, data_entrega, total, status, status_pagamento, tipo_entrega')
        .eq('cliente_id', params.id)
        .not('status', 'in', '(orcamento,cancelado)'),
    ]);

    // Cliente nao encontrado (PGRST116 = nenhuma linha) vs erro real de banco
    if (clienteRes.error) {
      if (clienteRes.error.code === 'PGRST116') {
        return NextResponse.json({ error: 'Cliente não encontrado' }, { status: 404 });
      }
      console.error('Erro GET /api/clientes/[id] (cliente)', clienteRes.error);
      return NextResponse.json({ error: 'Erro ao buscar cliente' }, { status: 500 });
    }
    if (!clienteRes.data) {
      return NextResponse.json({ error: 'Cliente não encontrado' }, { status: 404 });
    }

    // Qualquer erro nas auxiliares -> 500 sem vazar a mensagem crua
    const erroAux = enderecosRes.error || tagsRes.error || comprasRes.error;
    if (erroAux) {
      console.error('Erro GET /api/clientes/[id] (auxiliares)', erroAux);
      return NextResponse.json({ error: 'Erro ao buscar dados do cliente' }, { status: 500 });
    }

    // compras: monta o resumo, ordena por data DESC e agrega os totais.
    // `data` usa data_entrega quando existir, senao criado_em.
    const compras: CompraResumo[] = (comprasRes.data || [])
      .map(c => ({
        id: c.id as string,
        codigo: (c.codigo as string | null) ?? null,
        data: (c.data_entrega as string | null) || (c.criado_em as string),
        total: Number(c.total) || 0,
        status: c.status as string,
        status_pagamento: (c.status_pagamento as string | null) ?? null,
        tipo_entrega: (c.tipo_entrega as string | null) ?? null,
      }))
      .sort((a, b) => new Date(b.data).getTime() - new Date(a.data).getTime());

    const total_compras = compras.reduce((soma, c) => soma + c.total, 0);
    const qtd_compras = compras.length;
    const ultima_compra = compras.length > 0 ? compras[0].data : null;

    // Compute-on-read: obra_ativa so aparece se a ultima compra foi ha <= 30 dias
    const tags = filtrarTagsObraAtiva(tagsRes.data || [], ultima_compra);

    // Campos do cliente na raiz (sem wrapper) — mantem compat com callers atuais
    return NextResponse.json({
      ...clienteRes.data,
      total_compras,
      qtd_compras,
      ultima_compra,
      enderecos: enderecosRes.data || [],
      tags,
      compras,
    });
  } catch (e) {
    console.error('Erro GET /api/clientes/[id]', e);
    return NextResponse.json({ error: 'Erro interno' }, { status: 500 });
  }
}

// Corpo aceito pelo PATCH de cliente. Todos os campos sao opcionais.
// Os campos legados de endereco continuam suportados — zero breaking change.
interface PatchClienteBody {
  // Campos legados (varias rotas ainda dependem deles)
  nome?: string;
  telefone?: string;
  cep?: string;
  endereco?: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  cidade?: string;
  estado?: string;
  recebedor?: string;
  // Campos novos (CRM Fase 1A)
  email?: string;
  notas_contexto?: string;
  data_followup?: string;
  // Outros telefones (numero antigo etc.) — so pra reconhecer o cliente
  telefones_extras?: string[];
}

// Campos legados repassados direto (telefone tem normalizacao propria)
const CAMPOS_LEGADOS = [
  'nome', 'cep', 'endereco', 'numero', 'complemento',
  'bairro', 'cidade', 'estado', 'recebedor',
] as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_NOTAS = 2000;

// PATCH /api/clientes/[id]
// Atualiza um cliente. Aceita os campos legados e os 3 novos campos do CRM.
export async function PATCH(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const params = await ctx.params;
    const body = (await request.json()) as PatchClienteBody;

    // Cadastro unico "Consumidor balcao" nao se edita: ele e de todas as
    // vendas sem telefone, entao trocar o nome trocava o cliente de todos os
    // pedidos de balcao (18/12/2026, virou "CASA AMARAL").
    {
      const { data: alvo } = await supabaseAdmin.from('clientes').select('telefone').eq('id', params.id).single();
      if (alvo?.telefone === TELEFONE_CONSUMIDOR_BALCAO) {
        return NextResponse.json(
          { error: 'O "Consumidor balcão" é um cadastro único e não pode ser editado. Para um cliente com nome e telefone, cadastre um cliente novo.' },
          { status: 409 },
        );
      }
    }

    // ---- Validacoes (ANTES de qualquer chamada ao Supabase) ----

    // email: se fornecido e nao vazio, valida formato (tem @ e . depois do @)
    if (typeof body.email === 'string' && body.email !== '') {
      if (!EMAIL_RE.test(body.email)) {
        return NextResponse.json(
          { error: 'Email inválido', campo: 'email', valor_recebido: body.email },
          { status: 400 },
        );
      }
    }

    // notas_contexto: se fornecido, respeita o limite de 2000 caracteres
    if (typeof body.notas_contexto === 'string' && body.notas_contexto.length > MAX_NOTAS) {
      return NextResponse.json(
        {
          error: 'Notas de contexto muito longas (máx 2000 caracteres)',
          tamanho_recebido: body.notas_contexto.length,
        },
        { status: 400 },
      );
    }

    // data_followup: se fornecido e nao vazio, valida o formato YYYY-MM-DD
    if (typeof body.data_followup === 'string' && body.data_followup !== '') {
      if (!DATA_RE.test(body.data_followup)) {
        return NextResponse.json(
          {
            error: 'Data de followup inválida (formato YYYY-MM-DD esperado)',
            valor_recebido: body.data_followup,
          },
          { status: 400 },
        );
      }
    }

    // ---- Monta o update ----
    const update: Record<string, unknown> = {};

    for (const campo of CAMPOS_LEGADOS) {
      if (body[campo] !== undefined) update[campo] = body[campo];
    }

    // telefone legado: normaliza para digitos (mesma regra do POST/upsert)
    if (body.telefone !== undefined) {
      update.telefone = String(body.telefone).replace(/\D/g, '');
      if (String(update.telefone).length < 10) {
        return NextResponse.json({ error: 'Telefone inválido (DDD + número)' }, { status: 400 });
      }
    }

    // Outros telefones. Trocar o principal guarda o antigo aqui sozinho —
    // e o caso "cliente trocou de numero": o antigo continua reconhecendo a
    // pessoa (pedido digitado com ele, resposta vinda dele) sem cadastro novo.
    if (body.telefones_extras !== undefined || update.telefone !== undefined) {
      const { data: atual } = await supabaseAdmin
        .from('clientes').select('telefone, telefones_extras').eq('id', params.id).maybeSingle();
      if (!atual) return NextResponse.json({ error: 'Cliente não encontrado' }, { status: 404 });
      const principal = String(update.telefone ?? atual.telefone ?? '');
      let lista: unknown[] = body.telefones_extras !== undefined
        ? body.telefones_extras
        : (atual.telefones_extras || []);
      if (update.telefone !== undefined && atual.telefone && atual.telefone !== principal) {
        lista = [...lista, atual.telefone];
      }
      const extras = limparTelefonesExtras(lista, principal);

      // Um numero, um cliente: se outro cadastro ja usa algum desses
      // numeros, avisa quem e (provavel duplicado a juntar) em vez de gravar.
      for (const tel of [principal, ...extras]) {
        const { data: outro } = await supabaseAdmin
          .from('clientes').select('id, nome')
          .or(filtroTelefoneCliente(tel)).neq('id', params.id).limit(1).maybeSingle();
        if (outro) {
          return NextResponse.json(
            { error: `O número ${tel} já está no cadastro de "${outro.nome}"`, cliente_conflito: outro },
            { status: 409 },
          );
        }
      }
      update.telefones_extras = extras;
    }

    // Campos novos: string vazia limpa o campo (NULL); nunca grava "" literal
    if (body.email !== undefined) {
      update.email = body.email === '' ? null : body.email;
    }
    if (body.notas_contexto !== undefined) {
      update.notas_contexto = body.notas_contexto === '' ? null : body.notas_contexto;
    }
    if (body.data_followup !== undefined) {
      update.data_followup = body.data_followup === '' ? null : body.data_followup;
    }

    if (Object.keys(update).length === 0) {
      return NextResponse.json({ error: 'Nenhum campo para atualizar' }, { status: 400 });
    }

    update.atualizado_em = new Date().toISOString();

    // ---- Persiste ----
    const { data, error } = await supabaseAdmin
      .from('clientes')
      .update(update)
      .eq('id', params.id)
      .select('*');

    if (error) {
      // Traduz erros conhecidos do Postgres sem vazar a mensagem crua
      if (error.code === '23505') {
        return NextResponse.json(
          { error: 'Telefone já cadastrado em outro cliente' },
          { status: 409 },
        );
      }
      if (error.code === '22007' || error.code === '22008') {
        return NextResponse.json(
          { error: 'Data de followup inválida (formato YYYY-MM-DD esperado)' },
          { status: 400 },
        );
      }
      console.error('Erro PATCH /api/clientes/[id]', error);
      return NextResponse.json({ error: 'Erro ao atualizar cliente' }, { status: 500 });
    }

    if (!data || data.length === 0) {
      return NextResponse.json({ error: 'Cliente não encontrado' }, { status: 404 });
    }

    // Espelha contexto/data-de-follow-up pro GHL (non-blocking) quando esses
    // campos mudam — alimenta os workflows de mensagem automatica.
    if (body.notas_contexto !== undefined || body.data_followup !== undefined) {
      try {
        const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://orcamentos.depositooliveira.com';
        fetch(`${appUrl}/api/ghl/sync-cliente`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cliente_id: params.id }),
          cache: 'no-store',
        }).catch(e => console.log('[GHL Sync Cliente] falha (nao bloqueante):', e));
      } catch (e) {
        console.log('[GHL Sync Cliente] falha (nao bloqueante):', e);
      }
    }

    return NextResponse.json(data[0]);
  } catch (e) {
    console.error('Erro PATCH /api/clientes/[id]', e);
    return NextResponse.json({ error: 'Erro interno' }, { status: 500 });
  }
}
