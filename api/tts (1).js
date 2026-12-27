// Voz do CAIRO (Microsoft Edge TTS): {texto,lang} -> {audioContent} em MP3 base64
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const VOZES = { pt: 'pt-BR-AntonioNeural', en: 'en-US-GuyNeural', es: 'es-ES-AlvaroNeural', fr: 'fr-FR-HenriNeural', it: 'it-IT-DiegoNeural', de: 'de-DE-ConradNeural' };

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  const { texto, lang = 'pt-BR' } = req.body || {};
  if (!texto) return res.status(400).json({ erro: 'sem_texto' });
  const voz = VOZES[String(lang).slice(0, 2).toLowerCase()] || VOZES.pt;
  const seguro = String(texto).slice(0, 500).replace(/&/g, ' e ').replace(/[<>]/g, ' ');
  let erro;
  for (let n = 0; n < 2; n++) { // como no Deville: limite de tempo e nova tentativa com conexão limpa
    try { return res.json({ audioContent: (await sintetiza(voz, seguro)).toString('base64') }); }
    catch (e) { erro = e; }
  }
  res.status(502).json({ erro: 'voz_indisponivel', detalhe: String(erro?.message || erro).slice(0, 200) });
}

async function sintetiza(voz, texto) {
  const tts = new MsEdgeTTS();
  let timer;
  const limite = new Promise((_, nao) => { timer = setTimeout(() => nao(new Error('timeout')), 4500); });
  const gera = (async () => {
    await tts.setMetadata(voz, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(texto, { rate: '+8%', volume: '+50%' });
    const partes = [];
    for await (const p of audioStream) partes.push(p);
    const buf = Buffer.concat(partes);
    if (!buf.length) throw new Error('audio_vazio');
    return buf;
  })();
  try { return await Promise.race([gera, limite]); }
  finally { clearTimeout(timer); gera.catch(() => {}); try { tts.close(); } catch {} }
}
