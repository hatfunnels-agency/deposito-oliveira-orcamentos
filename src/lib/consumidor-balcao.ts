import { supabaseAdmin } from '@/lib/supabase';

// Cadastro unico pra venda de balcao sem telefone (dez/2026). Antes cada
// venda sem telefone criava um cliente novo com placeholder `pdv-<ts>`, o que
// enchia a base de "Cliente balcao" sem recompra possivel. Agora todas caem
// neste cadastro. O prefixo `pdv-` mantem a tela mostrando "Balcao" no lugar
// do telefone e o WhatsApp ignorando o numero.
export const TELEFONE_CONSUMIDOR_BALCAO = 'pdv-consumidor-balcao';
export const NOME_CONSUMIDOR_BALCAO = 'Consumidor balcão';

// Telefone vazio, so zeros ou placeholder de PDV = sem telefone de verdade.
export function ehSemTelefone(tel: unknown): boolean {
  const bruto = tel == null ? '' : String(tel).trim();
  if (bruto.startsWith('pdv-')) return true;
  const digits = bruto.replace(/\D/g, '');
  return digits.length === 0 || /^0+$/.test(digits);
}

// Nome digitado que nao identifica ninguem (nao vale guardar na observacao).
export function ehNomeGenerico(nome: unknown): boolean {
  const n = String(nome ?? '').trim().toLowerCase();
  return !n || ['cliente', 'cliente balcão', 'cliente balcao', 'consumidor balcão', 'consumidor balcao', 'consumidor'].includes(n);
}

export async function obterConsumidorBalcao(): Promise<{ id: string; nome: string; telefone: string } | null> {
  const { data: existente } = await supabaseAdmin
    .from('clientes')
    .select('id, nome, telefone')
    .eq('telefone', TELEFONE_CONSUMIDOR_BALCAO)
    .maybeSingle();
  if (existente) return existente as { id: string; nome: string; telefone: string };
  // Upsert pelo telefone: duas vendas ao mesmo tempo nao criam dois cadastros.
  const { data: criado, error } = await supabaseAdmin
    .from('clientes')
    .upsert({ nome: NOME_CONSUMIDOR_BALCAO, telefone: TELEFONE_CONSUMIDOR_BALCAO }, { onConflict: 'telefone', ignoreDuplicates: false })
    .select('id, nome, telefone')
    .single();
  if (error || !criado) {
    console.error('[consumidor-balcao] falha ao criar cadastro', error);
    return null;
  }
  return criado as { id: string; nome: string; telefone: string };
}
