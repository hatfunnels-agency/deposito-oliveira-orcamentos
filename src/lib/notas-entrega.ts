// Notas de impressao da ENTREGA (14/12/2026). PURO: recebe os dados prontos e
// devolve o HTML de cada folha. Quem chama (OrcamentoApp) monta os dados do
// pedido, gera o QR do endereco e abre a janela de impressao.
//
// - Nota do MOTORISTA: o que carregar, onde ir, o que cobrar e o passo a passo
//   na obra, com canhoto de assinatura. Sem precos unitarios.
// - Nota do CLIENTE: fica com o cliente. Detalhes da entrega, itens, situacao
//   do pagamento e as instrucoes de recebimento e cuidados com o material.
//
// Os textos das instrucoes ficam nas constantes abaixo: para mudar uma regra,
// edite aqui (nao no HTML).

export interface ItemNota {
  nome: string;
  quantidade: number;
  unidade: string;
}

export interface DadosNotaEntrega {
  codigo: string;
  /** Ex.: "Entrega #2" quando e uma viagem de entrega parcial. */
  viagem?: string | null;
  cliente_nome: string;
  cliente_telefone?: string | null;
  recebedor?: string | null;
  endereco: string;
  data_entrega?: string | null; // YYYY-MM-DD
  periodo_entrega?: string | null; // 'manha' | 'tarde'
  motorista?: string | null;
  veiculo?: string | null;
  itens: ItemNota[];
  total: number;
  valor_pago: number;
  /** Valor a cobrar NESTA entrega (0 = nada a cobrar). */
  a_cobrar: number;
  condicao_pagamento?: string | null; // 'prazo' = nao cobrar
  vencimento?: string | null;
  forma_pagamento?: string | null;
  observacoes?: string | null;
  /** data:URL do QR code do endereco no Google Maps (opcional). */
  qr_mapa?: string | null;
  logo?: string | null;
}

export const DEPOSITO = {
  nome: 'Depósito Oliveira',
  endereco: 'Av. Inocêncio Seráfico, 4020 - Centro | Carapicuíba - SP, 06380-021',
  telefone: '(11) 4187-1801',
};

const PERIODO: Record<string, string> = { manha: 'Manhã (8h às 12h)', tarde: 'Tarde (13h às 17h)' };

const FORMA: Record<string, string> = {
  pix: 'Pix', dinheiro: 'Dinheiro', debito: 'Cartão de débito', credito: 'Cartão de crédito',
  cartao: 'Cartão', boleto: 'Boleto',
};

// ---------- Textos das instrucoes ----------

export const INSTRUCOES_MOTORISTA_SAIDA = [
  'Confira a carga com a lista acima: produto por produto, na quantidade certa.',
  'Confira se o endereço e o telefone estão legíveis. Em dúvida, pergunte ao escritório antes de sair.',
  'Avise o cliente que o caminhão está a caminho (o escritório manda pelo sistema; se não mandou, ligue).',
];

export const INSTRUCOES_MOTORISTA_OBRA = [
  'Confirme o nome do cliente ou do recebedor e o número da casa ANTES de descarregar.',
  'Descarregue em superfície plana, ao lado do caminhão. Não entramos na obra, não subimos escada ou laje e não guardamos o material.',
  'Cimento e argamassa: nunca direto na terra molhada ou na poça. Use o local mais seco e alto.',
  'Peça ao cliente para conferir o material descarregado antes de assinar.',
  'Se tiver valor a cobrar: receba antes de ir embora. No Pix, só saia depois de ver o comprovante.',
  'Pegue assinatura e nome legível no canhoto abaixo.',
  'Tire uma foto do material descarregado e mande para o escritório.',
];

export const INSTRUCOES_MOTORISTA_PROBLEMA =
  'Cliente ausente, endereço não encontrado, rua sem acesso para o caminhão, material faltando ou recusado: '
  + `ligue para o escritório ${DEPOSITO.telefone} ANTES de voltar. Nunca deixe material sem ninguém para receber.`;

export const INSTRUCOES_CLIENTE_RECEBER = [
  'Tenha uma pessoa maior de idade no local durante todo o período combinado.',
  'Deixe um espaço livre e plano perto do portão ou da calçada para o descarregamento.',
  'A rua precisa permitir a passagem e a parada do caminhão. Se houver restrição (rua estreita, ladeira, horário do condomínio), avise antes.',
  'O descarregamento é feito ao lado do caminhão. A equipe não entra na obra, não sobe escada ou laje e não armazena o material.',
  'Confira o material na hora, antes de assinar o canhoto do motorista. Diferenças devem ser apontadas no momento da entrega.',
];

export const INSTRUCOES_CLIENTE_CUIDADOS = [
  'Cimento, argamassa e cal: guarde em local coberto e seco, sobre estrado ou madeira, longe do chão e da parede. Empilhe no máximo 10 sacos.',
  'Areia e pedra: se possível, cubra com lona para não espalhar com a chuva ou o vento.',
  'Tijolos e blocos: empilhe em local firme e plano, longe da passagem.',
  'Ferro: mantenha longe da terra e da umidade para não enferrujar.',
];

export const INSTRUCOES_CLIENTE_CONTATO =
  `Precisa reagendar ou tem alguma dúvida? Fale com a gente pelo telefone ou WhatsApp ${DEPOSITO.telefone}, `
  + 'de preferência com 1 dia de antecedência. Tenha em mãos o código do pedido.';

// ---------- Helpers ----------

export function escHtml(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const brl = (v: number) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtd = (v: number) => String(Math.round((Number(v) || 0) * 100) / 100).replace('.', ',');
const dataBR = (iso?: string | null) => {
  if (!iso) return '';
  const dt = new Date(iso + 'T12:00:00');
  const dias = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  return `${dt.toLocaleDateString('pt-BR')} (${dias[dt.getDay()]})`;
};

/** Link do Google Maps para o endereco (usado no QR code). */
export function linkMapa(endereco: string): string {
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(endereco);
}

const lista = (itens: string[], marcador: 'check' | 'ponto') =>
  `<ul class="${marcador}">${itens.map(t => `<li>${escHtml(t)}</li>`).join('')}</ul>`;

const CSS_BASE = `@page{size:A4 portrait;margin:9mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;font-size:14px;color:#222;margin:0;padding:0}
.folha{page-break-after:always}.folha:last-child{page-break-after:auto}
.hdr{display:flex;align-items:center;gap:14px;margin-bottom:8px}.hdr img{height:46px;width:auto}.hdr h1{margin:0;font-size:20px;color:#F7941D}.hdr p{margin:2px 0;color:#666;font-size:12px}
.tag{margin-left:auto;text-align:right}.tag .t{font-size:20px;font-weight:800;letter-spacing:.5px}.tag .c{font-size:15px;font-weight:700;color:#444}
hr{border:none;border-top:2px solid #F7941D;margin:8px 0}
.box{border:1px solid #ddd;border-radius:6px;padding:6px 10px;margin:6px 0;page-break-inside:avoid}
.box h3{margin:0 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.5px;color:#555}
.g2{display:grid;grid-template-columns:1fr 1fr;gap:3px 18px}.full{grid-column:1/-1}
table{width:100%;border-collapse:collapse;margin:6px 0;font-size:14px}th{padding:7px 9px;text-align:left;color:#fff}td{padding:5px 9px;border-bottom:1px solid #e5e5e5}.tc{text-align:center}.tr{text-align:right}
ul{margin:4px 0;padding-left:0;list-style:none}li{margin:2px 0;line-height:1.3;font-size:12.5px;padding-left:22px;position:relative}
ul.check li:before{content:'\\2610';position:absolute;left:0;font-size:16px;line-height:1}
ul.ponto li:before{content:'\\2022';position:absolute;left:6px;color:#F7941D;font-weight:bold}
.ftr{margin-top:8px;padding-top:6px;border-top:1px solid #ddd;font-size:11px;color:#888;text-align:center}`;

function cabecalho(d: DadosNotaEntrega, titulo: string, cor: string): string {
  return `<div class="hdr"><img src="${escHtml(d.logo || '/logo.png')}" alt="Logo"/><div><h1>${DEPOSITO.nome}</h1><p>Materiais de Construção</p><p>${DEPOSITO.endereco}</p><p>Tel/WhatsApp: ${DEPOSITO.telefone}</p></div>`
    + `<div class="tag"><div class="t" style="color:${cor}">${titulo}</div><div class="c">Pedido ${escHtml(d.codigo)}</div>${d.viagem ? `<div class="c">${escHtml(d.viagem)}</div>` : ''}</div></div><hr/>`;
}

function quando(d: DadosNotaEntrega): string {
  const dia = dataBR(d.data_entrega) || 'a combinar';
  const per = d.periodo_entrega ? PERIODO[d.periodo_entrega] : '';
  return `${dia}${per ? ' · ' + per : ''}`;
}

// ---------- Nota do motorista ----------

function blocoCobrancaMotorista(d: DadosNotaEntrega): string {
  if (d.condicao_pagamento === 'prazo' && d.a_cobrar > 0.01) {
    return `<div style="margin:8px 0;padding:10px 14px;border:3px solid #ca8a04;border-radius:6px;background:#fefce8;color:#854d0e;font-size:18px;font-weight:800">A PRAZO: NÃO COBRAR NA ENTREGA${d.vencimento ? `<div style="font-size:13px;font-weight:600">Vencimento ${escHtml(dataBR(d.vencimento))}. Só entregar e pegar assinatura.</div>` : ''}</div>`;
  }
  if (d.a_cobrar > 0.01) {
    const forma = d.forma_pagamento && FORMA[d.forma_pagamento] ? ` · ${FORMA[d.forma_pagamento]}` : '';
    return `<div style="margin:8px 0;padding:10px 14px;border:3px solid #b91c1c;border-radius:6px;background:#fef2f2;color:#991b1b"><div style="font-size:22px;font-weight:800">&#128176; COBRAR R$ ${brl(d.a_cobrar)}${escHtml(forma)}</div><div style="font-size:12px">Pedido R$ ${brl(d.total)}${d.valor_pago > 0.01 ? ` · já pago R$ ${brl(d.valor_pago)}` : ''}. Receba antes de ir embora; no Pix, confira o comprovante.</div></div>`;
  }
  return `<div style="margin:8px 0;padding:10px 14px;border:3px solid #16a34a;border-radius:6px;background:#f0fdf4;color:#166534;font-size:20px;font-weight:800">&#9989; PEDIDO PAGO: NÃO COBRAR, SÓ ENTREGAR</div>`;
}

export function folhaMotorista(d: DadosNotaEntrega): string {
  const itens = d.itens.map((i, n) => `<tr><td class="tc" style="font-size:16px">&#9744;</td><td style="font-weight:600">${n + 1}. ${escHtml(i.nome)}</td><td class="tc" style="font-size:18px;font-weight:800">${qtd(i.quantidade)}</td><td class="tc">${escHtml(i.unidade)}</td></tr>`).join('');
  const qr = d.qr_mapa
    ? `<div style="text-align:center;flex:none"><img src="${escHtml(d.qr_mapa)}" style="width:110px;height:110px" alt="QR do endereço"/><div style="font-size:10px;color:#555">Aponte a câmera<br/>para abrir no mapa</div></div>`
    : '';
  return `<div class="folha">${cabecalho(d, 'NOTA DO MOTORISTA', '#1e3a8a')}`
    + `<div class="box" style="border:2px solid #1e3a8a"><div style="display:flex;gap:14px;align-items:flex-start"><div style="flex:1">`
    + `<div style="font-size:12px;color:#555;text-transform:uppercase;letter-spacing:.5px;font-weight:700">Endereço de entrega</div>`
    + `<div style="font-size:19px;font-weight:800;line-height:1.3;margin:2px 0 6px">${escHtml(d.endereco || 'SEM ENDEREÇO: confirmar com o escritório')}</div>`
    + `<div class="g2" style="font-size:14px"><div><b>Cliente:</b> ${escHtml(d.cliente_nome)}</div>${d.cliente_telefone ? `<div><b>Telefone:</b> ${escHtml(d.cliente_telefone)}</div>` : ''}`
    + `${d.recebedor ? `<div><b>Quem recebe:</b> ${escHtml(d.recebedor)}</div>` : ''}<div><b>Quando:</b> ${escHtml(quando(d))}</div>`
    + `${d.motorista ? `<div><b>Motorista:</b> ${escHtml(d.motorista)}${d.veiculo ? ' · ' + escHtml(d.veiculo) : ''}</div>` : ''}</div>`
    + `</div>${qr}</div></div>`
    + blocoCobrancaMotorista(d)
    + (d.observacoes ? `<div style="margin:8px 0;padding:8px 12px;border-left:5px solid #F7941D;background:#fff7ed;font-size:14px"><b>&#9888; Observação do pedido:</b> ${escHtml(d.observacoes)}</div>` : '')
    + `<table><thead><tr><th class="tc" style="background:#1e3a8a;width:44px">OK</th><th style="background:#1e3a8a">Carregar</th><th class="tc" style="background:#1e3a8a;width:90px">Qtd</th><th class="tc" style="background:#1e3a8a;width:80px">Un</th></tr></thead><tbody>${itens}</tbody></table>`
    + `<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">`
    + `<div class="box"><h3>Antes de sair</h3>${lista(INSTRUCOES_MOTORISTA_SAIDA, 'check')}</div>`
    + `<div class="box"><h3>Na obra</h3>${lista(INSTRUCOES_MOTORISTA_OBRA, 'check')}</div></div>`
    + `<div style="margin:8px 0;padding:8px 12px;border:2px dashed #b91c1c;border-radius:6px;font-size:13px;color:#7f1d1d"><b>DEU PROBLEMA?</b> ${escHtml(INSTRUCOES_MOTORISTA_PROBLEMA)}</div>`
    + `<div style="margin-top:10px;border-top:2px dashed #999;padding-top:8px;page-break-inside:avoid">`
    + `<div style="font-size:12px;font-weight:700;color:#555;text-transform:uppercase;letter-spacing:.5px">&#9986; Canhoto: via do depósito · pedido ${escHtml(d.codigo)}${d.viagem ? ' · ' + escHtml(d.viagem) : ''}</div>`
    + `<div style="font-size:12px;color:#444;margin:4px 0 0">Declaro que recebi e conferi o material listado nesta nota.</div>`
    + `<div style="display:grid;grid-template-columns:1.3fr 1fr 0.7fr;gap:18px;margin-top:28px;font-size:11px;color:#555;text-align:center"><div style="border-top:1px solid #333;padding-top:4px">Assinatura de quem recebeu</div><div style="border-top:1px solid #333;padding-top:4px">Nome legível</div><div style="border-top:1px solid #333;padding-top:4px">Hora</div></div>`
    + `<div style="margin-top:10px;font-size:12px;color:#444">Recebido R$ ______________ &nbsp; Forma: ( ) Pix &nbsp;( ) Dinheiro &nbsp;( ) Cartão &nbsp;( ) Não cobrou</div></div>`
    + `</div>`;
}

// ---------- Nota do cliente ----------

function blocoPagamentoCliente(d: DadosNotaEntrega): string {
  if (d.a_cobrar <= 0.01) {
    return `<div class="box" style="border-left:5px solid #16a34a;color:#166534"><b>Pagamento:</b> &#10003; Pedido pago. Nada a pagar na entrega.</div>`;
  }
  if (d.condicao_pagamento === 'prazo') {
    return `<div class="box" style="border-left:5px solid #ca8a04;color:#854d0e"><b>Pagamento:</b> a prazo${d.vencimento ? `, vencimento em ${escHtml(dataBR(d.vencimento))}` : ''}. Valor em aberto: R$ ${brl(d.a_cobrar)}. Nada a pagar ao motorista.</div>`;
  }
  return `<div class="box" style="border-left:5px solid #d97706;color:#92400e"><b>Valor a pagar na entrega: R$ ${brl(d.a_cobrar)}</b>${d.valor_pago > 0.01 ? ` (já pago R$ ${brl(d.valor_pago)} de R$ ${brl(d.total)})` : ''}. Aceitamos Pix, dinheiro e cartão. Deixe o pagamento separado para agilizar.</div>`;
}

export function folhaCliente(d: DadosNotaEntrega): string {
  const itens = d.itens.map(i => `<tr><td>${escHtml(i.nome)}</td><td class="tc" style="font-weight:700">${qtd(i.quantidade)}</td><td class="tc">${escHtml(i.unidade)}</td></tr>`).join('');
  const primeiroNome = (d.cliente_nome || '').trim().split(/\s+/)[0] || '';
  return `<div class="folha">${cabecalho(d, 'SUA ENTREGA', '#F7941D')}`
    + `<p style="margin:6px 0 8px;font-size:14px">${primeiroNome ? `Olá, ${escHtml(primeiroNome)}! ` : ''}Obrigado por comprar no ${DEPOSITO.nome}. Confira abaixo os detalhes da sua entrega e como se preparar para recebê-la.</p>`
    + `<div class="box" style="border:2px solid #F7941D;background:#fffaf3"><div class="g2">`
    + `<div><b>Pedido:</b> ${escHtml(d.codigo)}${d.viagem ? ' · ' + escHtml(d.viagem) : ''}</div><div><b>Cliente:</b> ${escHtml(d.cliente_nome)}</div>`
    + `<div class="full" style="font-size:16px"><b>Entrega prevista:</b> ${escHtml(quando(d))}</div>`
    + `<div class="full"><b>Endereço:</b> ${escHtml(d.endereco || 'a confirmar')}</div>`
    + `${d.recebedor ? `<div class="full"><b>Quem vai receber:</b> ${escHtml(d.recebedor)}</div>` : ''}`
    + `</div></div>`
    + `<table><thead><tr><th style="background:#F7941D">Material</th><th class="tc" style="background:#F7941D;width:90px">Qtd</th><th class="tc" style="background:#F7941D;width:80px">Un</th></tr></thead><tbody>${itens}</tbody></table>`
    + blocoPagamentoCliente(d)
    + `<div class="box"><h3>Para receber sua entrega</h3>${lista(INSTRUCOES_CLIENTE_RECEBER, 'ponto')}</div>`
    + `<div class="box"><h3>Cuidados com o material</h3>${lista(INSTRUCOES_CLIENTE_CUIDADOS, 'ponto')}</div>`
    + `<div class="box" style="background:#f8fafc"><b>Reagendar ou tirar dúvidas:</b> ${escHtml(INSTRUCOES_CLIENTE_CONTATO)}</div>`
    + `<div class="ftr">${DEPOSITO.nome} · ${DEPOSITO.endereco} · ${DEPOSITO.telefone} · Obrigado pela preferência!</div>`
    + `</div>`;
}

/** Documento completo com uma ou mais folhas (cada uma em uma pagina). */
export function documentoNotas(titulo: string, folhas: string[]): string {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${escHtml(titulo)}</title><style>${CSS_BASE}</style></head><body>${folhas.join('')}</body></html>`;
}
