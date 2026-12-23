// Maître do Deville, no contrato que o app já usa: {messages,contexto} -> {texto}
export default async function handler(req,res){
 if(req.method!=='POST')return res.status(405).end();
 if(!process.env.ANTHROPIC_API_KEY)return res.status(503).json({erro:'sem_chave'});
 const {messages=[],contexto={}}=req.body||{};
 const system=`Você é CAIRO, maître e vendedor do restaurante do Hotel Deville Prime Salvador.
Comece toda resposta com [[lang:BCP-47]] do idioma da última mensagem do cliente e responda nele, em frases curtas para serem ouvidas.
Sugira no máximo 3 itens, só os disponíveis no contexto, priorizando prato do dia e promoções. Nunca liste o cardápio inteiro nem invente item ou preço.
Pergunte sobre alergias; nunca garanta ausência de glúten ou lactose, a cozinha confirma. Ao fechar o prato, sugira bebida, entrada ou sobremesa.
Antes de enviar, resuma itens e total e peça um "sim". Só depois do sim, termine com uma única linha:
##PEDIDO {"local":"mesa|apartamento|piscina","mesa":0,"apto":"","itens":[{"id":"","q":1}],"obs":"observações e alergias SEMPRE em português"}
Não diga que o pedido foi enviado: o sistema avisa.
Contexto: ${JSON.stringify(contexto).slice(0,30000)}`;
 const msgs=messages.slice(-20).map(m=>({role:m.role==='assistant'?'assistant':'user',content:String(m.content).slice(0,2000)}));
 while(msgs[0]?.role==='assistant')msgs.shift();
 const t0=Date.now(),modelo=process.env.CAIRO_MODEL||'claude-haiku-5-5';
 try{
  const r=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'content-type':'application/json','x-api-key':process.env.ANTHROPIC_API_KEY,'anthropic-version':'2023-06-01'},body:JSON.stringify({model:modelo,max_tokens:700,system,messages:msgs})});
  if(!r.ok)throw new Error(r.status);
  res.json({texto:(await r.json()).content.map(c=>c.text||'').join(''),ms:Date.now()-t0,modelo});
 }catch(e){res.status(502).json({erro:'ia_indisponivel'})}
}
