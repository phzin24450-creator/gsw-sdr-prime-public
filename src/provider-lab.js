// Server-side laboratory. Configuration and credentials never come from chat messages.
const endpoints = {
  zai: 'https://api.z.ai/api/paas/v4/chat/completions',
  nvidia: 'https://integrate.api.nvidia.com/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  kilo: 'https://ai-gateway.kilo.ai/api/v1/chat/completions',
};

export function selectRoute(routes, choice, stage) {
  const available = routes.filter(r => r.enabled === true && r.freeConfirmed === true &&
    r.key && r.stages.includes(stage) && r.model && !/^(auto|openrouter\/free|kilo-auto\/free)$/i.test(r.model) &&
    (Object.hasOwn(endpoints,r.provider) || r.provider === 'cloudflare' || r.provider === 'gemini') &&
    (r.provider !== 'openrouter' || r.executor) &&
    (r.provider !== 'gemini' || r.model === 'gemini-3.1-flash-lite'));
  if (choice !== 'auto') {
    const route = available.find(r => r.id === choice);
    if (!route) throw Error('Rota indisponível ou incompatível com a etapa');
    return route;
  }
  const ranked = available.filter(r => r.evidence?.[stage]?.run &&
    r.evidence[stage].criticalErrors === 0 && Number.isFinite(r.evidence[stage].score))
    .sort((a,b) => b.evidence[stage].score - a.evidence[stage].score);
  if (!ranked.length) throw Error('Nenhuma rota com avaliação registrada para esta etapa');
  return ranked[0];
}

export async function requestRoute(route, googleUrl, options, call, fetcher) {
  Object.assign(call,{provider:route.provider,requestedModel:route.model,returnedModel:null,
    executor:null,costUsd:null});
  if (route.provider === 'gemini') {
    return fetcher(googleUrl,{...options,redirect:'error',headers:{'Content-Type':'application/json','x-goog-api-key':route.key}});
  }
  let url = endpoints[route.provider];
  if (route.provider === 'cloudflare' && /^[a-f0-9]{32}$/i.test(route.accountId))
    url = 'https://api.cloudflare.com/client/v4/accounts/'+route.accountId+'/ai/v1/chat/completions';
  if (!url) throw Error('Endpoint indisponível');
  const payload = JSON.parse(options.body);
  const settings = payload.generationConfig;
  const messages = [
    {role:'system',content:payload.systemInstruction.parts[0].text+
      '\nRetorne apenas um objeto JSON conforme o contrato: '+JSON.stringify(settings.responseSchema)},
    {role:'user',content:payload.contents[0].parts[0].text}
  ];
  const body = {model:route.model,messages,max_tokens:settings.maxOutputTokens,temperature:settings.temperature};
  if (route.provider === 'openrouter') body.provider={only:[route.executor],allow_fallbacks:false};
  const response = await fetcher(url,{method:'POST',signal:options.signal,redirect:'error',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+route.key},body:JSON.stringify(body)});
  if (!response.ok) return response;
  const data = await response.json();
  call.returnedModel = data.model ?? null;
  call.executor = data.provider ?? (['kilo','openrouter'].includes(route.provider)?null:route.provider);
  const cost = data.usage?.cost;
  if (Number.isFinite(cost) && cost>=0) call.costUsd=cost;
  if (!call.returnedModel || call.returnedModel!==route.model ||
      (route.provider==='openrouter' && call.executor?.toLowerCase()!==route.executor.toLowerCase()))
    return Response.json({error:'identidade da rota não confirmada'},{status:422});
  const first = data.choices?.[0];
  const usage = data.usage ?? {};
  return Response.json({usageMetadata:{promptTokenCount:usage.prompt_tokens,candidatesTokenCount:usage.completion_tokens,
    totalTokenCount:usage.total_tokens},candidates:[{finishReason:first?.finish_reason==='stop'?'STOP':'INCOMPLETE',
    content:{parts:[{text:first?.message?.content}]}}]});
}

export async function researchPublicCompany(company,{apiKey,fetcher=fetch}={}) {
  if (!apiKey || typeof company!=='string' || !company.trim() || company.length>150)
    throw Error('Pesquisa requer empresa e credencial autorizada');
  const response=await fetcher('https://api.parallel.ai/v1/search',{method:'POST',redirect:'error',
    signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json','x-api-key':apiKey},
    body:JSON.stringify({objective:'Localizar o site e páginas públicas da empresa indicada.',
      search_queries:[company.trim()],max_results:4})});
  if (!response.ok) throw Error('Parallel HTTP '+response.status);
  const data=await response.json();
  if (!Array.isArray(data.results)) throw Error('Resposta de pesquisa inválida');
  const retrievedOn=new Date().toISOString().slice(0,10);
  return data.results.slice(0,4).filter(r=>typeof r.url==='string' && /^https?:\/\//i.test(r.url)).map(r=>({
    url:r.url,title:r.title,publishedOn:r.publish_date??null,retrievedOn,
    excerpts:(Array.isArray(r.excerpts)?r.excerpts:[]).filter(x=>typeof x==='string').slice(0,3),
    status:'aguarda_conferencia',searchId:data.search_id??null
  }));
}

// Only an operator-confirmed observation crosses into the existing evidence register.
export function confirmedResearchContext(candidate,{observation,verifiedOn}={}) {
  if(candidate?.status!=='aguarda_conferencia' || typeof observation!=='string' || !observation.trim() ||
    !/^\d{4}-\d{2}-\d{2}$/.test(verifiedOn??'') || !/^https?:\/\//i.test(candidate.url))
    throw Error('Confirme a página, a observação e a data antes de planejar');
  return {observation:observation.trim(),sourceUrl:candidate.url,verifiedOn};
}
