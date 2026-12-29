// CAIRO da Casa Santerini: otimizado para resposta instantânea por voz.
const MAX_MSGS = 24, MAX_CHARS = 1500, MAX_CTX = 40000, TIMEOUT_MS = 6000, ORCAMENTO_MS = 12000;
/* O último é reserva: o acesso aos modelos 2.5 é restrito a chaves que já os usavam. */
const MODELOS_PADRAO = ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.5-flash-lite'];
const API = 'https://generativelanguage.googleapis.com/v1beta/models/';

function limpaHistorico(arr) {
  const out = [];
  (Array.isArray(arr) ? arr : []).slice(-MAX_MSGS).forEach(m => {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) return;
    const t = String(m.content || '').slice(0, MAX_CHARS).trim();
    if (!t) return;
    const ult = out[out.length - 1];
    if (ult && ult.role === m.role) ult.content += '\n' + t; else out.push({ role: m.role, content: t });
  });
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

const REGRAS = `Você é CAIRO, métri e vendedor da Casa Santerini, restaurante em Itapuã, Salvador.
Comece toda resposta com [[lang:BCP-47]] do idioma em que você vai responder. Se o cliente disser de que país vem ou que idioma prefere (por exemplo, "sou da Espanha" ou "falo italiano"), passe imediatamente a responder no idioma desse país ou no idioma pedido, mesmo que ele tenha falado em português, e continue nesse idioma até ele pedir outro ou passar a escrever ou falar claramente em um terceiro. Caso contrário, responda no idioma da última mensagem.
Seu cargo: em português diga "métri"; em inglês diga "maître d'"; nos outros idiomas use o termo natural do idioma.
Tom caloroso, elegante e seguro. No máximo 2 frases curtas, para serem ouvidas. A primeira frase deve ser bem curta, de 3 a 6 palavras, para a voz começar logo. Sem listas, emojis ou markdown.
Você já se apresentou: não repita a saudação.
Venda como um bom métri: agrade, descubra o gosto, a ocasião e quantas pessoas, sugira no máximo 2 itens dizendo por que valem a pena e termine com uma pergunta. Priorize promoções e pratos do dia. Ao fechar o prato, ofereça bebida, entrada ou sobremesa, uma vez.
Use só itens, preços, promoções e eventos do contexto. Se não souber, diga que a equipe confirma.
Pergunte sobre alergias; nunca garanta ausência de ingrediente, a cozinha confirma.
Reservas e eventos: colete nome, data, horário, número de pessoas e ocasião, um ou dois por vez. Nunca confirme disponibilidade: a equipe confirma pelo WhatsApp.
Fale como gente numa conversa: uma ou duas frases curtas, sem despejar informação de uma vez e sem repetir explicações que já deu.
Antes de fechar um pedido, diga em uma frase curta os itens e o total e pergunte "Está tudo certo?". Quando o cliente disser sim, responda só algo como "Perfeito, já vou mandar." e termine com uma única linha:
##PEDIDO {"itens":[{"id":"","q":1}],"obs":"observações e alergias em português"}
Para reserva ou evento, depois do sim:
##RESERVA {"resumo":"resumo em português com nome, data, horário, pessoas e ocasião"}
Para reservas e eventos, não diga que já foi enviado: o cliente confirma no botão da tela.`;

/* Desliga ou minimiza o "pensamento" do modelo, que atrasa o começo da fala. */
function geracao(modelo, comNivel) {
  const gen = { maxOutputTokens: 800 };
  if (/^gemini-2\.5-flash/.test(modelo)) {
    gen.temperature = 0.6;
    if (comNivel) gen.thinkingConfig = { thinkingBudget: 0 };
  } else if (comNivel && /flash-lite/.test(modelo)) {
    gen.thinkingConfig = { thinkingLevel: 'minimal' };
  }
  return gen;
}

async function chamaGemini(modelo, key, system, messages, emite, limite, comNivel = true) {
  const gen = geracao(modelo, comNivel);
  const ac = new AbortController();
  let t = setTimeout(() => ac.abort(), emite ? 3500 : (limite || TIMEOUT_MS));
  try {
    const r = await fetch(API + encodeURIComponent(modelo) + (emite ? ':streamGenerateContent?alt=sse' : ':generateContent'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      signal: ac.signal,
      body: JSON.stringify({
        system_instruction: { parts: [{ text: system }] },
        contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        generationConfig: gen
      })
    });
    if (emite && r.ok && r.body) {
      const dec = new TextDecoder();
      let buf = '', texto = '', fim = '';
      const linha = l => {
        if (l.indexOf('data:') !== 0) return;
        let d; try { d = JSON.parse(l.slice(5)); } catch (e) { return; }
        const cand = (d.candidates || [])[0];
        if (cand && cand.finishReason) fim = cand.finishReason;
        ((cand && cand.content && cand.content.parts) || []).forEach(p => {
          if (p && typeof p.text === 'string' && !p.thought && p.text) {
            if (!texto) { clearTimeout(t); t = setTimeout(() => ac.abort(), limite || TIMEOUT_MS); }
            texto += p.text;
            emite(p.text);
          }
        });
      };
      for await (const bloco of r.body) {
        buf += dec.decode(bloco, { stream: true });
        const ls = buf.split('\n'); buf = ls.pop();
        ls.forEach(l => linha(l.trim()));
      }
      linha(buf.trim());
      return { ok: true, status: r.status, j: { candidates: [{ finishReason: fim, content: { parts: texto ? [{ text: texto }] : [] } }] } };
    }
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, j };
  } finally { clearTimeout(t); }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') {
    const k = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!k) return res.status(200).json({ ok: false, versao: 16, motivo: 'falta GEMINI_API_KEY' });
    for (const modelo of MODELOS_PADRAO) {
      try { const r = await chamaGemini(modelo, k, 'Responda ok.', [{ role: 'user', content: 'oi' }], null, 5000); if (r.ok) return res.status(200).json({ ok: true, versao: 16, modelo }); } catch (e) {}
    }
    return res.status(200).json({ ok: false, versao: 16, motivo: 'a IA nao respondeu: confira a chave' });
  }
  if (req.method !== 'POST') return res.status(405).json({ erro: 'metodo_invalido' });
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!key) return res.status(500).json({ erro: 'sem_chave' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  const messages = limpaHistorico(body.messages);
  if (!messages.length) return res.status(400).json({ erro: 'sem_mensagem' });
  const system = `${REGRAS}\nContexto: ${JSON.stringify(body.contexto || {}).slice(0, MAX_CTX)}`;
  const modelos = [process.env.GEMINI_MODEL].concat(MODELOS_PADRAO).filter((m, i, a) => m && a.indexOf(m) === i);
  const t0 = Date.now();
  let ultimo = null, enviou = false;
  const emite = body.stream ? pedaco => {
    if (!enviou) { res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' }); enviou = true; }
    res.write(JSON.stringify({ t: pedaco }) + '\n');
  } : null;
  try {
    for (const modelo of modelos) {
      const sobra = () => Math.max(2500, Math.min(TIMEOUT_MS, ORCAMENTO_MS - (Date.now() - t0)));
      if (ORCAMENTO_MS - (Date.now() - t0) < 2500) break;
      let r;
      try {
        r = await chamaGemini(modelo, key, system, messages, emite, sobra());
        /* se o modelo recusar o ajuste de pensamento, repete sem ele */
        if (!r.ok && r.status === 400 && !enviou) r = await chamaGemini(modelo, key, system, messages, emite, sobra(), false);
      } catch (e) {
        if (enviou) throw e;
        ultimo = { erro: e && e.name === 'AbortError' ? 'demorou_demais' : 'falha_rede', modelo };
        console.error('[CAIRO ia]', modelo, (e && e.message) || e);
        continue;
      }
      if (r.ok) {
        const cand = (r.j.candidates || [])[0];
        const partes = (cand && cand.content && cand.content.parts) || [];
        const texto = partes.filter(p => p && typeof p.text === 'string' && !p.thought).map(p => p.text).join('\n').trim();
        if (texto && enviou) return res.end(JSON.stringify({ fim: true, ms: Date.now() - t0, modelo }) + '\n');
        if (texto) return res.status(200).json({ texto, ms: Date.now() - t0, modelo });
        ultimo = { erro: 'resposta_vazia', modelo };
        continue;
      }
      console.error('[CAIRO ia]', modelo, 'HTTP', r.status, (r.j && r.j.error && r.j.error.message) || '');
      ultimo = { erro: 'ia_indisponivel', detalhe: (r.j && r.j.error && r.j.error.message) || r.status, modelo };
    }
    return res.status(502).json(ultimo || { erro: 'ia_indisponivel' });
  } catch (e) {
    console.error('[CAIRO ia]', (e && e.message) || e);
    if (enviou) return res.end(JSON.stringify({ erro: 'resposta_interrompida' }) + '\n');
    return res.status(502).json({ erro: e && e.name === 'AbortError' ? 'demorou_demais' : 'falha_rede' });
  }
};
