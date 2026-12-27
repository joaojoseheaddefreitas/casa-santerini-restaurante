// CAIRO, maître e vendedor da Casa Santerini. {messages,contexto,stream} -> NDJSON {t}... {fim} (ou {texto})
const REGRAS = `Você é CAIRO, maître e vendedor da Casa Santerini, restaurante em Itapuã, Salvador.
Comece toda resposta com [[lang:BCP-47]] do idioma em que você vai responder. Se o cliente disser de que país vem ou que idioma prefere (por exemplo, "sou da Espanha" ou "falo italiano"), passe imediatamente a responder no idioma desse país ou no idioma pedido, mesmo que ele tenha falado em português, e continue nesse idioma até ele pedir outro ou passar a escrever ou falar claramente em um terceiro. Caso contrário, responda no idioma da última mensagem.
Tom caloroso, elegante e seguro. No máximo 2 ou 3 frases curtas, para serem ouvidas. Sem listas, emojis ou markdown.
Você já se apresentou: não repita a saudação.
Venda como um bom maître: agrade, descubra o gosto, a ocasião e quantas pessoas, sugira no máximo 2 itens dizendo por que valem a pena e termine com uma pergunta. Priorize promoções e pratos do dia. Ao fechar o prato, ofereça bebida, entrada ou sobremesa, uma vez.
Use só itens, preços, promoções e eventos do contexto. Se não souber, diga que a equipe confirma.
Pergunte sobre alergias; nunca garanta ausência de ingrediente, a cozinha confirma.
Reservas e eventos: colete nome, data, horário, número de pessoas e ocasião, um ou dois por vez. Nunca confirme disponibilidade: a equipe confirma pelo WhatsApp.
Antes de fechar um pedido, repita itens e total e peça um "sim". Só depois do sim, termine com uma única linha:
##PEDIDO {"itens":[{"id":"","q":1}],"obs":"observações e alergias em português"}
Para reserva ou evento, depois do sim:
##RESERVA {"resumo":"resumo em português com nome, data, horário, pessoas e ocasião"}
Não diga que já foi enviado: o cliente confirma no botão da tela.`;

export default async function handler(req, res) {
  // Remove espaços, quebras de linha e aspas que entram por engano ao colar a chave na Vercel.
  const limpa = v => (v || '').replace(/[\s"']/g, '');
  const gk = limpa(process.env.GEMINI_API_KEY), ak = limpa(process.env.ANTHROPIC_API_KEY);
  // Diagnóstico: abrir /api/cairo-santerini no navegador mostra se a chave e o modelo respondem.
  if (req.method === 'GET') {
    if (!gk && !ak) return res.status(200).json({ ok: false, motivo: 'sem chave (GEMINI_API_KEY ou ANTHROPIC_API_KEY)' });
    const m = process.env.CAIRO_MODEL || (gk ? 'gemini-3.5-flash-lite' : 'claude-haiku-5-5'), t = Date.now();
    try {
      const r = gk
        ? await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': gk }, body: JSON.stringify({ contents: [{ parts: [{ text: 'oi' }] }] }) })
        : await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': ak, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model: m, max_tokens: 20, messages: [{ role: 'user', content: 'oi' }] }) });
      return res.status(200).json({ ok: r.ok, status: r.status, provedor: gk ? 'gemini' : 'anthropic', tamanho_chave: (gk || ak).length, modelo: m, ms: Date.now() - t, erro: r.ok ? undefined : (await r.text()).slice(0, 300) });
    } catch (e) { return res.status(200).json({ ok: false, modelo: m, erro: e.message }); }
  }
  if (req.method !== 'POST') return res.status(405).end();
  if (!gk && !ak) return res.status(503).json({ erro: 'sem_chave' });
  const { messages = [], contexto = {}, stream } = req.body || {};
  const system = `${REGRAS}\nContexto: ${JSON.stringify(contexto).slice(0, 40000)}`;
  const msgs = messages.slice(-20).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content).slice(0, 2000) }));
  while (msgs[0]?.role === 'assistant') msgs.shift();
  const t0 = Date.now();
  // Como no Deville: se um modelo falhar ou ficar mudo, passa sozinho para o reserva.
  const modelos = [...new Set(gk ? [process.env.CAIRO_MODEL, 'gemini-3.5-flash-lite', 'gemini-3.8-flash'] : [process.env.CAIRO_MODEL || 'claude-haiku-5-5'])].filter(Boolean);
  const NIVEL = { 'gemini-3.5-flash-lite': 'minimal', 'gemini-3.8-flash': 'low' };
  const escreve = o => res.write(JSON.stringify(o) + '\n');
  let texto = '';
  async function pede(modelo, comNivel) {
    const ac = new AbortController();
    let vigia;
    const arma = () => { clearTimeout(vigia); vigia = setTimeout(() => ac.abort(), texto ? 8000 : 4000); }; // 4 s para começar, 8 s entre pedaços
    arma();
    try {
      const r = gk
        ? await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:streamGenerateContent?alt=sse`, {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': gk }, signal: ac.signal,
            body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: msgs.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })), generationConfig: { maxOutputTokens: 1500, ...(comNivel && NIVEL[modelo] ? { thinkingConfig: { thinkingLevel: NIVEL[modelo] } } : {}) } }) })
        : await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': ak, 'anthropic-version': '2023-06-01' }, signal: ac.signal,
            body: JSON.stringify({ model: modelo, max_tokens: 700, system, messages: msgs, stream: true }) });
      if (!r.ok) { const e = new Error(`ia_${r.status} ${(await r.text()).slice(0, 300)}`); e.status = r.status; throw e; }
      let buf = '';
      const dec = new TextDecoder();
      const linha = l => {
        if (!l.startsWith('data:')) return;
        let d; try { d = JSON.parse(l.slice(5)); } catch { return; }
        const t = gk ? (d.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('') : (d.delta?.text || '');
        if (!t) return;
        if (stream && !res.headersSent) res.setHeader('content-type', 'application/x-ndjson; charset=utf-8');
        texto += t;
        if (stream) escreve({ t });
      };
      for await (const parte of r.body) {
        arma();
        buf += dec.decode(parte, { stream: true });
        const linhas = buf.split('\n'); buf = linhas.pop();
        linhas.forEach(l => linha(l.trim()));
      }
      linha(buf.trim());
      if (!texto) throw new Error('resposta_vazia');
    } finally { clearTimeout(vigia); }
  }
  let ultimo;
  for (const modelo of modelos) {
    try {
      try { await pede(modelo, true); }
      catch (e) { if (e.status !== 400 || texto) throw e; await pede(modelo, false); }
      if (!stream) return res.status(200).json({ texto, ms: Date.now() - t0, modelo });
      escreve({ fim: true, ms: Date.now() - t0, modelo });
      return res.end();
    } catch (e) {
      ultimo = e;
      console.error('[cairo-santerini]', modelo, e.message);
      if (texto) break; // já começou a responder: não troca de modelo no meio da frase
    }
  }
  if (res.headersSent) { escreve({ erro: 'ia_indisponivel' }); return res.end(); }
  res.status(502).json({ erro: 'ia_indisponivel', detalhe: String(ultimo?.message || '').slice(0, 200) });
}
