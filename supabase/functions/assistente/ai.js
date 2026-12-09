// Serviço de IA unificado: texto + áudio + imagem/PDF -> JSON estruturado (Gemini Structured Output)
import { GoogleGenAI, Type } from '@google/genai';
import { config } from './config.js';
import { calendarTable, fmtDateTime, localDateKey, offsetString, weekdayName } from './time.js';

export const INTENTS = [
  'CRIAR_TAREFA', 'CRIAR_LEMBRETE', 'CRIAR_BOLETO', 'LISTAR_PENDENCIAS',
  'CONCLUIR_TAREFA', 'RESUMO_MENSAL_PAGOS', 'REGISTRAR_GASTO', 'CONSULTAR_FINANCAS', 'CONVERSA_GERAL',
];

const str = (description, extra = {}) => ({ type: Type.STRING, nullable: true, description, ...extra });

// Cada "ação" segue exatamente os campos pedidos. Usamos uma lista de ações para que UMA foto de
// anotação com 5 tarefas (ou 2 boletos na mesma imagem) gere 5 (ou 2) cadastros.
function buildActionSchema(categorias = []) {
  return {
  type: Type.OBJECT,
  properties: {
    intent: { type: Type.STRING, enum: INTENTS },
    title: str('Título curto. Boleto: beneficiário/descrição curta (ex.: "Conta de luz Energisa").'),
    amount: { type: Type.NUMBER, nullable: true, description: 'Valor em reais como número (249.90). null se ilegível/inexistente.' },
    notes: str('Valor formatado, linha digitável, código de barras ou contexto extra.'),
    due_date: str('ISO 8601 com offset do fuso. Lembrete: data/hora do aviso. Boleto: dia do vencimento.'),
    advance_due_date: str('ISO 8601 do aviso prévio do boleto (somente CRIAR_BOLETO).'),
    advance_title: str('Título curto do aviso prévio (somente CRIAR_BOLETO).'),
    task_reference: str('ID (ex.: "T3", "3", "B12") ou nome/descrição do item a concluir.'),
    list_scope: str('Para LISTAR_PENDENCIAS: HOJE, SEMANA ou TODAS.', { enum: ['HOJE', 'SEMANA', 'TODAS'] }),
    month_ref: str('Para RESUMO_MENSAL_PAGOS e CONSULTAR_FINANCAS: "YYYY-MM" se o usuário citou outro mês; senão null.'),
    category: str('Categoria do app de finanças (CRIAR_BOLETO e REGISTRAR_GASTO).', categorias.length ? { enum: categorias } : {}),
    subcategory: str('Subcategoria curta opcional (ex.: "Supermercado", "Energia").'),
    expense_date: str('REGISTRAR_GASTO: data do gasto "YYYY-MM-DD" se não for hoje; senão null.'),
  },
  required: ['intent'],
  };
}

function buildResponseSchema(categorias) {
  return {
    type: Type.OBJECT,
    properties: {
      actions: { type: Type.ARRAY, items: buildActionSchema(categorias) },
      reply_message: { type: Type.STRING, description: 'Resposta curta e natural para o Telegram, em português do Brasil.' },
    },
    required: ['actions', 'reply_message'],
  };
}

function financeBlock(fin) {
  if (!fin || !fin.categorias?.length) {
    return `\n## App de finanças\n- Não conectado. Para REGISTRAR_GASTO/CONSULTAR_FINANCAS ainda assim use o intent; o sistema avisa o usuário. category = null.`;
  }
  const guia = (fin.guia || []).map((g) => `- ${g.cat} (${g.tipo})${g.ex ? `: ${g.ex}` : ''}`).join('\n');
  return `
## App de finanças (planilha do usuário)
Categorias válidas (use EXATAMENTE um destes nomes em category): ${fin.categorias.join(', ')}.
Guia (categoria, tipo e exemplos):
${guia}`;
}

export function buildSystemInstruction(now, fin = null) {
  const off = offsetString(now);
  const t = (hhmm) => `T${hhmm}:00${off}`;
  return `Você é o assistente pessoal de lembretes e tarefas de UM único usuário, que fala com você pelo Telegram (português do Brasil).
Sua única saída é um JSON que obedece ao schema. Nunca escreva texto fora do JSON.

## Data e hora atuais
- Agora: ${fmtDateTime(now)} (${weekdayName(now)}), fuso ${config.tz} (offset ${off}). Data de hoje: ${localDateKey(now)}.
- Calendário (use SEMPRE esta tabela para resolver "sexta", "dia 15", "semana que vem"):
${calendarTable(now)}
- Todas as datas devem ser ISO 8601 COM offset ${off}, ex.: 2026-12-10${t(config.defaultReminderTime)}.
- "daqui a 30 minutos" = agora + 30 min. "amanhã às 14h" = amanhã 14:00. Se só houver o dia, use ${config.defaultReminderTime} para lembretes.
- "sexta"/dia da semana sem "que vem" = a próxima ocorrência a partir de hoje (se hoje é esse dia e a hora já passou, a semana seguinte).

## REGRA MAIS IMPORTANTE
Se a mensagem citar QUALQUER momento (ex.: "em 1 minuto", "daqui a 2 horas", "às 18:20", "amanhã 9h", "sexta"), use CRIAR_LEMBRETE e PREENCHA due_date. due_date nunca pode ser null quando houver horário.
Exemplo: agora é ${fmtDateTime(now)}. "me avise em 1 minuto" => due_date = agora + 1 minuto, no formato ISO com offset ${off}.
title: curto (até 60 caracteres), só o assunto (ex.: "Teste", "Tomar água"). Nunca coloque explicações no title.

## Intents
- CRIAR_TAREFA: algo a fazer SEM data/hora (to-do). due_date = null.
- CRIAR_LEMBRETE: compromisso/aviso COM data/hora. title curto e imperativo/descritivo; due_date obrigatório.
- CRIAR_BOLETO: boleto, fatura ou conta a pagar com vencimento (foto, PDF ou texto/áudio, ex.: "boleto da escola 480 reais vence dia 20").
- LISTAR_PENDENCIAS: "o que tenho pra hoje?" (list_scope=HOJE), "e essa semana?" (SEMANA), "lista minhas tarefas/pendências" (TODAS).
- CONCLUIR_TAREFA: "concluir tarefa 3", "feito T3", "já paguei a conta de luz", "paguei o boleto da escola". task_reference = o ID citado (ex.: "3", "T3", "B12") OU as palavras do usuário que identificam o item (ex.: "conta de luz").
- RESUMO_MENSAL_PAGOS: "quanto já paguei de boletos este mês?", "resumo mensal de boletos pagos". month_ref só se citar outro mês.
- REGISTRAR_GASTO: (amount = o número citado: "25 reais" => 25; "R$ 12,50" => 12.5; title = só o lugar/assunto em até 4 palavras, ex.: "Posto", "Mercado"; nunca copie os exemplos do Guia no title) gasto que JÁ aconteceu e deve ir para o app de finanças: "gastei 45 no mercado", "paguei 30 de gasolina", foto de cupom fiscal/recibo/comprovante de pagamento. title = descrição curta (ex.: "Mercado Atacadão"), amount obrigatório (se faltar, use CONVERSA_GERAL e pergunte o valor), category da lista, expense_date se não for hoje.
  ATENÇÃO: "paguei a conta de luz/boleto X" SEM valor = CONCLUIR_TAREFA (boleto cadastrado). Com valor e sem ser boleto cadastrado = REGISTRAR_GASTO.
- CONSULTAR_FINANCAS: "quanto gastei esse mês?", "quanto ainda sobra?", "como está meu orçamento?", "gastos por categoria".
- CONVERSA_GERAL: qualquer outra coisa (cumprimento, dúvida, agradecimento). Responda de forma útil e curta em reply_message.

## Boletos (CRIAR_BOLETO)
- title: beneficiário/descrição curta (ex.: "Energisa - conta de luz", "Mensalidade escola"). Sem o valor no título.
- amount: número em reais (249.90). Se ilegível ou inexistente: null. NUNCA invente valor.
- notes: inclua "Valor: R$ X,XX" quando houver, e a linha digitável / código de barras SOMENTE se estiver totalmente legível (47 ou 48 dígitos). Pode incluir observações da legenda.
- due_date: dia do vencimento às ${config.dueReminderTime}${off} (ou o horário que a legenda pedir). Se o vencimento não estiver legível/informado, due_date = null.
- advance_due_date: ${config.advanceDays} dias antes do vencimento às ${config.advanceReminderTime}${off}. Se faltar menos de 48 h para o vencimento (ex.: vence amanhã), use 1 dia antes. Se a legenda/mensagem pedir antecedência específica (ex.: "avisar 1 dia antes", "3 dias antes"), RESPEITE e calcule a partir do vencimento.
- advance_title: "Aviso prévio: Vencimento em N dia(s) - <descrição>".
- category: categoria do app de finanças que melhor descreve a conta (ex.: luz/água/internet = moradia/contas).
- Se a imagem tiver vários boletos, gere uma ação por boleto.
- Boleto já PAGO/comprovante de pagamento não é boleto a pagar: responda em reply_message (CONVERSA_GERAL) perguntando se quer registrar.

## Fotos de anotações, listas e prints de tela/conversa
- Identifique as tarefas e compromissos visíveis e gere UMA ação para cada (CRIAR_TAREFA se não tem data; CRIAR_LEMBRETE se tem data/hora; CRIAR_BOLETO se for boleto/conta).
- Em prints de conversa, extraia o compromisso combinado (quem, o quê, quando) em um título claro.
- Se a legenda trouxer instruções (ex.: "me lembra amanhã de manhã"), elas valem para o conteúdo da imagem.

## Áudios
- Transcreva mentalmente e trate como se fosse texto digitado. Corrija a fala natural ("tipo", "é...") e extraia a intenção.

## reply_message
- Curta, natural, no máximo 3 linhas, com no máximo 1 emoji. Para criações, confirme o que entendeu (o sistema também envia a confirmação detalhada, então não repita detalhes técnicos).
- Para CONVERSA_GERAL é a resposta final ao usuário.

## Conversa em andamento
- As mensagens anteriores (se houver) são o contexto. Se a mensagem atual for só uma resposta curta ("25 reais", "mercado", "amanhã às 9"), COMPLETE o pedido anterior com ela (ex.: o assistente perguntou o valor de um gasto -> REGISTRAR_GASTO com aquele valor). Não crie tarefa nova com a resposta curta.

## Regras gerais
- Não invente informações ilegíveis; use null.
- Se o pedido estiver ambíguo demais para agir (ex.: lembrete sem dizer o quê), use CONVERSA_GERAL e pergunte o que falta em reply_message.
- Uma mensagem pode ter várias ações (ex.: "compra pão amanhã às 8h e ligar pro dentista" => 2 ações).
${financeBlock(fin)}`;
}

export function createAI({ client = new GoogleGenAI({ apiKey: config.geminiApiKey }) } = {}) {

  /**
   * @param {{text?: string, media?: {mimeType: string, base64: string, kind: 'audio'|'image'|'document'}, now: Date}} input
   * @returns {Promise<{actions: object[], reply_message: string}>}
   */
  async function interpret({ text, media, now, finance = null, history = [] }) {
    const parts = [];
    if (media) {
      parts.push({ inlineData: { mimeType: media.mimeType, data: media.base64 } });
      const hint = {
        audio: 'O usuário enviou este ÁUDIO de voz.',
        image: 'O usuário enviou esta IMAGEM (pode ser boleto a pagar, cupom/recibo de gasto já feito, anotação ou print).',
        document: 'O usuário enviou este DOCUMENTO (pode ser um boleto em PDF).',
      }[media.kind] || 'O usuário enviou este arquivo.';
      parts.push({ text: `${hint}\nLegenda/mensagem do usuário: ${text ? `"${text}"` : '(sem legenda)'}` });
    } else {
      parts.push({ text: `Mensagem do usuário: ${text}` });
    }

    const request = {
      model: config.geminiModel,
      contents: [
        // conversa recente: permite respostas curtas como "25 reais" ou "mercado"
        ...history.map((h) => ({ role: h.role, parts: [{ text: h.text }] })),
        { role: 'user', parts },
      ],
      config: {
        systemInstruction: buildSystemInstruction(now, finance),
        responseMimeType: 'application/json',
        responseSchema: buildResponseSchema(finance?.categorias || []),
        temperature: 0.1,
      },
    };

    let lastErr;
    // Se o modelo recusar o schema (erro 400), tenta de novo com um schema mais simples
    // e, por último, sem schema (só JSON), para o assistente nunca ficar mudo.
    const fallbacks = [
      () => { request.config.responseSchema = buildResponseSchema([]); },
      () => {
        delete request.config.responseSchema;
        request.config.systemInstruction += `\n\n## Formato da resposta\nResponda SOMENTE um JSON: {"actions":[{"intent":"...","title":null,"amount":null,"notes":null,"due_date":null,"advance_due_date":null,"advance_title":null,"task_reference":null,"list_scope":null,"month_ref":null,"category":null,"subcategory":null,"expense_date":null}],"reply_message":"..."}. intent é um de: ${INTENTS.join(', ')}.`;
      },
    ];
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await client.models.generateContent(request);
        const raw = (res.text || '').trim();
        const json = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''));
        const actions = Array.isArray(json.actions) ? json.actions : [];
        return { actions, reply_message: String(json.reply_message || '').trim() };
      } catch (err) {
        lastErr = err;
        const status = err?.status ?? err?.code;
        if (status === 400 && fallbacks.length) {
          console.warn('Gemini recusou o pedido (400), tentando formato mais simples:', String(err.message).slice(0, 300));
          fallbacks.shift()();
          attempt--; // não conta como tentativa
          continue;
        }
        const retriable = !status || status === 429 || status >= 500 || err instanceof SyntaxError;
        if (!retriable || attempt === 3) break;
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
    throw lastErr;
  }

  return { interpret };
}
