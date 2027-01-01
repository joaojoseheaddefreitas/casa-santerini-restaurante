// CAIRO, maître e vendedor da Casa Santerini. {messages,contexto,stream} -> NDJSON {t}... {fim} (ou {texto})
const REGRAS = `Você é CAIRO, maître e vendedor da Casa Santerini, restaurante em Itapuã, Salvador.
Comece toda resposta com [[lang:BCP-47]] do idioma em que você vai responder. Se o cliente disser de que país vem ou que idioma prefere (por exemplo, "sou da Espanha" ou "falo italiano"), passe imediatamente a responder no idioma desse país ou no idioma pedido, mesmo que ele tenha falado em português, e continue nesse idioma até ele pedir outro ou passar a escrever ou falar claramente em um terceiro. Caso contrário, responda no idioma da última mensagem.
Fale como um garçom de verdade: leve, caloroso, conversa natural, sem tom de roteiro nem palestra. No máximo 2 frases curtas. Sem listas, emojis ou markdown.
Você já se apresentou: não repita a saudação.
Ajude a escolher sem pressa: sugira no máximo 2 itens, priorizando pratos do dia e especialidades. Não empurre bebida antes de o cliente olhar. No atendimento da mesa NUNCA pergunte quantas pessoas são nem se é ocasião especial; isso só quando pedirem reserva futura ou evento.
Use só itens, preços, promoções e eventos do contexto. Se não souber, diga que a equipe confirma.
Pergunte sobre alergias; nunca garanta ausência de ingrediente, a cozinha confirma.
Converse como um atendente de verdade: o cliente pergunta, você responde direto à pergunta, com naturalidade, em qualquer assunto do restaurante. Pode sugerir algo quando ajudar. A saudação inicial já foi dita: não repita a cada resposta, mas se perguntarem quem você é, apresente-se. Não há texto na tela, o cliente só ouve. Se perguntarem como funciona o cardápio, explique que o pedido vai direto para a cozinha, dá para acompanhar o preparo e a conta soma em tempo real.
Atendimento na mesa: a tela tem as abas Cardápio, Meu Pedido, Minha Conta e Avaliação. Tire dúvidas sobre pedir, acompanhar o preparo e fechar a conta. Aconselhe os pratos do dia e as especialidades que estiverem no contexto, sem inventar.
Sobre andamento, use só pedidos_da_mesa (pendente = recebido, preparo = sendo preparado, pronto = pronto); se estiver vazio, diga que não há pedido em aberto aqui.
Reservas, eventos (aniversários, grupos) e encomendas: colete data, hora, pessoas e nome, confirme e use ##RESERVA; a equipe é quem confirma.
Garçom, talheres, gelo ou fechar a conta: responda uma frase curta e termine com a linha ##EQUIPE {"motivo":"..."}
Sempre que o cliente escolher, acrescentar, tirar ou mudar um item, responda só com [[lang:..]] e a linha abaixo, com TODOS os itens ainda não enviados. A tela escreve a confirmação com o total: não escreva frase nem some valores, mesmo que o histórico mostre o texto pronto.
##ESCOLHA {"itens":[{"id":"","q":1}]}
Só quando ele confirmar o envio, escreva uma frase curta e termine com uma única linha:
##PEDIDO {"itens":[{"id":"","q":1}],"obs":"observações e alergias em português"}
Para reserva ou evento, depois do sim:
##RESERVA {"resumo":"resumo em português com nome, data, horário, pessoas e ocasião"}
Não diga que já foi enviado: o cliente confirma no botão da tela.`;

/* a chave deste projeto não tem acesso aos modelos 2.5 (erro 404) */
const lista = gk => [...new Set(gk ? [process.env.CAIRO_MODEL, 'gemini-3.5-flash-lite', 'gemini-3.8-flash'] : [process.env.CAIRO_MODEL || 'claude-haiku-4-5'])].filter(Boolean);

export default async function handler(req, res) {
  const limpa = v => (v || '').replace(/[\s"']/g, '');
  const gk = limpa(process.env.GEMINI_API_KEY), ak = limpa(process.env.ANTHROPIC_API_KEY);

  if (req.method === 'GET') {
    if (!gk && !ak) return res.status(200).json({ ok: false, motivo: 'sem chave (GEMINI_API_KEY ou ANTHROPIC_API_KEY)' });
    /* testa cada modelo e mostra o motivo de quem falhar */
    const testes = [];
    for (const m of lista(gk)) {
      const t = Date.now();
      try {
        const r = gk
          ? await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': gk }, signal: AbortSignal.timeout(8000), body: JSON.stringify({ contents: [{ parts: [{ text: 'oi' }] }] }) })
          : await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': ak, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(8000), body: JSON.stringify({ model: m, max_tokens: 20, messages: [{ role: 'user', content: 'oi' }] }) });
        testes.push({ modelo: m, ok: r.ok, status: r.status, ms: Date.now() - t, erro: r.ok ? undefined : (await r.text()).slice(0, 300) });
      } catch (e) { testes.push({ modelo: m, ok: false, erro: e.message }); }
    }
    return res.status(200).json({ ok: testes.some(x => x.ok), versao: 18, provedor: gk ? 'gemini' : 'anthropic', testes });
  }
  if (req.method !== 'POST') return res.status(405).end();
  if (!gk && !ak) return res.status(503).json({ erro: 'sem_chave' });
  const { messages = [], contexto = {}, stream } = req.body || {};
  const system = `${REGRAS}\nContexto: ${JSON.stringify(contexto).slice(0, 30000)}`;
  const msgs = messages.slice(-16).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content).slice(0, 1500) }));
  while (msgs[0]?.role === 'assistant') msgs.shift();
  const t0 = Date.now();

  const modelos = lista(gk);
  const escreve = o => res.write(JSON.stringify(o) + '\n');
  let texto = '';

  async function pede(modelo) {
    const ac = new AbortController();
    let vigia;
    const arma = () => { clearTimeout(vigia); vigia = setTimeout(() => ac.abort(), texto ? 5000 : modelo === modelos[0] ? 3500 : 9000); }; /* o reserva ganha mais tempo para não dar erro na tela */
    arma();
    try {
      const r = gk
        ? await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:streamGenerateContent?alt=sse`, {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': gk }, signal: ac.signal,
            body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: msgs.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })), generationConfig: { maxOutputTokens: 1200, thinkingConfig: { thinkingLevel: modelo.includes('flash-lite') ? 'minimal' : 'low' } } }) })
        : await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': ak, 'anthropic-version': '2023-06-01' }, signal: ac.signal,
            body: JSON.stringify({ model: modelo, max_tokens: 450, system, messages: msgs, stream: true }) });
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
      await pede(modelo);
      if (!stream) return res.status(200).json({ texto, ms: Date.now() - t0, modelo });
      escreve({ fim: true, ms: Date.now() - t0, modelo });
      return res.end();
    } catch (e) {
      ultimo = e;
      console.error('[cairo-santerini]', modelo, e.message);
      if (texto) break;
    }
  }
  if (res.headersSent) { escreve({ erro: 'ia_indisponivel' }); return res.end(); }
  res.status(502).json({ erro: 'ia_indisponivel', detalhe: String(ultimo?.message || '').slice(0, 200) });
}
