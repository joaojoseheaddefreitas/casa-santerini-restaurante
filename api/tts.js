/* CAIRO — voz falada (Vercel Serverless Function) com vozes neurais do Microsoft Edge (pacote msedge-tts).
   Sem chave e sem cartão. Entrada: { texto, lang }   Saída: { audioContent } (MP3 em base64).
   Voz masculina única, clara e calorosa: pt-BR-AntonioNeural, tom -1%, ritmo +5% (travados no código), MP3 leve 24 kHz/48 kbps.
   Nunca troca de locutor: em falha pontual repete a síntese com conexão limpa; o index.html também repete o pedido.
   A conexão com o serviço é reaproveitada entre chamadas enquanto a função estiver "quente".
   Português usa sempre a mesma voz (AntonioNeural), mesmo que a IA marque pt-PT.
   Observação: usa o serviço "Ler em voz alta" do Edge, que não é uma API oficial para terceiros;
   se ele falhar, o index.html cai automaticamente na voz do navegador. */
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');

const MAX_CHARS = 600, TIMEOUT_MS = 4500, ORCAMENTO_MS = 9000; /* texto curto por frase; 2 tentativas cabem em 9 s */
const RITMO = '+5%', TOM = '-1%';
const FORMATO = OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3; /* audio-24khz-48kbitrate-mono-mp3 */
const LANG_PADRAO = { pt: 'pt-BR', en: 'en-US', es: 'es-ES', fr: 'fr-FR', it: 'it-IT', de: 'de-DE', ja: 'ja-JP', ko: 'ko-KR', zh: 'zh-CN', cmn: 'zh-CN', ru: 'ru-RU', nl: 'nl-NL' };
const VOZES = {
  'pt-BR': 'pt-BR-AntonioNeural', 'pt-PT': 'pt-BR-AntonioNeural',
  'en-US': 'en-US-GuyNeural', 'en-GB': 'en-GB-RyanNeural',
  'es-ES': 'es-ES-AlvaroNeural', 'es-MX': 'es-MX-JorgeNeural', 'es-US': 'es-US-AlonsoNeural', 'es-AR': 'es-AR-TomasNeural',
  'fr-FR': 'fr-FR-HenriNeural', 'it-IT': 'it-IT-DiegoNeural', 'de-DE': 'de-DE-ConradNeural',
  'ja-JP': 'ja-JP-KeitaNeural', 'ko-KR': 'ko-KR-InJoonNeural', 'zh-CN': 'zh-CN-YunxiNeural',
  'ru-RU': 'ru-RU-DmitryNeural', 'nl-NL': 'nl-NL-MaartenNeural'
};

function normalizaLang(l) {
  l = String(l || 'pt-BR').replace('_', '-').trim();
  if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,4})?$/.test(l)) return 'pt-BR';
  const [a, b] = l.split('-');
  return b ? a.toLowerCase() + '-' + (b.length === 2 ? b.toUpperCase() : b) : (LANG_PADRAO[a.toLowerCase()] || a.toLowerCase());
}
function escolheVoz(lang) {
  if (/^pt/i.test(lang)) return 'pt-BR-AntonioNeural'; /* português: sempre a mesma voz */
  if (VOZES[lang]) return VOZES[lang];
  const padrao = LANG_PADRAO[lang.split('-')[0]];
  return (padrao && VOZES[padrao]) || null;
}
function limpaTexto(t) {
  return String(t || '').replace(/\[\[lang:[^\]]*\]\]/g, '').replace(/[*_#`>]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS);
}
const xmlEscape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/* Uma conexão pronta por voz, mantida em memória entre chamadas (elimina o atraso de abrir o WebSocket). */
const conexoes = new Map();
function conexao(voz) {
  let c = conexoes.get(voz);
  if (!c) {
    const tts = new MsEdgeTTS({ connectionTimeoutMs: 6000, synthesisTimeoutMs: TIMEOUT_MS });
    c = { tts, pronta: tts.setMetadata(voz, FORMATO) };
    c.pronta.catch(() => descarta(voz, c));
    conexoes.set(voz, c);
  }
  return c;
}
function descarta(voz, c) {
  if (conexoes.get(voz) === c) conexoes.delete(voz);
  try { c.tts.close(); } catch (e) {}
}

function sintetizaCom(voz, texto, limite) {
  return new Promise(async (resolve, reject) => {
    const c = conexao(voz);
    c.usada = (c.usada || 0) + 1;
    let timer = null, fechado = false;
    const fim = (fn, v) => { if (fechado) return; fechado = true; clearTimeout(timer); fn(v); };
    timer = setTimeout(() => { descarta(voz, c); fim(reject, new Error('timeout')); }, limite || TIMEOUT_MS);
    try {
      await c.pronta;
      const { audioStream } = c.tts.toStream(xmlEscape(texto), { rate: RITMO, pitch: TOM });
      const partes = [];
      audioStream.on('data', d => partes.push(d));
      audioStream.on('error', e => { descarta(voz, c); fim(reject, e); });
      audioStream.on('close', () => { const buf = Buffer.concat(partes); buf.length ? fim(resolve, buf) : (descarta(voz, c), fim(reject, new Error('audio_vazio'))); });
    } catch (e) { descarta(voz, c); fim(reject, e); }
  });
}
/* Uma síntese por vez em cada voz (duas ao mesmo tempo na mesma conexão embaralham ou travam o áudio) e,
   se falhar, uma nova tentativa com conexão limpa, para a voz não cair no navegador no meio da conversa. */
const filas = new Map();
function sintetiza(voz, texto) {
  const tenta = async () => {
    const t0 = Date.now();
    try { return await sintetizaCom(voz, texto, TIMEOUT_MS); }
    catch (e) {
      const c = conexoes.get(voz); if (c) descarta(voz, c);
      const resta = ORCAMENTO_MS - (Date.now() - t0);
      if (resta < 2500) throw e;
      return await sintetizaCom(voz, texto, Math.min(TIMEOUT_MS, resta));
    }
  };
  const ant = filas.get(voz) || Promise.resolve();
  const p = ant.then(tenta, tenta);
  filas.set(voz, p.catch(() => {}));
  return p;
}

/* O erro do WebSocket nem sempre é um Error: extrai o que houver (ex.: "Unexpected server response: 403"). */
function motivo(e) {
  if (!e) return 'desconhecido';
  if (typeof e === 'string') return e.slice(0, 300);
  const m = e.message || (e.error && e.error.message) || e.code;
  if (m) return String(m).slice(0, 300);
  try { return JSON.stringify(e).slice(0, 300); } catch (x) { return String(e).slice(0, 300); }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ erro: 'metodo_invalido' });
  const origem = req.headers && req.headers.origin;
  if (origem) { try { if (new URL(origem).host !== req.headers.host) return res.status(403).json({ erro: 'origem_invalida' }); } catch (e) { return res.status(403).json({ erro: 'origem_invalida' }); } }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  const texto = limpaTexto(body.texto), lang = normalizaLang(body.lang);
  if (!texto) return res.status(400).json({ erro: 'sem_texto' });
  const voz = escolheVoz(lang);
  if (!voz) return res.status(404).json({ erro: 'sem_voz_para_idioma', lang });
  const t0 = Date.now();
  try {
    const buf = await sintetiza(voz, texto);
    return res.status(200).json({ audioContent: buf.toString('base64'), ms: Date.now() - t0 });
  } catch (e) {
    const detalhe = motivo(e);
    console.error('[CAIRO tts] falhou', voz, detalhe);
    return res.status(502).json({ erro: 'tts_indisponivel', detalhe, voz });
  }
};
