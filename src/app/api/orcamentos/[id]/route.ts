import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { aplicarTagObraAtiva } from '@/lib/cliente-tags-server';
import { aplicarBaixaItem, ehCommitted, reverterBaixaItem } from '@/lib/estoque-baixa';
import { aplicarBaixaFerro, reverterBaixaFerro } from '@/lib/baixa-ferro';
import { criarEnderecoCliente, CAMPOS_ENDERECO } from '@/lib/enderecos';
import { clienteIdPorTelefoneExtra } from '@/lib/telefones';
import { ehSemTelefone, TELEFONE_CONSUMIDOR_BALCAO } from '@/lib/consumidor-balcao';

export async function GET(
    request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
  ) {
    try {
          const params = await ctx.params;
          const { data, error } = await supabaseAdmin
            .from('orcamentos')
            .select(`
                    id, codigo, tipo_entrega, valor_frete, subtotal, total,
                            desconto_percentual, desconto_valor,
                            status, observacoes, criado_em, atualizado_em,
                            perdido_em, motivo_perda, motivo_sem_data,
                                    data_entrega, periodo_entrega, confirmacao_status, data_retirada, fonte, forma_pagamento,
                                            status_pagamento, valor_pago, condicao_pagamento, vencimento,
                                            entregue_sem_pagamento, entregue_sem_pagamento_em,
                                            ferragem_status,
                                            data_entrega_original, reagendamentos, bling_pedido_id, motorista_id, leva_id, endereco_id,
                                                    clientes (
                                                              id, nome, telefone, cep, endereco, bairro, cidade, estado,
                                                                        numero, complemento, recebedor
                                                                                ),
                                                                                        endereco_completo:enderecos_clientes (
                                                                                                  id, cep, rua, numero, complemento, bairro, cidade, estado, lat, lng
                                                                                                                ),
                                                                                        orcamento_itens (
                                                                                                  id, produto_id, produto_nome, quantidade, quantidade_entregue, unidade,
                                                                                                            preco_unitario, preco_custo, subtotal,
                                                                                                            laje_detalhes (
                                                                                                                      comprimento, largura, area_m2, vao_livre, uso, tem_viga_intermediaria
                                                                                                                            ),
                                                                                                            ferragem_consumo (
                                                                                                                      tipo_ferro, metros
                                                                                                                            )
                                                                                                                    )
                                                                                                                          `)
            .eq('id', params.id)
            .single();

      if (error || !data) {
              return NextResponse.json({ error: 'Orcamento nao encontrado' }, { status: 404 });
      }

      return NextResponse.json(data);
    } catch (error) {
          console.error('Erro ao buscar orcamento:', error);
          return NextResponse.json({ error: 'Erro interno' }, { status: 500 });
    }
}

export async function PATCH(
    request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
  ) {
    try {
          const params = await ctx.params;
          const body = await request.json();
          // Destructuring sem cast pra preservar `any` implicito (estilo
          // do codebase pre-Step 3). O cast `Record<string, unknown>`
          // que estava aqui forcava cliente_telefone/itens/etc. a
          // unknown e quebrava .replace/.length/.map na build de TS.
          // Narrowing pra endereco_id e feito via typeof/=== checks
          // mais abaixo.
          const {
                  status, observacoes, tipo_entrega, valor_frete, subtotal, total,
                  data_entrega, data_retirada, fonte, itens, forma_pagamento,
                  condicao_pagamento, vencimento, entregue_sem_pagamento,
                  ferragem_status,
                  desconto_percentual, desconto_valor,
                  cliente_nome, cliente_telefone, cliente_recebedor,
                  bling_pedido_id, reagendar, motorista_id, leva_id,
                  motivo_perda, motivo_sem_data, periodo_entrega,
                  endereco_id: enderecoIdBody,
                  endereco_novo: enderecoNovoBody,
          } = body;

      // Resolve previousStatus AGORA (antes do UPDATE) pra logica de
      // baixa/devolucao saber qual era o estado anterior. Usa body
      // _previous_status se cliente mandou; senao busca do banco.
      // Tambem traz ferro_baixado (idempotencia do Batch C) na mesma
      // query — zero round-trip extra.
      let previousStatusResolvido: string | undefined = body._previous_status;
      let ferroBaixadoAtual = false;
      if (status) {
              const { data: orcAtual } = await supabaseAdmin
                .from('orcamentos')
                .select('status, ferro_baixado')
                .eq('id', params.id)
                .single();
              if (previousStatusResolvido === undefined) {
                      previousStatusResolvido = (orcAtual?.status as string | undefined) ?? undefined;
              }
              ferroBaixadoAtual = Boolean(orcAtual?.ferro_baixado);
      }

      // Consumidor balcao (cadastro unico) nao fica com venda pendente: pendente
      // = alguem vai voltar pra buscar ou pagar, e esse alguem precisa de
      // cadastro proprio (18/12/2026: compra fiado da Casa Amaral caiu aqui).
      // Se o body ja troca pra um telefone de verdade, o pedido sai do balcao.
      if (status && ['entrega_pendente', 'retirada_pendente', 'entrega_parcial', 'em_rota'].includes(String(status))
          && (!cliente_telefone || ehSemTelefone(cliente_telefone))) {
              const { data: orcCli } = await supabaseAdmin
                .from('orcamentos')
                .select('clientes(telefone)')
                .eq('id', params.id)
                .single();
              const telAtual = (orcCli as { clientes?: { telefone?: string } | null } | null)?.clientes?.telefone;
              if (telAtual === TELEFONE_CONSUMIDOR_BALCAO) {
                      return NextResponse.json(
                        { error: 'Este pedido está no "Consumidor balcão", que só aceita venda paga e levada na hora. Para retirar ou pagar depois, edite o pedido e coloque o cliente com telefone.' },
                        { status: 400 },
                      );
              }
      }

      // Resolve endereco_id final quando o caller pede pra trocar.
      // Aceita 3 formas (simetrico ao POST): endereco_id explicito (com
      // ownership check), endereco_id=null pra desvincular, ou
      // endereco_novo (cria via helper e vincula). Precedencia:
      // endereco_id > endereco_novo. Fetch do orc original e
      // compartilhado entre os 2 caminhos + validacao do Fix 2 abaixo.
      let orcOriginal:
        | { cliente_id: string | null; tipo_entrega: string | null; endereco_id: string | null }
        | null = null;
      const fetchOrcOriginal = async () => {
              if (orcOriginal) return orcOriginal;
              const { data } = await supabaseAdmin
                .from('orcamentos')
                .select('cliente_id, tipo_entrega, endereco_id')
                .eq('id', params.id)
                .single();
              orcOriginal = (data as typeof orcOriginal) ?? null;
              return orcOriginal;
      };

      // Update client info — endereco vive em enderecos_clientes (Step 4);
      // nao mais sobrescreve clientes.cep/endereco/numero/complemento aqui.
      // Recebedor permanece em clientes.* (atributo per-cliente).
      // Roda ANTES da resolucao do endereco: corrigir o telefone faz o
      // upsert cair em outro cliente (novo ou ja existente), e o endereco
      // do pedido precisa ser validado/vinculado contra esse cliente final.
      let clienteIdNovo: string | null = null;
      // Sem telefone de verdade (balcao/placeholder pdv-): mantem o cliente do
      // pedido como esta. O upsert caia num cadastro de telefone vazio.
      if (cliente_nome && cliente_telefone && !ehSemTelefone(cliente_telefone)) {
              const telefoneLimpo = cliente_telefone.replace(/\D/g, '');
              const clienteData: Record<string, unknown> = {
                        nome: cliente_nome,
                        telefone: telefoneLimpo,
                        atualizado_em: new Date().toISOString(),
              };
              if (cliente_recebedor !== undefined) clienteData.recebedor = cliente_recebedor;

            // Numero antigo (telefones_extras) volta pro mesmo cadastro.
            const idPorExtra = await clienteIdPorTelefoneExtra(telefoneLimpo);
            const { telefone: _principal, ...semTelefone } = clienteData;
            const { data: cliente } = idPorExtra
                ? await supabaseAdmin
                    .from('clientes')
                    .update(semTelefone)
                    .eq('id', idPorExtra)
                    .select('id')
                    .single()
                : await supabaseAdmin
                    .from('clientes')
                    .upsert(clienteData, { onConflict: 'telefone', ignoreDuplicates: false })
                    .select('id')
                    .single();

            if (cliente) {
                      clienteIdNovo = cliente.id as string;
            }
      }

      // Copia um endereco de outro cliente pro cliente final do pedido
      // (dedup do helper evita duplicar em edicoes repetidas). Usado quando
      // o telefone foi corrigido: o endereco ficou no cadastro antigo.
      const copiarEnderecoPara = async (enderecoId: string, clienteDestino: string) => {
              const { data: origem } = await supabaseAdmin
                .from('enderecos_clientes')
                .select('*')
                .eq('id', enderecoId)
                .single();
              if (!origem) return null;
              const dados: Record<string, unknown> = {};
              for (const campo of CAMPOS_ENDERECO) dados[campo] = (origem as Record<string, unknown>)[campo] ?? null;
              const r = await criarEnderecoCliente(clienteDestino, dados);
              if (!r.ok) {
                      console.error('[PATCH orcamentos] copiar endereco falhou', r);
                      return null;
              }
              return r.endereco.id;
      };

      let enderecoIdValidado: string | null | undefined = undefined;
      const querMexerEndereco =
        enderecoIdBody !== undefined ||
        (enderecoNovoBody && typeof enderecoNovoBody === 'object');
      if (querMexerEndereco || clienteIdNovo) {
              const orc = await fetchOrcOriginal();
              if (!orc?.cliente_id && !clienteIdNovo) {
                      return NextResponse.json({ error: 'Orcamento sem cliente' }, { status: 400 });
              }
              const clienteFinal = (clienteIdNovo ?? orc?.cliente_id) as string;
              if (enderecoIdBody === null) {
                      enderecoIdValidado = null;
              } else if (typeof enderecoIdBody === 'string' && enderecoIdBody.length > 0) {
                      const { data: end } = await supabaseAdmin
                        .from('enderecos_clientes')
                        .select('id, cliente_id')
                        .eq('id', enderecoIdBody)
                        .single();
                      // Aceita endereco do cliente final, do cliente anterior
                      // do pedido, ou o endereco que o pedido ja tinha (pedidos
                      // antigos cujo telefone foi corrigido antes deste fix).
                      const permitido = !!end && (
                        end.cliente_id === clienteFinal ||
                        end.cliente_id === orc?.cliente_id ||
                        end.id === orc?.endereco_id
                      );
                      if (!end || !permitido) {
                              return NextResponse.json(
                                { error: 'endereco_id invalido ou nao pertence ao cliente do orcamento' },
                                { status: 400 },
                              );
                      }
                      enderecoIdValidado = end.id as string;
              } else if (enderecoNovoBody && typeof enderecoNovoBody === 'object') {
                      const r = await criarEnderecoCliente(clienteFinal, enderecoNovoBody);
                      if (!r.ok) {
                              console.error('[PATCH orcamentos] criar endereco_novo falhou', r);
                              return NextResponse.json(
                                { error: 'Falha ao criar endereco novo' },
                                { status: 500 },
                              );
                      }
                      enderecoIdValidado = r.endereco.id;
              }

              // Garante que o endereco final pertence ao cliente final.
              const enderecoAlvo = enderecoIdValidado !== undefined
                ? enderecoIdValidado
                : (orc?.endereco_id ?? null);
              if (enderecoAlvo) {
                      const { data: dono } = await supabaseAdmin
                        .from('enderecos_clientes')
                        .select('cliente_id')
                        .eq('id', enderecoAlvo)
                        .single();
                      if (dono && dono.cliente_id !== clienteFinal) {
                              const copiado = await copiarEnderecoPara(enderecoAlvo, clienteFinal);
                              if (!copiado) {
                                      return NextResponse.json(
                                        { error: 'Falha ao vincular endereco ao cliente' },
                                        { status: 500 },
                                      );
                              }
                              enderecoIdValidado = copiado;
                      }
              }
      }

      // Fix 2: bloqueia PATCH que deixaria o pedido em estado invalido —
      // tipo_entrega='entrega' sem endereco_id. So valida se ESTE PATCH
      // mexeu em tipo_entrega ou endereco (caso contrario assume que o
      // estado anterior era valido OU e legacy; nao revalida).
      if (tipo_entrega !== undefined || enderecoIdValidado !== undefined) {
              const orc = await fetchOrcOriginal();
              const tipoFinal = tipo_entrega !== undefined
                ? tipo_entrega
                : (orc?.tipo_entrega ?? null);
              const enderecoFinal = enderecoIdValidado !== undefined
                ? enderecoIdValidado
                : (orc?.endereco_id ?? null);
              if (tipoFinal === 'entrega' && !enderecoFinal) {
                      return NextResponse.json(
                        { error: 'endereco_id ou endereco_novo e obrigatorio para tipo_entrega=entrega' },
                        { status: 400 },
                      );
              }
      }

      const updateData: Record<string, unknown> = {
              atualizado_em: new Date().toISOString(),
      };

      if (status) updateData.status = status;
          if (observacoes !== undefined) updateData.observacoes = observacoes;
          if (tipo_entrega !== undefined) updateData.tipo_entrega = tipo_entrega;
          // Venda confirmada que troca de retirada pra entrega (ou o contrario)
          // leva o status junto. Sem seletor de status, um pedido salvo como
          // retirada por engano e depois mudado pra entrega ficava preso em
          // Retirada Pendente — fora da aba Entregas (ORD-B563HXO, 13/10).
          // As duas sao status com estoque ja baixado: nada muda no estoque.
          if (tipo_entrega === 'entrega' || tipo_entrega === 'retirada') {
                  const statusFinal = status || (await supabaseAdmin
                    .from('orcamentos').select('status').eq('id', params.id).single()).data?.status;
                  if (tipo_entrega === 'entrega' && statusFinal === 'retirada_pendente') updateData.status = 'entrega_pendente';
                  if (tipo_entrega === 'retirada' && statusFinal === 'entrega_pendente') updateData.status = 'retirada_pendente';
          }
          if (valor_frete !== undefined) updateData.valor_frete = valor_frete;
          if (subtotal !== undefined) updateData.subtotal = subtotal;
          if (total !== undefined) updateData.total = total;
          // Ajuste (desconto): o frontend ja enviava esses campos, mas o PATCH
          // nao os gravava — o desconto so "colava" via `total` + trigger de
          // recalculo. Persistir aqui mantem os valores de desconto corretos
          // ao reabrir/editar o pedido.
          if (desconto_percentual !== undefined) updateData.desconto_percentual = desconto_percentual;
          if (desconto_valor !== undefined) updateData.desconto_valor = desconto_valor;
          if (bling_pedido_id !== undefined) updateData.bling_pedido_id = bling_pedido_id;
          if (motorista_id !== undefined) updateData.motorista_id = motorista_id;
          if (leva_id !== undefined) updateData.leva_id = leva_id;
          if (forma_pagamento !== undefined) updateData.forma_pagamento = forma_pagamento;
          if (condicao_pagamento !== undefined) updateData.condicao_pagamento = condicao_pagamento;
          if (vencimento !== undefined) updateData.vencimento = vencimento || null;
          if (entregue_sem_pagamento !== undefined) {
                  updateData.entregue_sem_pagamento = Boolean(entregue_sem_pagamento);
                  updateData.entregue_sem_pagamento_em = entregue_sem_pagamento ? new Date().toISOString() : null;
          }
          // status_pagamento NAO e mais escrito aqui: e derivado da tabela
          // `pagamentos` por trigger no Postgres. Antes esta rota forcava
          // status_pagamento='completo' sempre que status==='completo' — ou
          // seja, entregue implicava pago, e nenhum pedido entregue podia
          // aparecer como devendo. Pra marcar como pago, registre o dinheiro
          // em POST /api/pagamentos.
          if (ferragem_status !== undefined) updateData.ferragem_status = ferragem_status;
          // Orcamento perdido = status 'cancelado' + motivo. Mandar motivo_perda
          // vazio desmarca (perdido_em volta a null).
          if (motivo_perda !== undefined) {
                  updateData.motivo_perda = motivo_perda || null;
                  updateData.perdido_em = motivo_perda ? new Date().toISOString() : null;
          }
          if (enderecoIdValidado !== undefined) updateData.endereco_id = enderecoIdValidado;
          if (clienteIdNovo) updateData.cliente_id = clienteIdNovo;

      // Por que esta sem data (entrega confirmada sem dia). Ganhou data = motivo some.
      if (motivo_sem_data !== undefined) updateData.motivo_sem_data = String(motivo_sem_data || '').trim() || null;
      // Periodo da entrega (manha/tarde). null limpa.
      if (periodo_entrega !== undefined) {
              updateData.periodo_entrega = periodo_entrega === 'manha' || periodo_entrega === 'tarde' ? periodo_entrega : null;
      }
      // Reschedule logic
      if (data_entrega !== undefined) {
              updateData.data_entrega = data_entrega;
              if (data_entrega) updateData.motivo_sem_data = null;
              else updateData.periodo_entrega = null;
              // Mudou o dia: a confirmacao do cliente era para o dia antigo.
              const { data: atual } = await supabaseAdmin
                .from('orcamentos').select('data_entrega').eq('id', params.id).maybeSingle();
              if (atual && (atual.data_entrega || null) !== (data_entrega || null)) {
                      updateData.confirmacao_status = null;
                      updateData.confirmacao_enviada_em = null;
              }
              if (data_retirada !== undefined) updateData.data_retirada = data_retirada || null;
              if (fonte !== undefined) updateData.fonte = fonte;

            if (reagendar) {
                      const { data: current } = await supabaseAdmin
                        .from('orcamentos')
                        .select('data_entrega, data_entrega_original, reagendamentos, status')
                        .eq('id', params.id)
                        .single();

                if (current) {
                            if (!current.data_entrega_original && current.data_entrega) {
                                          updateData.data_entrega_original = current.data_entrega;
                            }
                            updateData.reagendamentos = (current.reagendamentos || 0) + 1;
                            if (current.status === 'ocorrencia') {
                                          updateData.status = 'entrega_pendente';
                            }
                }
            }
      }

      const { data, error } = await supabaseAdmin
            .from('orcamentos')
            .update(updateData)
            .eq('id', params.id)
            .select('id, codigo, status, atualizado_em, motorista_id, cliente_id')
            .single();

      if (error) {
              return NextResponse.json({ error: 'Erro ao atualizar orcamento' }, { status: 500 });
      }

      // Auto-tag: se este PATCH alterou o status para uma venda real,
      // marca o cliente com obra_ativa. Nao bloqueia o request.
      if (status) {
              await aplicarTagObraAtiva(
                data?.cliente_id as string | undefined,
                data?.status as string | undefined,
              );
      }

      // Stock management
      if (status) {
              const { data: orderItems } = await supabaseAdmin
                .from('orcamento_itens')
                .select('produto_nome, quantidade, produto_id')
                .eq('orcamento_id', params.id);

            const previousStatus = previousStatusResolvido;

            // Baixa de estoque na TRANSICAO non-committed -> committed.
            // Substitui a checagem antiga (status === 'entrega_pendente'
            // || 'retirada_pendente') que cobria so 2 dos 6 committed e
            // ainda duplicava em re-PATCH com mesmo status. A regra
            // ehCommitted(new) && !ehCommitted(prev) cobre todas as
            // transicoes relevantes e e idempotente. Awaited; helper
            // trata produto_id null, tipo_estoque sob_demanda etc.
            if (ehCommitted(status) && !ehCommitted(previousStatus) && orderItems && orderItems.length > 0) {
                      for (const item of orderItems) {
                              try {
                                      const r = await aplicarBaixaItem(
                                                {
                                                          produto_id: item.produto_id as string | null,
                                                          produto_nome: item.produto_nome as string,
                                                          quantidade: Number(item.quantidade),
                                                },
                                                params.id,
                                      );
                                      if (!r.ok && !('skipped' in r)) {
                                                console.error('[PATCH orcamentos] baixa falhou', item.produto_nome, r);
                                      }
                              } catch (e) {
                                      console.error('[PATCH orcamentos] excecao na baixa', item.produto_nome, e);
                              }
                      }
            }

            // Devolucao de estoque ao cancelar. As 4 transicoes
            // disparadoras (cancelado a partir de entrega_pendente,
            // entrega_parcial, retirada_pendente, em_rota) sao
            // intencionalmente as mesmas — sem expansao de escopo.
            // O helper reverterBaixaItem trata tipo_estoque
            // (sob_demanda decrementa total_vendido; estocavel
            // restaura estoque_atual + insere movimentacao
            // tipo='cancelamento'). Awaited; falha por item so loga.
            // Voltar pra 'orcamento' (venda confirmada por engano) tambem devolve
            // — mas so a partir de entrega/retirada pendente: com entrega
            // parcial ou caminhao na rua, parte do material ja saiu.
            const voltaOrcamento = status === 'orcamento' && !!previousStatus
              && ['entrega_pendente', 'retirada_pendente'].includes(previousStatus);
            if (
                      (voltaOrcamento || (
                      status === 'cancelado' &&
                      !!previousStatus &&
                      // 'ocorrencia' tambem: ja baixou estoque (COMMITTED_STATUSES) e
                      // cancelar a partir dela perdia o material.
                      ['entrega_pendente', 'entrega_parcial', 'retirada_pendente', 'em_rota', 'ocorrencia'].includes(previousStatus))) &&
                      orderItems &&
                      orderItems.length > 0
                    ) {
                      for (const item of orderItems) {
                              try {
                                      const r = await reverterBaixaItem(
                                                {
                                                          produto_id: item.produto_id as string | null,
                                                          produto_nome: item.produto_nome as string,
                                                          quantidade: Number(item.quantidade),
                                                },
                                                params.id,
                                      );
                                      if (!r.ok && !('skipped' in r)) {
                                                console.error('[PATCH orcamentos] devolucao falhou', item.produto_nome, r);
                                      }
                              } catch (e) {
                                      console.error('[PATCH orcamentos] excecao na devolucao', item.produto_nome, e);
                              }
                      }
            }

            // Batch C: baixa/reversao de FERRO. Fluxo SEPARADO do
            // aplicarBaixaItem acima — cobre 2 caminhos que o helper
            // existente nao trata: (a) itens avulsos da calculadora via
            // ferragem_consumo e (b) produtos com baixa_estoque_em_
            // produto_id (proxy). Idempotencia via orcamentos.
            // ferro_baixado — caller seta a flag depois do sucesso.
            if (ehCommitted(status) && !ferroBaixadoAtual) {
                      try {
                              const r = await aplicarBaixaFerro(params.id);
                              if (r.ok) {
                                      await supabaseAdmin
                                        .from('orcamentos')
                                        .update({ ferro_baixado: true })
                                        .eq('id', params.id);
                              } else {
                                      console.error('[PATCH orcamentos] aplicarBaixaFerro falhou', r.erro);
                              }
                      } catch (e) {
                              console.error('[PATCH orcamentos] excecao em aplicarBaixaFerro', e);
                      }
            } else if ((status === 'cancelado' || voltaOrcamento) && ferroBaixadoAtual) {
                      try {
                              const r = await reverterBaixaFerro(params.id);
                              if (r.ok) {
                                      await supabaseAdmin
                                        .from('orcamentos')
                                        .update({ ferro_baixado: false })
                                        .eq('id', params.id);
                              } else {
                                      console.error('[PATCH orcamentos] reverterBaixaFerro falhou', r.erro);
                              }
                      } catch (e) {
                              console.error('[PATCH orcamentos] excecao em reverterBaixaFerro', e);
                      }
            }
      }

      if (itens && Array.isArray(itens) && itens.length > 0) {
            // Sync item-a-item por identidade (orcamento_item_id) em vez de
            // apagar+reinserir tudo. O caminho antigo (DELETE de todos os
            // orcamento_itens + INSERT novos) quebrava dois casos de pedido com
            // entrega parcial: (1) a FK entregas_parciais_itens.orcamento_item_id
            // e NO ACTION (nao CASCADE como ferragem_consumo/laje_detalhes),
            // entao o DELETE era bloqueado pelo Postgres e o PATCH retornava 500;
            // (2) mesmo sem a FK, o reinsert gerava ids novos e zerava
            // quantidade_entregue, perdendo o historico de entrega parcial.
            //
            // Agora: itens com orcamento_item_id valido -> UPDATE no lugar
            // (preserva quantidade_entregue e a FK); sem id -> INSERT; existentes
            // ausentes do payload -> DELETE, mas so os que NAO tem entrega
            // parcial (os protegidos disparam erro claro em vez de falha muda).
            type ItemPayload = {
              orcamento_item_id?: string;
              produto_id?: string;
              produto_nome: string;
              quantidade: number;
              unidade?: string;
              preco_unitario: number;
              preco_custo?: number;
              detalhamento_ferro?: Array<{ tipo_ferro: string; metros: number }>;
              laje_detalhes?: {
                comprimento?: number | null;
                largura?: number | null;
                area_m2?: number;
                vao_livre?: number;
                uso?: string;
                tem_viga_intermediaria?: boolean;
              };
            };
            const itensPayload = itens as ItemPayload[];

            // 1) Itens atuais no banco (id + quanto ja foi entregue).
            const { data: itensAtuais, error: itensAtuaisErr } = await supabaseAdmin
              .from('orcamento_itens')
              .select('id, quantidade_entregue')
              .eq('orcamento_id', params.id);
            if (itensAtuaisErr) {
              console.error('Erro ao carregar itens atuais do orcamento:', itensAtuaisErr);
              return NextResponse.json({ error: 'Erro ao atualizar itens do orcamento' }, { status: 500 });
            }
            const atuaisMap = new Map<string, { id: string; quantidade_entregue: number }>();
            for (const it of itensAtuais || []) {
              atuaisMap.set(it.id as string, {
                id: it.id as string,
                quantidade_entregue: Number(it.quantidade_entregue) || 0,
              });
            }
            const idsAtuais = Array.from(atuaisMap.keys());

            // 2) Quais itens estao referenciados por entrega parcial (protegidos).
            const protegidos = new Set<string>();
            if (idsAtuais.length > 0) {
              const { data: refs } = await supabaseAdmin
                .from('entregas_parciais_itens')
                .select('orcamento_item_id')
                .in('orcamento_item_id', idsAtuais);
              for (const r of refs || []) protegidos.add(r.orcamento_item_id as string);
            }

            // 3) Particiona os recebidos: casados (UPDATE) vs novos (INSERT).
            const paraAtualizar: Array<{ atual: { id: string; quantidade_entregue: number }; novo: ItemPayload; idx: number }> = [];
            const paraInserir: Array<{ novo: ItemPayload; idx: number }> = [];
            const idsRecebidos = new Set<string>();
            for (let i = 0; i < itensPayload.length; i++) {
              const item = itensPayload[i];
              const oid = item.orcamento_item_id;
              if (oid && atuaisMap.has(oid)) {
                idsRecebidos.add(oid);
                paraAtualizar.push({ atual: atuaisMap.get(oid)!, novo: item, idx: i });
              } else {
                paraInserir.push({ novo: item, idx: i });
              }
            }

            // 4) Removidos = atuais ausentes do payload. Protegido -> erro claro.
            const idsRemovidos = idsAtuais.filter((id) => !idsRecebidos.has(id));
            if (idsRemovidos.some((id) => protegidos.has(id))) {
              return NextResponse.json(
                { error: 'Nao e possivel remover um item que ja teve entrega parcial. Cancele a entrega parcial desse item antes de edita-lo.' },
                { status: 400 },
              );
            }

            // 5) Quantidade nova nao pode ficar abaixo do que ja foi entregue.
            for (const { atual, novo } of paraAtualizar) {
              if (Number(novo.quantidade) + 1e-9 < atual.quantidade_entregue) {
                return NextResponse.json(
                  { error: `Quantidade menor que o total ja entregue (${atual.quantidade_entregue}) para "${novo.produto_nome}". Cancele a entrega parcial primeiro.` },
                  { status: 400 },
                );
              }
            }

            // 6) UPDATE dos casados — preserva quantidade_entregue (nao tocada).
            for (const { atual, novo } of paraAtualizar) {
              const { error: updErr } = await supabaseAdmin
                .from('orcamento_itens')
                .update({
                  produto_id: novo.produto_id || null,
                  produto_nome: novo.produto_nome,
                  quantidade: novo.quantidade,
                  unidade: novo.unidade || 'unidade',
                  preco_unitario: novo.preco_unitario,
                  subtotal: Number(novo.quantidade) * Number(novo.preco_unitario),
                  preco_custo: typeof novo.preco_custo === 'number' ? novo.preco_custo : 0,
                })
                .eq('id', atual.id);
              if (updErr) {
                console.error('Erro ao atualizar item do orcamento:', updErr);
                return NextResponse.json({ error: 'Erro ao atualizar itens do orcamento' }, { status: 500 });
              }
            }

            // 7) DELETE dos removidos nao-protegidos (CASCADE limpa os filhos).
            if (idsRemovidos.length > 0) {
              const { error: delErr } = await supabaseAdmin
                .from('orcamento_itens')
                .delete()
                .in('id', idsRemovidos);
              if (delErr) {
                console.error('Erro ao remover itens do orcamento:', delErr);
                return NextResponse.json({ error: 'Erro ao atualizar itens do orcamento' }, { status: 500 });
              }
            }

            // 8) INSERT dos novos.
            let inseridos: Array<{ id: string }> = [];
            if (paraInserir.length > 0) {
              const rows = paraInserir.map(({ novo }) => ({
                orcamento_id: params.id,
                produto_id: novo.produto_id || null,
                produto_nome: novo.produto_nome,
                quantidade: novo.quantidade,
                unidade: novo.unidade || 'unidade',
                preco_unitario: novo.preco_unitario,
                subtotal: Number(novo.quantidade) * Number(novo.preco_unitario),
                preco_custo: typeof novo.preco_custo === 'number' ? novo.preco_custo : 0,
              }));
              const { data: ins, error: insErr } = await supabaseAdmin
                .from('orcamento_itens')
                .insert(rows)
                .select('id');
              if (insErr) {
                console.error('Erro ao inserir novos itens do orcamento:', insErr);
                return NextResponse.json({ error: 'Erro ao salvar itens do orcamento' }, { status: 500 });
              }
              inseridos = (ins || []) as Array<{ id: string }>;
            }

            // 9) Filhos (ferragem_consumo, laje_detalhes): reconstroi para os
            // itens recebidos. Mapa indice-do-payload -> id final no banco.
            const idPorIdx = new Map<number, string>();
            for (const { atual, idx } of paraAtualizar) idPorIdx.set(idx, atual.id);
            for (let k = 0; k < paraInserir.length; k++) {
              const id = inseridos[k]?.id;
              if (id) idPorIdx.set(paraInserir[k].idx, id);
            }

            // Itens atualizados mantiveram seus filhos (nao foram deletados via
            // CASCADE): limpa antes de reinserir do payload pra nao duplicar. Os
            // novos ja entram limpos. Filhos nao tem FK protetora -> delete seguro.
            const idsAtualizados = paraAtualizar.map((p) => p.atual.id);
            if (idsAtualizados.length > 0) {
              await supabaseAdmin.from('ferragem_consumo').delete().in('orcamento_item_id', idsAtualizados);
              await supabaseAdmin.from('laje_detalhes').delete().in('orcamento_item_id', idsAtualizados);
            }

            // ferragem_consumo (Batch B): so itens da calculadora de ferragem.
            const ferragemRows: Array<{ orcamento_item_id: string; tipo_ferro: string; metros: number }> = [];
            for (let i = 0; i < itensPayload.length; i++) {
              const det = itensPayload[i].detalhamento_ferro;
              const itemId = idPorIdx.get(i);
              if (!itemId || !det || !Array.isArray(det) || det.length === 0) continue;
              for (const d of det) {
                if (!d.tipo_ferro || typeof d.metros !== 'number' || d.metros <= 0) continue;
                ferragemRows.push({
                  orcamento_item_id: itemId,
                  tipo_ferro: String(d.tipo_ferro),
                  metros: Number(d.metros),
                });
              }
            }
            if (ferragemRows.length > 0) {
              const { error: fcErr } = await supabaseAdmin.from('ferragem_consumo').insert(ferragemRows);
              if (fcErr) {
                console.error('[ferragem_consumo PATCH] insert falhou (orcamento ja atualizado):', fcErr);
              }
            }

            // laje_detalhes (Batch D): dados tecnicos do ambiente pra fabrica.
            const lajeRows: Array<{
              orcamento_item_id: string;
              comprimento: number | null;
              largura: number | null;
              area_m2: number;
              vao_livre: number;
              uso: string;
              tem_viga_intermediaria: boolean;
            }> = [];
            for (let i = 0; i < itensPayload.length; i++) {
              const det = itensPayload[i].laje_detalhes;
              const itemId = idPorIdx.get(i);
              if (!itemId || !det) continue;
              if (!det.uso || typeof det.vao_livre !== 'number' || det.vao_livre <= 0) continue;
              lajeRows.push({
                orcamento_item_id: itemId,
                comprimento: typeof det.comprimento === 'number' ? det.comprimento : null,
                largura: typeof det.largura === 'number' ? det.largura : null,
                area_m2: Number(det.area_m2) || 0,
                vao_livre: Number(det.vao_livre),
                uso: String(det.uso),
                tem_viga_intermediaria: Boolean(det.tem_viga_intermediaria),
              });
            }
            if (lajeRows.length > 0) {
              const { error: ldErr } = await supabaseAdmin.from('laje_detalhes').insert(lajeRows);
              if (ldErr) {
                console.error('[laje_detalhes PATCH] insert falhou (orcamento ja atualizado):', ldErr);
              }
            }
      }

      // GHL Sync — AWAITED de proposito (nao-bloqueante via try/catch).
      // Fire-and-forget aninhado morre quando esta rota e chamada por
      // outra (ex: /api/entregas/rota delega aqui): a lambda externa
      // termina assim que o response volta, matando o fetch interno
      // antes do GHL responder. Next 14.2 nao tem after() estavel (so
      // unstable_after, que exige flag experimental). Await garante que
      // o sync complete antes do response. Erros continuam logados sem
      // propagar 500 ao caller.
      try {
              const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://orcamentos.depositooliveira.com';
              await fetch(`${appUrl}/api/ghl/sync`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ orcamento_id: params.id }),
                        cache: 'no-store',
              });
      } catch (e) {
              console.log('[GHL Sync] Falha (nao bloqueante):', e);
      }

      // Conversao offline Google Ads — dispara quando o pedido ENTRA num
      // status de venda confirmada (Entrega Pendente em diante; exclui
      // ocorrencia e cancelado). So na transicao de-fora-pra-dentro pra
      // evitar reenvio a cada PATCH subsequente; o order_id (codigo) no
      // upload ainda garante dedupe no proprio Google como rede de seguranca.
      // Mesmo padrao awaited+try/catch do GHL sync (Next 14.2 sem after()).
      const STATUS_CONVERSAO_GADS = ['entrega_pendente', 'retirada_pendente', 'entrega_parcial', 'em_rota', 'completo'];
      const entrouEmConversao =
              status !== undefined &&
              STATUS_CONVERSAO_GADS.includes(status) &&
              !STATUS_CONVERSAO_GADS.includes(previousStatusResolvido ?? '');
      if (entrouEmConversao) {
              try {
                      const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://orcamentos.depositooliveira.com';
                      await fetch(`${appUrl}/api/google-ads/conversion`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ orcamento_id: params.id }),
                                cache: 'no-store',
                      });
              } catch (e) {
                      console.log('[GAds Conv] Falha (nao bloqueante):', e);
              }
      }

      return NextResponse.json(data);
    } catch (error) {
          console.error('Erro ao atualizar orcamento:', error);
          return NextResponse.json({ error: 'Erro interno' }, { status: 500 });
    }
}

export async function DELETE(
    request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
  ) {
    try {
          const params = await ctx.params;
          const { data: orc, error: fetchError } = await supabaseAdmin
            .from('orcamentos').select('id, status').eq('id', params.id).single();

      if (fetchError || !orc) {
              return NextResponse.json({ error: 'Orcamento nao encontrado' }, { status: 404 });
      }

      if (orc.status !== 'orcamento' && orc.status !== 'cancelado') {
              return NextResponse.json(
                { error: 'So e possivel excluir orcamentos com status "orcamento" ou "cancelado"' },
                { status: 400 }
                      );
      }

      // Remove primeiro as entregas parciais: a FK entregas_parciais(_itens)
      // e NO ACTION (nao CASCADE), entao ela bloqueia o delete dos itens/
      // pedido. Antes os deletes nao conferiam erro e a rota retornava
      // success:true SEM apagar nada quando o pedido tinha entrega parcial.
      const { data: eps } = await supabaseAdmin
        .from('entregas_parciais').select('id').eq('orcamento_id', params.id);
      const epIds = (eps || []).map((e) => e.id as string);
      if (epIds.length > 0) {
              const { error: epiErr } = await supabaseAdmin
                .from('entregas_parciais_itens').delete().in('entrega_parcial_id', epIds);
              if (epiErr) {
                      console.error('Erro ao remover itens de entrega parcial:', epiErr);
                      return NextResponse.json({ error: 'Erro ao excluir orcamento' }, { status: 500 });
              }
              const { error: epErr } = await supabaseAdmin
                .from('entregas_parciais').delete().eq('orcamento_id', params.id);
              if (epErr) {
                      console.error('Erro ao remover entregas parciais:', epErr);
                      return NextResponse.json({ error: 'Erro ao excluir orcamento' }, { status: 500 });
              }
      }

      // orcamento_itens (e pagamentos) tem FK CASCADE pra orcamentos, entao o
      // delete do pedido ja limpa os filhos. Mantido explicito + conferido
      // pra falha nunca mais passar como sucesso.
      const { error: itensErr } = await supabaseAdmin
        .from('orcamento_itens').delete().eq('orcamento_id', params.id);
      if (itensErr) {
              console.error('Erro ao remover itens do orcamento:', itensErr);
              return NextResponse.json({ error: 'Erro ao excluir itens do orcamento' }, { status: 500 });
      }
      const { error: orcErr } = await supabaseAdmin
        .from('orcamentos').delete().eq('id', params.id);
      if (orcErr) {
              console.error('Erro ao remover orcamento:', orcErr);
              return NextResponse.json({ error: 'Erro ao excluir orcamento' }, { status: 500 });
      }

      return NextResponse.json({ success: true });
    } catch (error) {
          console.error('Erro no DELETE orcamento:', error);
          return NextResponse.json({ error: 'Erro interno' }, { status: 500 });
    }
}
