/* CAIRO Santerini — voz ElevenLabs. POST {texto,lang} -> {audioContent: MP3 em base64}. GET testa a chave e a voz. */
const VOZ_PADRAO = 'onwK4e9ZLuTAKqWW03F9'; /* Daniel; para trocar, crie ELEVENLABS_VOICE_ID na Vercel */
const MODELO = 'eleven_multilingual_v2', MAX_CHARS = 600;

const limpaTexto = t => String(t || '').replace(/\[\[lang:[^\]]*\]\]/g, '').replace(/[*_#`>]/g, '')
  .replace(/ma[iî]tre/gi, 'metre').replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS);

async function sintetiza(texto) {
  const chave = process.env.ELEVENLABS_API_KEY, voz = process.env.ELEVENLABS_VOICE_ID || VOZ_PADRAO;
  if (!chave) return { status: 500, erro: 'sem_chave' };
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voz)}?output_format=mp3_44100_128`, {
    method: 'POST', signal: AbortSignal.timeout(8500),
    headers: { 'xi-api-key': chave, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: texto, model_id: MODELO })
  });
  if (r.ok) return { status: 200, audio: Buffer.from(await r.arrayBuffer()).toString('base64') };
  const detalhe = (await r.text()).slice(0, 300);
  if (/quota/i.test(detalhe)) return { status: 429, erro: 'cota_esgotada', detalhe };
  if (r.status === 402 || r.status === 404 || /voice_not_found|paid_plan/i.test(detalhe)) return { status: 424, erro: 'voz_indisponivel', detalhe };
  return { status: 502, erro: 'tts_indisponivel', detalhe: r.status + ' ' + detalhe };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).json({ erro: 'metodo_invalido' });
  const origem = req.headers && req.headers.origin;
  if (origem) { try { if (new URL(origem).host !== req.headers.host) return res.status(403).json({ erro: 'origem_invalida' }); } catch (e) { return res.status(403).json({ erro: 'origem_invalida' }); } }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const texto = req.method === 'GET' ? 'Oi' : limpaTexto(body && body.texto);
  if (!texto) return res.status(400).json({ erro: 'sem_texto' });
  try {
    const s = await sintetiza(texto);
    if (req.method === 'GET') return res.status(200).json({ voz_ok: s.status === 200, erro: s.erro, detalhe: s.detalhe });
    if (s.status === 200) return res.status(200).json({ audioContent: s.audio });
    console.error('[CAIRO tts]', s.erro, s.detalhe);
    return res.status(s.status).json({ erro: s.erro, detalhe: s.detalhe });
  } catch (e) {
    return res.status(502).json({ erro: 'tts_indisponivel', detalhe: String(e.message).slice(0, 200) });
  }
}
