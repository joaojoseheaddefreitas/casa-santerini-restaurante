/* CAIRO — voz falada (Vercel Serverless Function) com vozes neurais do Microsoft Edge (pacote msedge-tts).
   Entrada: { texto, lang }   Saída: { audioContent } (MP3 em base64).
   Cada pedido abre uma conexão limpa e desiste em 2,5 s; o index.html repete o pedido em caso de falha.
   Usa o serviço "Ler em voz alta" do Edge, que não é uma API oficial para terceiros. */
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');

const MAX_CHARS = 450, TIMEOUT_MS = 2500;
const RITMO = '+5%', TOM = '-1%';
const FORMATO = OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3;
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
  if (/^pt/i.test(lang)) return 'pt-BR-AntonioNeural';
  if (VOZES[lang]) return VOZES[lang];
  const padrao = LANG_PADRAO[lang.split('-')[0]];
  return (padrao && VOZES[padrao]) || null;
}
function limpaTexto(t) {
  return String(t || '').replace(/\[\[lang:[^\]]*\]\]/g, '').replace(/[*_#`>]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS);
}
const xmlEscape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/* Impede que outros sites usem este endpoint pelo navegador dos visitantes deles. */
function origemValida(req) {
  const origem = req.headers && req.headers.origin;
  if (!origem) return true;
  try { return new URL(origem).host === req.headers.host; } catch (e) { return false; }
}

function sintetizaLimpo(voz, texto) {
  return new Promise((resolve, reject) => {
    const tts = new MsEdgeTTS({ connectionTimeoutMs: 2000, synthesisTimeoutMs: TIMEOUT_MS });
    let timer = null, fechado = false;
    const encerra = (fn, v) => {
      if (fechado) return;
      fechado = true;
      clearTimeout(timer);
      try { tts.close(); } catch (e) {}
      fn(v);
    };
    timer = setTimeout(() => encerra(reject, new Error('timeout_tts')), TIMEOUT_MS);
    tts.setMetadata(voz, FORMATO).then(() => {
      if (fechado) return;
      const { audioStream } = tts.toStream(xmlEscape(texto), { rate: RITMO, pitch: TOM });
      const partes = [];
      audioStream.on('data', d => partes.push(d));
      audioStream.on('error', e => encerra(reject, e));
      /* só "end" garante o áudio completo; "close" sozinho indica corte */
      audioStream.on('end', () => {
        const buf = Buffer.concat(partes);
        buf.length ? encerra(resolve, buf) : encerra(reject, new Error('audio_vazio'));
      });
      audioStream.on('close', () => { if (!audioStream.readableEnded) encerra(reject, new Error('audio_cortado')); });
    }).catch(e => encerra(reject, e));
  });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ erro: 'metodo_invalido' });
  if (!origemValida(req)) return res.status(403).json({ erro: 'origem_invalida' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  const texto = limpaTexto(body.texto), lang = normalizaLang(body.lang);
  if (!texto) return res.status(400).json({ erro: 'sem_texto' });
  const voz = escolheVoz(lang);
  if (!voz) return res.status(404).json({ erro: 'sem_voz_para_idioma', lang });
  const t0 = Date.now();
  try {
    const buf = await sintetizaLimpo(voz, texto);
    return res.status(200).json({ audioContent: buf.toString('base64'), ms: Date.now() - t0 });
  } catch (e) {
    const detalhe = (e && e.message) || 'falha';
    console.error('[CAIRO tts] falhou', voz, detalhe);
    return res.status(502).json({ erro: 'tts_indisponivel', detalhe, voz });
  }
};
