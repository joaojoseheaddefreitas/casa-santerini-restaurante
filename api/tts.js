// Voz do CAIRO (Microsoft Edge TTS): {texto,lang} -> {audioContent} em MP3 base64
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const VOZES = { pt: 'pt-BR-AntonioNeural', en: 'en-US-GuyNeural', es: 'es-ES-AlvaroNeural', fr: 'fr-FR-HenriNeural', it: 'it-IT-DiegoNeural', de: 'de-DE-ConradNeural' };

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  const { texto, lang = 'pt-BR' } = req.body || {};
  if (!texto) return res.status(400).json({ erro: 'sem_texto' });
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(VOZES[String(lang).slice(0, 2).toLowerCase()] || VOZES.pt, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const seguro = String(texto).slice(0, 500).replace(/&/g, ' e ').replace(/[<>]/g, ' ');
    const { audioStream } = tts.toStream(seguro, { rate: '+8%', volume: '+50%' });
    const partes = [];
    for await (const p of audioStream) partes.push(p);
    res.json({ audioContent: Buffer.concat(partes).toString('base64') });
  } catch (e) {
    res.status(502).json({ erro: 'voz_indisponivel', detalhe: String(e.message || e).slice(0, 200) });
  } finally {
    try { tts.close(); } catch {}
  }
}
