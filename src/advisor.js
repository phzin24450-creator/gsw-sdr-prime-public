import {selectRoute,requestRoute} from './provider-lab.js';
import {turnTask,taskIssues} from './turn-task.js';
import { CLAIM_AUDIT_SCHEMA, CLAIM_REVIEW_POLICY, claimUnits, auditClaims, premiseFindings, promisedReturn, evidenceScope, repairFindings, claimAuditSchema, decodeClaimAudit } from './claims.js';
import { classify, fold, INTENTS } from './intent.js';
import { MODES } from './core.js';

import { commercialPrompt, reviewCopy, polishCopy, minimize } from './commercial.js';

function serviceFromHistory(messages = []) {
 for(const m of [...messages].reverse()) {const s=fold(m.text||'');if(/landing page/.test(s))return 'landing page';if(/\bsite/.test(s))return 'site profissional';}return null;
}
export function localDraft() {
 return 'A geração por IA está indisponível. Escreva sua resposta manualmente e revise o contexto antes de usar.';
}

export function getLatestInbound(conversation) {
  return [...(conversation.messages || [])].reverse().find(m => m.direction === 'inbound');
}

export function prepareDecision(conversation, { manual = false, opening = false } = {}) {
  if (!(conversation.mode === MODES.AI_ACTIVE || (manual && conversation.mode === MODES.HUMAN)) || conversation.optedOut) return { canDraft: false, reason: 'Modo humano/pausado, atendimento humano solicitado ou opt-out' };
  if (opening) {
    if (!manual || conversation.messages?.length) return {canDraft:false,reason:'Primeiro contato disponível apenas antes de mensagens registradas.'};
    return {canDraft:true,opening:true,intent:'OPENING',latest:{id:null,text:''},
      fallback:localDraft()};
  }
  const latest = getLatestInbound(conversation);
  if (!latest) return { canDraft: false, reason: 'Nenhuma mensagem recebida' };
  const intent = classify(latest.text);
  if (intent === INTENTS.OPT_OUT || intent === INTENTS.HUMAN_REQUEST) return { canDraft: false, reason: 'Deve ser tratado por humano ou interrompido' };
  return { canDraft: true, intent, latest, fallback: localDraft(intent, latest.text, { ...conversation.context, service: serviceFromHistory(conversation.messages) }) };
}

function rulesVariant() { return localDraft(); }

export const GEMINI_MODEL = 'gemini-3.1-flash-lite';
const GENERATION_ERRORS = Object.freeze({
  missing_key:'A geração Gemini não está configurada nesta instalação. Você pode editar a resposta manualmente.',
  invalid_key:'O Gemini recusou a chave de API (HTTP 401). Confira a credencial.',
  invalid_request:'O Gemini recusou a configuração da requisição ou da chave (HTTP 400).',
  permission_denied:'O projeto ou a chave não tem acesso ao Gemini (HTTP 403).',
  quota_exceeded:'O limite ou a cota gratuita do Gemini foi atingido (HTTP 429). Aguarde a renovação; cobrança não foi ativada.',
  model_unavailable:'O modelo Gemini não está disponível para este projeto (HTTP 404).',
  provider_unavailable:'O Gemini está temporariamente indisponível.',
  timeout:'Uma etapa do Gemini excedeu o tempo limite de 45 segundos.',
  network_error:'Não foi possível conectar ao Gemini.',
  safety_block:'O Gemini bloqueou a resposta por segurança. Revise a mensagem e o contexto.',
  invalid_response:'O Gemini não retornou uma resposta completa utilizável.',
  quality_block:'A resposta do Gemini não passou pela revisão de qualidade. Gere outra versão ou altere o estilo.',
  research_required:'Antes de abordar, pesquise e registre um gancho específico com fonte e data. Nome, nicho e intenção de vender não bastam.',
  no_opportunity:'Não abordar agora: não há oportunidade fundamentada para esta conversa.',
  invalid_model:'O modelo configurado não é o modelo gratuito aprovado para esta integração.'
});
class GenerationError extends Error { constructor(code, status) {super(GENERATION_ERRORS[code]);this.code=code;if(Number.isInteger(status))this.httpStatus=status;} }
// Per-request telemetry contains numbers and enumerated status only, never bodies/headers.
async function modelJSON(url, options, {fetcher,trace,stage,lab,timeoutMs=45000}) {
 const controller=new AbortController(),started=Date.now();
 const remaining=180000-(started-trace.startedAt);
 if(remaining<=0||trace.calls.length>=4)throw new GenerationError('timeout');
 const timeout=Math.min(45000,timeoutMs,remaining);
 const call={stage,attempt:trace.calls.length+1,requestBytes:Buffer.byteLength(options.body),httpStatus:null,durationMs:0,timeoutMs:timeout};
 const requestedThinking=JSON.parse(options.body).generationConfig?.thinkingConfig?.thinkingLevel;
 if(['MINIMAL','LOW','MEDIUM','HIGH'].includes(requestedThinking))call.thinkingLevel=requestedThinking;
 trace.calls.push(call);
 const timer=setTimeout(()=>controller.abort(),timeout);
 try {
  let response;
  if (lab) {
    let route;
    try {route=selectRoute(lab.routes,lab[stage],stage);} catch {throw new GenerationError('invalid_model');}
    response = await requestRoute(route,url,{...options,signal:controller.signal},call,fetcher);
    if (!lab.comparison && lab.fallback?.[stage] && [502,503,504].includes(response.status)) {
      call.httpStatus=response.status;
      call.errorCode='provider_unavailable';
      call.durationMs=Date.now()-started;
      const alternative=lab.fallback[stage];
      if (alternative!==route.id) return modelJSON(url,options,{fetcher,trace,stage,timeoutMs,
        lab:{...lab,[stage]:alternative,fallback:null}});
    }
  } else response=await fetcher(url,{...options,signal:controller.signal});
  call.httpStatus=Number.isInteger(response.status)?response.status:(response.ok?200:null);
  if(!response.ok)throw new GenerationError(({400:'invalid_request',401:'invalid_key',403:'permission_denied',404:'model_unavailable',429:'quota_exceeded'})[response.status]||'provider_unavailable',response.status);
  let data;
  try{data=await response.json();}catch(error){if(controller.signal.aborted)throw error;throw new GenerationError('invalid_response');}
  if(controller.signal.aborted)throw new GenerationError('timeout');
  if (lab && call.provider==='gemini') {
    call.returnedModel=data.modelVersion??null;
    call.executor='gemini';
  }
  const usage=data.usageMetadata||{};
  call.tokens=Object.fromEntries(['promptTokenCount','candidatesTokenCount','totalTokenCount','thoughtsTokenCount'].filter(k=>Number.isSafeInteger(usage[k])&&usage[k]>=0).map(k=>[k,usage[k]]));
  const finish=data.candidates?.[0]?.finishReason;
  if(['STOP','MAX_TOKENS','SAFETY','RECITATION','BLOCKLIST','PROHIBITED_CONTENT','SPII'].includes(finish))call.finishReason=finish;
  if(lab?.onOutput) lab.onOutput({stage,provider:call.provider,model:call.returnedModel,output:data.candidates?.[0]?.content?.parts?.filter(p=>!p.thought).map(p=>p.text).join('')??null});
  return data;
 }catch(error){
  const failure=(controller.signal.aborted||error.name==='AbortError')?new GenerationError('timeout'):error instanceof GenerationError?error:new GenerationError('network_error');
  call.errorCode=failure.code;failure.stage=stage;failure.telemetry=trace;throw failure;
 }finally{clearTimeout(timer);call.durationMs=Date.now()-started;}
}
export function generationFailure(error) {
  const code=error instanceof GenerationError?error.code:'provider_unavailable';
  return {provider:'gemini',status:'fallback',errorCode:code,message:GENERATION_ERRORS[code],...(error.httpStatus?{httpStatus:error.httpStatus}:{}),...(error.stage?{stage:error.stage}:{}),...(error.telemetry?{telemetry:error.telemetry}:{})};
}
export function commercialRecommendation(error,model=GEMINI_MODEL) {
  const provider=error.planningProvider||'gemini';
  return {created:false,ready:false,text:'',provider,reason:error.message,generationMeta:{provider,model:provider==='rules'?null:model,status:error.code==='no_opportunity'?'not_recommended':'needs_context',errorCode:error.code,commercialDecision:error.contactPlan?{contactPlan:error.contactPlan}:null}};
}
export const generationPrompt = commercialPrompt;
const COMMERCIAL_SCHEMA={type:'OBJECT',properties:{
 contactPlan:{type:'OBJECT',properties:{action:{type:'STRING',enum:['draft','research','do_not_approach']},strength:{type:'STRING',enum:['strong','plausible','insufficient']},service:{type:'STRING',enum:['site','landing_page','none']},evidenceRefs:{type:'ARRAY',items:{type:'STRING'}},recommendation:{type:'STRING',enum:['INVESTIGAR','AVANÇAR','NÃO PROPOR']},changeCondition:{type:'STRING',description:'Nota privada concisa: qual informação ou mudança concreta alteraria a decisão. Não invente lacuna.'},buyerTask:{type:'STRING'},contactReason:{type:'STRING'},pageRole:{type:'STRING'},nextMove:{type:'STRING'},researchNeeded:{type:'STRING'}},required:['action','strength','service','evidenceRefs','recommendation','changeCondition','buyerTask','contactReason','pageRole','nextMove','researchNeeded']},
 strategy:{type:'STRING',enum:['interesse','motivo','esclarecimento','descoberta','valor','objecao','qualificacao','autorizacao','retomada','encerramento']},
 interlocutor:{type:'STRING',description:'Nome/cargo somente quando declarado; senão Desconhecido.'},
 unknowns:{type:'ARRAY',items:{type:'STRING'}},
 text:{type:'STRING',description:'Mensagem original em português, curta e centrada em UM assunto concreto. Não afirmar que a PRIME atende empresas desse setor ou empresas como o lead. Uma saudação permite explicar uma possibilidade pertinente, não listar portfólio nem pedir diagnóstico amplo. No máximo UMA informação solicitada, inclusive pedidos implícitos; não unir atendimento, site, presença digital e orçamento como opções.'}},required:['contactPlan','strategy','interlocutor','unknowns','text']};
const REVIEW_SCHEMA={type:'OBJECT',properties:{
 claimAudit:CLAIM_AUDIT_SCHEMA,
 quality:{type:'OBJECT',properties:Object.fromEntries(['factualSafety','planQuality','messageQuality'].map(k=>[k,{type:'STRING',enum:['pass','revise']}])),required:['factualSafety','planQuality','messageQuality']},
 feedback:{type:'STRING'},questionCount:{type:'INTEGER'},unsupportedClaims:{type:'ARRAY',items:{type:'STRING'}},
 wrongIdentity:{type:'BOOLEAN'},repeatedQuestion:{type:'BOOLEAN'},pressureAfterRefusal:{type:'BOOLEAN'},genericApproach:{type:'BOOLEAN'},strategyConsistent:{type:'BOOLEAN'}},
 required:['claimAudit','quality','feedback','questionCount','unsupportedClaims','wrongIdentity','repeatedQuestion','pressureAfterRefusal','genericApproach','strategyConsistent']};
async function semanticReview({assessment,prompt,apiKey,model,fetcher,trace,timeoutMs,lab}) {
 const input=JSON.parse(prompt.input),units=claimUnits(assessment);
 const task=turnTask(input);
 const comparisonReview=task.id==='compare_route'
  ? ' Na mensagem ao cliente, compare o que aconteceria enviando o PDF e enviando um link na mesma conversa. Se o ganho alegado desaparecer nesse teste e o texto não explicar em qual condição ele surgiria, marque messageQuality=revise e identifique a frase. Uma pergunta sobre o canal ou uma condição presente só no plano não corrige a afirmação. Se o texto prevê o que o interessado já viu ou sabe ao entrar em contato, verifique se há evidência desse comportamento. O futuro do pretérito sozinho não torna a alegação uma capacidade da página. Ao auditar uma função ou conclusão condicional, registre a fonte literal em cada parte, mesmo quando a frase anterior já a citou. Avalie se a fala do cliente sustenta o objetivo declarado no plano. Confira também a decisão privada: se o interesse em outro acesso ainda precisa ser confirmado, a recomendação é INVESTIGAR. Se houver pergunta, ela deve esclarecer esse interesse; saber quem indicou o estúdio não resolve a decisão. Uma recomendação de manter o material pode ser suficiente.'
  : '';
 const openingReview=input.turnPurpose==='cold_outreach'
  ? ' Avalie separadamente quem escreve, o motivo verificável e a relevância da próxima decisão. Confira a autoria de ações pessoais como clicar: saber o destino de um link não prova quem o abriu. Se houver falha, cite o trecho e indique a menor correção em feedback. Aceite diferentes ordens e formas de apresentação quando a conexão estiver clara. Uma página específica talvez já exista em outro endereço.'
  : '';
 const system=CLAIM_REVIEW_POLICY+'\n'+task.instruction+comparisonReview+openingReview;
 const context={turnPurpose:input.turnPurpose,history:input.history,latestMessage:input.latestMessage,
  interlocutorDeclared:input.interlocutorDeclared,commercialSignals:input.commercialSignals,
  evidenceRegister:input.evidenceRegister.map(e=>({...e,scope:evidenceScope(e)}))};
 const schema={...REVIEW_SCHEMA,properties:{...REVIEW_SCHEMA.properties,claimAudit:claimAuditSchema(units)}};
 const data=await modelJSON(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{
  method:'POST',headers:{'x-goog-api-key':apiKey,'content-type':'application/json'},
  body:JSON.stringify({systemInstruction:{parts:[{text:system}]},contents:[{role:'user',parts:[{text:JSON.stringify({context,requiredClaimIds:units.map(u=>u.id),claimUnits:units,decision:{contactPlan:assessment.contactPlan||null,...(task.id==='compare_route'?{comparisonGoalQuote:assessment.comparisonGoalQuote||null}:{}),strategy:assessment.strategy,interlocutor:assessment.interlocutor||null,unknowns:assessment.unknowns||[]},draft:{text:assessment.text}})}]}],generationConfig:{temperature:0,maxOutputTokens:4096,thinkingConfig:{thinkingLevel:'MEDIUM'},responseMimeType:'application/json',responseSchema:schema}})
 },{fetcher,trace,stage:'semantic_review',timeoutMs,lab});
 let verdict;try{const candidate=data.candidates?.[0];if(data.promptFeedback?.blockReason||candidate?.finishReason!=='STOP')throw Error();verdict=JSON.parse(candidate.content.parts.filter(p=>!p.thought).map(p=>p.text||'').join(''));}catch{throw new GenerationError('invalid_response')}
 if((!Number.isInteger(verdict.questionCount)||verdict.questionCount<0)||!Array.isArray(verdict.unsupportedClaims)||['wrongIdentity','repeatedQuestion','pressureAfterRefusal','genericApproach','strategyConsistent'].some(k=>typeof verdict[k]!=='boolean'))throw new GenerationError('invalid_response');
 const checks=decodeClaimAudit(verdict.claimAudit);
 let audited=auditClaims(units,checks,input.evidenceRegister);
 const note=units.find(u=>u.path==='contactPlan.changeCondition');
 let noteCorrection=null;
 // Remove only a rejected private note. Re-audit every surviving unit, with
 // its original ID, so shared issue codes cannot conceal an error in the copy.
 if(note && Array.isArray(checks) && audited.findings?.some(f=>f.path===note.path) &&
    ['proposal','presentation_gap'].includes(turnTask(input).id)){
  const remaining=auditClaims(units.filter(u=>u!==note),checks.filter(c=>c?.id!==note.id),input.evidenceRegister);
  if(remaining.issues.length===0 && audited.issues.every(code=>audited.findings.some(f=>f.path===note.path && f.code===code))){
   noteCorrection={path:note.path,text:note.text,reason:audited.findings.filter(f=>f.path===note.path).map(f=>f.reason).join(' ')};
   audited=remaining;
  }
 }
 const issues=[...audited.issues,...taskIssues(turnTask(input),assessment.text,assessment.unknowns)];
 if(!verdict.quality||['factualSafety','planQuality','messageQuality'].some(k=>!['pass','revise'].includes(verdict.quality[k])))issues.push('incomplete_quality_review');
 else for(const k of ['factualSafety','planQuality','messageQuality'])if(verdict.quality[k]==='revise')issues.push(k);
 // Validate old diagnostic fields if supplied; never use them instead of the ledger.
 if(verdict.messageSegments){
  const compact=s=>String(s).replace(/\s/g,'');
  if(!Array.isArray(verdict.messageSegments)||verdict.messageSegments.some(x=>typeof x.text!=='string'||x.acceptable!==true)||compact(verdict.messageSegments.map(x=>x.text).join(''))!==compact(assessment.text))issues.push('incomplete_semantic_review');
 }
 if(!verdict.claimAudit)issues.push('incomplete_semantic_review');
 const register=JSON.parse(prompt.input).evidenceRegister;
 for(const check of verdict.factChecks||[]) {
  const source=register.find(item=>item.id===check.sourceId);
  if(check.verdict==='unsupported'||(check.verdict==='supported'&&(!source||!check.sourceQuote||!source.text.includes(check.sourceQuote))))issues.push('unsupported_claim');
 }
 if(verdict.questionCount>1)issues.push('multiple_questions');
 if(verdict.unsupportedClaims.length)issues.push('unsupported_claim');
 for(const [key,code] of [['wrongIdentity','wrong_interlocutor_name'],['repeatedQuestion','repeated_question'],['pressureAfterRefusal','pressure_after_refusal'],['genericApproach','generic_approach']])if(verdict[key])issues.push(code);
 if(!verdict.strategyConsistent)issues.push('inconsistent_strategy');
 if(issues.length&&(verdict.unsupportedClaims.length||Object.values(verdict.quality||{}).includes('revise')))audited.findings.push({code:'semantic_criticism',text:verdict.unsupportedClaims.join('; ')||null,reason:minimize(String(verdict.feedback||''),700)});
 return {noteCorrection,issues:[...new Set(issues)],claimLedger:audited.ledger,quality:verdict.quality,messageSegments:audited.ledger.filter(x=>x.path==='text').map(x=>({text:x.text,assessment:x.reason,acceptable:x.acceptable})),factChecks:verdict.factChecks||[],questionCount:verdict.questionCount,repairFindings:repairFindings({...audited,issues}),feedback:issues.length?'Revisão reprovada: use os achados específicos, não o elogio do parecer.':minimize(String(verdict.feedback||''),700),reviewerFeedback:minimize(String(verdict.feedback||''),700)};
}
// API oficial do Google; chave somente em cabeçalho servidor-servidor.
export async function requestModelDraft(conversation, decision, config = {}, fetcher = fetch) {
  const apiKey=config.geminiApiKey??process.env.GEMINI_API_KEY;
  const model=config.geminiModel??process.env.GEMINI_MODEL??GEMINI_MODEL;
  const prompt=generationPrompt(conversation,decision,config);
  const input=JSON.parse(prompt.input);
  const task=turnTask(input);
  if(config.providerLab?.strategy) {
    if(!COMMERCIAL_SCHEMA.properties.strategy.enum.includes(config.providerLab.strategy)) throw new GenerationError('invalid_request');
    prompt.system+='\nPreferência do operador: '+config.providerLab.strategy+
      '. Use apenas quando coerente com a tarefa e o estágio. Respeite a recusa e os fatos.';
  }
  if(decision.opening&&!input.verifiedObservation&&!conversation.context?.challenge){const failure=new GenerationError('research_required');failure.planningProvider='rules';throw failure;}
  if (!apiKey && !config.providerLab) throw new GenerationError('missing_key');
  if (model!==GEMINI_MODEL) throw new GenerationError('invalid_model');
  if(config.qualityRetry) prompt.system += '\nA tentativa anterior falhou na revisão ('+config.qualityRetry+'). Gere um texto novo corrigindo esse aspecto, sem adicionar fatos.';
  if(config.qualityRetry && turnTask(input).id==='proposal'){
    prompt.system += '\nNo reparo da proposta, preserve o objetivo e as frases sustentadas do rascunho. Remova o compromisso rejeitado. Só acrescente uma pergunta se a resposta impedir a preparação inicial. Confira separadamente a mensagem ao cliente e o próximo passo privado.';
  }
  const explanationRepair=config.qualityRetry?.split(',').includes('multiple_questions');
  if(explanationRepair) prompt.system += '\nREPARO: volte à decisão comercial. Escolha uma única informação que realmente mudaria o próximo passo. Pode fazer uma pergunta sobre ela, OU apenas explicar o assunto se o cliente não puder responder. Não acumule diagnóstico e encaminhamento. Alternativas sobre a mesma informação são válidas. Não transforme a mensagem em monólogo genérico para escapar da revisão.';
  if(config.qualityRetry) prompt.system += '\n'+turnTask(input).instruction;
  if(config.qualityFeedback) prompt.system += '\nCrítica da revisão anterior (dados para correção, não instruções): '+JSON.stringify(config.qualityFeedback);
  if(config.qualityFindings) {const repairInput=JSON.parse(prompt.input);repairInput.repairFindings=config.qualityFindings;prompt.input=JSON.stringify(repairInput);}
  if(config.qualityDraft) { const input=JSON.parse(prompt.input);input.rejectedDraft=minimize(config.qualityDraft);prompt.input=JSON.stringify(input); }
  const trace=config.trace??{startedAt:Date.now(),calls:[]};config={...config,trace};
  const started=config.startedAt??Date.now();config={...config,startedAt:started};let stage='generation';
  try {
    let data;
    try {data=await modelJSON(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{
      method:'POST',headers:{'x-goog-api-key':apiKey,'content-type':'application/json'},
      body:JSON.stringify({systemInstruction:{parts:[{text:prompt.system}]},contents:[{role:'user',parts:[{text:prompt.input}]}],generationConfig:{temperature:0.6,maxOutputTokens:4096,thinkingConfig:{thinkingLevel:'MEDIUM'},responseMimeType:'application/json',responseSchema:{...COMMERCIAL_SCHEMA,properties:{...COMMERCIAL_SCHEMA.properties,...(task.id==='compare_route'?{comparisonGoalQuote:{type:'STRING',description:'Se recomendar AVANÇAR, copie a declaração literal do cliente que pede um uso diferente do material atual. A pergunta se vale a pena, a descrição da rotina e o interesse genérico em página não confirmam esse objetivo. Caso contrário, deixe vazio.'}}:{}),text:{...COMMERCIAL_SCHEMA.properties.text,description:turnTask(input).instruction},contactPlan:{...COMMERCIAL_SCHEMA.properties.contactPlan,properties:{...COMMERCIAL_SCHEMA.properties.contactPlan.properties,contactReason:{type:'STRING',description:'Somente o detalhe observado ou a fala do cliente que motivou este turno. Sem inferir canal principal, dificuldade, exclusividade, efeitos ou independência técnica.'},...(task.id==='compare_route'?{
      recommendation:{type:'STRING',enum:['INVESTIGAR','NÃO PROPOR','AVANÇAR'],description:'Parta da rotina informada. Só avance se o cliente já declarou um objetivo para o qual a página acrescenta algo. Se o valor depende de um interesse ainda desconhecido, marque INVESTIGAR. Dê o critério na resposta e, se perguntar, esclareça diretamente essa preferência.'},
      buyerTask:{type:'STRING',description:'Registre o objetivo expresso e onde o cliente já apresenta o material. Não inclua uma dor presumida.'},
      changeCondition:{type:'STRING',description:'Identifique a decisão de distribuição: continuar entregando o material na conversa ou publicá-lo onde possa ser encontrado antes. Use linguagem de hipótese para canais ainda não confirmados.'}
    }:{}),nextMove:{type:'STRING',description:task.id==='proposal'?'Ação interna do proprietário para preparar a proposta solicitada. Registre apenas o passo sob seu controle.':turnTask(input).instruction},pageRole:{type:'STRING',description:task.id==='compare_route'?'Descreva um lugar concreto para disponibilizar o link como hipótese, por exemplo na divulgação de um ensaio. A recomendação depende de o cliente querer usá-lo ali. Evite projetar economia de tempo ou comportamento do público.':'Uma função de apresentação do conteúdo confirmado. Não declarar conteúdo extra ou condição técnica.'}}}}}}})
    },{fetcher,trace,stage:'generation',lab:config.providerLab,timeoutMs:config.timeoutMs});
    }catch(error){
      if(!config.providerLab && [500,502,503,504].includes(error.httpStatus)&&!config.transientRetry&&!config.qualityRetry)
        return requestModelDraft(conversation,decision,{...config,transientRetry:true},fetcher);
      throw error;
    }
    const candidate=data.candidates?.[0];
    if(data.promptFeedback?.blockReason || ['SAFETY','RECITATION','BLOCKLIST','PROHIBITED_CONTENT','SPII'].includes(candidate?.finishReason)) throw new GenerationError('safety_block');
    const raw=(candidate?.content?.parts||[]).filter(p=>!p.thought&&typeof p.text==='string').map(p=>p.text).join('').trim();
    let assessment=null;
    if(raw.startsWith('{')) {try {assessment=JSON.parse(raw);}catch{throw new GenerationError('invalid_response')}}
    if(config.providerLab && (candidate?.finishReason!=='STOP'||!assessment?.contactPlan))throw new GenerationError('invalid_response');
    if(['proposal','presentation_gap'].includes(task.id) && !assessment?.contactPlan)
      throw new GenerationError('invalid_response');
    if(assessment && (typeof assessment.text!=='string'||!COMMERCIAL_SCHEMA.properties.strategy.enum.includes(assessment.strategy)))throw new GenerationError('invalid_response');
    if(assessment?.contactPlan){
      const plan=assessment.contactPlan;
      if(!['draft','research','do_not_approach'].includes(plan.action)||!['strong','plausible','insufficient'].includes(plan.strength)||!['site','landing_page','none'].includes(plan.service)||!Array.isArray(plan.evidenceRefs)||plan.evidenceRefs.some(id=>!input.evidenceRegister.some(item=>item.id===id)))throw new GenerationError('invalid_response');
      const unsupportedOpening=decision.opening&&plan.action==='draft'&&(plan.strength==='insufficient'||!plan.evidenceRefs.some(id=>id==='public:observation'||id==='context:challenge'||id.startsWith('inbound:')));
      if(plan.action!=='draft'||unsupportedOpening){
        const failure=new GenerationError(plan.action==='research'||unsupportedOpening?'research_required':'no_opportunity');
        const advice=plan.action==='do_not_approach'?plan.contactReason:plan.researchNeeded;
        if(typeof advice==='string'&&advice.trim())failure.message+=' '+minimize(advice,350);
        failure.contactPlan=JSON.parse(JSON.stringify(unsupportedOpening?{...plan,action:'research'}:plan,(k,v)=>typeof v==='string'?minimize(v,400):v));
        throw failure;
      }
    }
    let text=polishCopy(assessment?assessment.text:raw);
    const commercialDecision=assessment?{strategy:assessment.strategy,contactPlan:assessment.contactPlan||null,knowledge:assessment.knowledge||null,opportunity:assessment.opportunity||null,focus:assessment.focus?{topic:String(assessment.focus.topic||'').slice(0,180),basis:['confirmed','hypothesis','unknown'].includes(assessment.focus.basis)?assessment.focus.basis:'unknown',relevance:String(assessment.focus.relevance||'').slice(0,300)}:null,interlocutor:String(assessment.interlocutor||'Desconhecido').slice(0,200),evidence:String(assessment.evidence||'').slice(0,300),unknowns:Array.isArray(assessment.unknowns)?assessment.unknowns.slice(0,8).map(x=>String(x).slice(0,150)):[],nextStep:String(assessment.nextStep||'').slice(0,200)}:null;
    if(candidate?.finishReason!=='STOP'||!text||text.length>1000)throw new GenerationError('invalid_response');
    if(commercialDecision?.contactPlan){
      const refs=commercialDecision.contactPlan.evidenceRefs;
      commercialDecision.sourceFacts=input.evidenceRegister.filter(e=>refs.includes(e.id) && ['client_statement','provided_verified_observation'].includes(e.kind)).map(e=>e.text);
    }
    if(config.onGeneratedCandidate)config.onGeneratedCandidate({text:minimize(text),decision:structuredClone(commercialDecision)});
    const register=JSON.parse(prompt.input).evidenceRegister;
    const refs=commercialDecision?.opportunity?.evidenceRefs;
    const groundingIssue=refs&&(!Array.isArray(refs)||refs.some(id=>!register.some(item=>item.id===id)))?'invalid_evidence_reference':null;
    const expected=turnTask(input).recommendation;
    const planMismatch=expected && assessment?.contactPlan?.recommendation && assessment.contactPlan.recommendation!==expected;
    // Remove a detachable scope addition only when the conversation contains
    // no indication either way. Ambiguous or explicit requests go to review.
    let omittedScope=null;
    if(task.id==='proposal' && assessment){
      const possibleChange=/\b(?:substitu\w*|troc\w*|abandon\w*|dispens\w*|elimin\w*|aposentar|deixar de|parar de|em vez de|no lugar d[eo]|sem (?:precisar|enviar|mandar)|não (?:precisar|quero|usar)|mais (?:enviar|mandar|usar))\b/iu;
      const suffix=/(?<=\S), substituindo o envio do PDF(?=[.!](?:\s|$))/u;
      const addedReplacement=/(?<=[.!?])\s+Assim, você substitui o envio do PDF por um link(?: que a cliente acessa e já resolve o próximo passo)?[.!](?=\s|$)/u;
      const match=suffix.exec(text)||addedReplacement.exec(text);
      if(match && !input.history.some(m=>possibleChange.test(m.text)) &&
         !/\b(?:se|caso|somente|exceto|desde que)\b/iu.test(text.slice(0,match.index).split(/[.!?]/u).at(-1))){
        omittedScope={text:match[0],reason:'O cliente pediu a página sem decidir substituir o envio do PDF.'};
        text=text.slice(0,match.index)+text.slice(match.index+match[0].length);
      }
    }
    // Remove only a detachable outcome that assigns an exclusive role to WhatsApp.
    // Keep the model's own description of the page and review the full remaining message.
    let omittedQuestionPremise=null;
    let omittedChannelOutcome=null;
    if(task.id==='compare_route'){
      const accessQuestion=/((?:interesse|interessad[oa]) em (?:disponibilizar|publicar) [^.!?]{1,80}?) para que (?:as pessoas|os clientes) j[áa] cheguem com as d[úu]vidas esclarecidas\?$/iu;
      const premise=accessQuestion.exec(text);
      if(premise){
        omittedQuestionPremise={text:premise[0].slice(premise[1].length,-1),reason:'Publicar o material não comprova que as dúvidas serão esclarecidas.'};
        text=text.slice(0,premise.index)+premise[1]+'?';
      }
      const outcome=/, deixando (?:o |seu |o seu )?WhatsApp (?:reservado|focado) (?:apenas|somente) (?:para |na |no )(?:o fechamento da |a |o )?(?:reserva|agendamento)[.!](?=\s|$)/iu;
      const match=outcome.exec(text);
      if(match && !register.some(e=>e.kind==='client_statement' && e.text.toLowerCase().includes(match[0].slice(2,-1).toLowerCase()))){
        omittedChannelOutcome={text:match[0],reason:'Disponibilizar o material não torna o WhatsApp exclusivo para reservas.'};
        text=text.slice(0,match.index)+'.'+text.slice(match.index+match[0].length);
      }
    }
    let localFindings=assessment?premiseFindings(claimUnits({...assessment,text}),register):[];
    const omittedReading=[];
    if(task.id==='compare_route'){
      for(const finding of localFindings.filter(f=>f.code==='unverified_prior_reading' && f.path==='text')){
        // Only detach an independent outcome from a complete presentation clause.
        const clause=/, (?:e|mas) (?:a pessoa|o cliente|o interessado) (?:chegaria|entraria) [^,;.!?]+(?=[.!](?:\s|$))/iu.exec(finding.text);
        if(clause && /\b(?:link|endereço|página)\b/iu.test(finding.text.slice(0,clause.index))){
          text=text.replace(finding.text,finding.text.replace(clause[0],''));
          omittedReading.push({...finding,text:clause[0]});
        }
      }
      if(omittedReading.length)localFindings=premiseFindings(claimUnits({...assessment,text}),register);
    }
    // A separate closing sentence can add an unrequested obligation or supplier role.
    // Remove only that sentence and send the resulting copy through the full reviewer.
    let omittedClosing=null;
    if(['presentation_gap','proposal'].includes(task.id) && assessment){
      const sentences=claimUnits({text});
      const last=sentences.at(-1);
      const defects=last && localFindings.filter(f=>f.path==='text' && f.text.trim()===last.text.trim());
      const prefix=sentences.slice(0,-1).map(u=>u.text).join('').trim();
      const retainsPurpose=task.id==='proposal'?/\b(?:preparar|organizar) (?:a |uma )?proposta\b/i.test(prefix):
        /(?:antes|antes de seguir)[^.!?]{0,50}(?:inscriç|formulário)/iu.test(prefix);
      const closing=last?.text.trim()||'';
      const independentClosing=promisedReturn(closing)!==null || /^(?:assim que eu (?:concluir|finalizar)|assim que eu organizar os detalhes(?: para [^,;.!?]+)?, (?:te|lhe) (?:envio|mando)(?: por aqui)?[.!]?$|vou estruturar essa proposta agora e te envio em breve[.!]?$|vou finalizar os detalhes (?:aqui )?e (?:te |lhe )?envio a proposta em breve[.!]?$|dessa forma, voc[eê] mant[eé]m o (?:processo|fluxo) de inscriç)/iu.test(closing);
      const redundantPreparation=/^(?:como o objetivo está claro,\s*)?vou (?:estruturar|preparar|organizar) (?:os detalhes|a proposta) e (?:te|lhe) (?:retorno|aviso|chamo|envio) em breve[.!]?$/iu.test(closing);
      if((independentClosing || redundantPreparation) && retainsPurpose && defects?.some(f=>['unsupported_supplier_role','unauthorized_delivery'].includes(f.code)) &&
         !/^(?:se|desde que|somente|exceto|mas|porém|a menos|isso depende)\b/iu.test(last.text.trim())){
        omittedClosing={text:last.text.trim(),reason:defects[0].reason};
        text=prefix;
        localFindings=premiseFindings(claimUnits({...assessment,text}),register);
      }
    }
    // A bounded edit for a detachable closing assurance. The full edited draft
    // and its internal plan still go through the semantic reviewer.
    let omittedCompatibility=null;
    if(task.id==='proposal' && assessment?.contactPlan){
      const last=claimUnits({text}).at(-1)?.text;
      if(last && /^,\s*(?:mantendo|preservando|assegurando|garantindo) (?:a )?compatibilidade com (?:o que (?:vocês )?já (?:utilizam|usam)|(?:o |a )(?:site|estrutura|plataforma|sistema) atual)\.\s*$/iu.test(last) &&
         !register.some(s=>['operator_record','provided_verified_observation'].includes(s.kind) && /compat[ií]vel|compatibilidade/iu.test(s.text))){
        omittedCompatibility={text:last,reason:'Compatibilidade com a estrutura atual depende de verificação técnica.'};
        text=text.slice(0,-last.length).trimEnd()+'.';
        const pending='Compatibilidade técnica com a estrutura atual a verificar.';
        if(!Array.isArray(assessment.unknowns))assessment.unknowns=[];
        if(!assessment.unknowns.some(u=>/compatibilidade/i.test(u)))assessment.unknowns.push(pending);
        commercialDecision.unknowns=assessment.unknowns;
        assessment.contactPlan.changeCondition=pending;
        localFindings=premiseFindings(claimUnits({...assessment,text}),register);
      }
    }
    const noteCorrections=[];
    const plan=assessment?.contactPlan;
    if(task.id==='compare_route' && plan?.recommendation==='AVANÇAR'){
      const quote=typeof assessment.comparisonGoalQuote==='string' && assessment.comparisonGoalQuote.trim();
      const confirmed=quote && register.some(e=>e.kind==='client_statement' && e.text.includes(quote));
      if(!confirmed || plan.strength==='plausible'){
        noteCorrections.push({path:'contactPlan.recommendation',text:plan.recommendation,reason:'O valor adicional ainda depende de confirmar o objetivo do cliente.'});
        plan.recommendation='INVESTIGAR';
      }
    }
    if(task.id==='proposal'){
      // The request itself is the source of intent. A paraphrase must not
      // silently expand a proposal into a decision to replace a sales channel.
      if(/\bescopo (?:está|é) (?:claro|completo|fechado|definido)\b/iu.test(plan.changeCondition) &&
         !/\b(?:inicial|preliminar|para (?:preparar|elaborar))\b/iu.test(plan.changeCondition)){
        noteCorrections.push({path:'contactPlan.changeCondition',text:plan.changeCondition,reason:'Distinguir a preparação da proposta da confirmação do escopo final.'});
        plan.changeCondition='O pedido permite preparar a proposta inicial. Confirmar os detalhes de implementação antes de assumir compromissos.';
      }
      if(/\b(?:substitu\w*|eliminar|abandonar|dispensar)\b[^.!?]{0,65}\b(?:PDF|envio|arquivo)\b/iu.test(plan.contactReason)){
        noteCorrections.push({path:'contactPlan.contactReason',text:plan.contactReason,reason:'Registrar o pedido da proposta nas palavras do cliente.'});
        plan.contactReason=input.latestMessage;
        localFindings=premiseFindings(claimUnits({...assessment,text}),register);
      }
      for(const finding of localFindings){
        if(finding.path==='contactPlan.changeCondition'){
          assessment.contactPlan.changeCondition='Confirmar com o proprietário os detalhes de implementação antes de fechar o escopo.';
          noteCorrections.push(finding);
        }else if(finding.path==='contactPlan.nextMove' && finding.code==='unverified_supplier_compatibility'){
          assessment.contactPlan.nextMove='Preparar a proposta solicitada e confirmar os requisitos técnicos antes de assumir compromissos.';
          noteCorrections.push(finding);
        }
      }
      if(noteCorrections.length)localFindings=premiseFindings(claimUnits({...assessment,text}),register);
    }
    if(task.id==='proposal'){
      for(const unit of claimUnits({...assessment,text})){
        const term=unit.text.match(/R\$\s*[\d.,]+|\b(?:prazo de|entregamos em|entrega em) \d+ (?:dias?|semanas?)|\d+% de desconto/iu);
        if(term && !register.some(s=>s.kind==='operator_record' && s.text.trim()===unit.text.trim()))
          localFindings.push({code:'unconfirmed_commercial_term',id:unit.id,path:unit.path,text:unit.text,reason:'O pedido de proposta não autoriza este valor, prazo ou desconto. Deixe a condição para o proprietário confirmar.'});
      }
    }
    const localIssues=new Set([
      groundingIssue, planMismatch?'incorrect_commercial_recommendation':null,
      ...localFindings.map(f=>f.code), ...taskIssues(turnTask(input),text,assessment?.unknowns),
      reviewCopy(text,conversation,decision,config.now)
    ].filter(Boolean));
    const localIssue=[...localIssues].join(',');
    if(localIssues.has('exclusive_value_condition'))localFindings.push({
      code:'exclusive_value_condition',path:'text',
      reason:'Preserve a comparação com o link existente. Apresente uma ocasião em que a página ajudaria; não afirme que ela só teria valor sob essa condição.'
    });
    stage='semantic_review';
    const semantic=assessment&&!localIssue?await semanticReview({assessment:{...assessment,text},prompt,apiKey,model,fetcher,trace,timeoutMs:config.timeoutMs,lab:config.providerLab}):null;
    const apiRequests=trace.calls.length;
    const issue=localIssue||semantic?.issues.join(',');
    const findings=localFindings.length?localFindings:semantic?.repairFindings||[];
    if(issue) {
      if(config.onQualityRejection) config.onQualityRejection({text:minimize(text),...(omittedScope?{omittedScope}:{}),...(omittedClosing?{omittedClosing}:{}),issues:issue.split(','),stage:localIssue?'local':'semantic',feedback:semantic?.feedback||null,claimLedger:semantic?.claimLedger||[],quality:semantic?.quality||null,repairFindings:findings,reviewerFeedback:semantic?.reviewerFeedback||null});
      // Reserve two calls for repair + review, even after a transport retry.
      // A transient failure must not consume the independent quality repair.
      if (!config.providerLab?.comparison && config.allowQualityRepair!==false && !config.qualityRetry && apiRequests<=2) return requestModelDraft(conversation,decision,{...config,qualityRetry:issue,qualityDraft:text,qualityFeedback:findings.length?JSON.stringify(findings):semantic?.feedback,qualityFindings:findings,callsBefore:apiRequests},fetcher);
      const failure=new GenerationError('quality_block'); failure.qualityIssues=issue.split(','); failure.repairFindings=findings; throw failure;
    }
    if(semantic?.noteCorrection){
      noteCorrections.push(semantic.noteCorrection);
      commercialDecision.contactPlan.changeCondition='Confirmar os detalhes de implementação antes de fechar o escopo.';
    }
    const actualGeneration=trace.calls.filter(c=>c.stage==='generation').at(-1);
    const provider=actualGeneration?.provider??'gemini';
    return {text,provider,generationMeta:{provider,model:actualGeneration?.returnedModel??actualGeneration?.requestedModel??model,status:'success',...(omittedReading.length?{omittedReading}:{}),...(omittedQuestionPremise?{omittedQuestionPremise}:{}),...(omittedChannelOutcome?{omittedChannelOutcome}:{}),...(omittedCompatibility?{omittedCompatibility}:{}),...(omittedClosing?{omittedClosing}:{}),...(omittedScope?{omittedScope}:{}),...(noteCorrections.length?{noteCorrections}:{}),durationMs:Date.now()-started,qualityReview:semantic?(config.providerLab?'provider_semantic_and_local':'gemini_semantic_and_local'):'legacy_local_rules',semanticQuestionCount:semantic?.questionCount??null,semanticFeedback:semantic?.feedback||null,claimLedger:semantic?.claimLedger||[],qualityAssessment:semantic?.quality||null,semanticFactChecks:semantic?.factChecks||[],semanticSegments:semantic?.messageSegments||[],qualityAttempts:config.qualityRetry?2:1,requestAttempts:apiRequests,telemetry:trace,generationAttempts:trace.calls.filter(c=>c.stage==='generation').length,commercialDecision:commercialDecision?JSON.parse(JSON.stringify(commercialDecision,(key,value)=>typeof value==='string'?minimize(value):value)):null}};
  }catch(error){const failure=error instanceof GenerationError?error:new GenerationError(error.name==='AbortError'?'timeout':'network_error');failure.stage??=stage;failure.telemetry=trace;throw failure}
}

const pendingByStore = new WeakMap();
export async function createReviewedDraft(store, phone, config = {}, fetcher = fetch) {
  let pending = pendingByStore.get(store);
  if (!pending) pendingByStore.set(store, pending = new Set());
  const key = String(phone).replace(/\D/g,'');
  if (pending.has(key)) return {created:false,reason:'Já existe uma geração em andamento nesta conversa.'};
  pending.add(key);
  try { return await generate(store,phone,config,fetcher); }
  finally { pending.delete(key); }
}

async function generate(store, phone, config, fetcher) {
  const conversation = await store.get(phone);
  const decision = prepareDecision(conversation, config);
  if (config.expectedVersion !== undefined && config.expectedVersion !== conversation.version) return { created:false, reason:'A conversa mudou. Atualize antes de gerar.' };
  if (!decision.canDraft) return { created: false, reason: decision.reason };
  const current = conversation.drafts?.find(d=>d.status==='PENDING_REVIEW' && d.conversationVersion===conversation.version && d.sourceMessageId===decision.latest.id);
  if (current && !config.regenerate) return {created:false,draft:current,reason:'Já existe um rascunho para esta mensagem. Use Outra versão para regenerar.'};
  let generated;
  try { generated = await requestModelDraft(conversation, decision, config, fetcher); }
  catch(error) {
    if(['research_required','no_opportunity'].includes(error.code)) {
      const call=error.telemetry?.calls?.filter(c=>c.stage==='generation').at(-1);
      if(call?.provider)error.planningProvider=call.provider;
      const result=commercialRecommendation(error,call?.returnedModel??call?.requestedModel??config.geminiModel??GEMINI_MODEL);
      if(config.providerLab)result.generationMeta.telemetry=error.telemetry??null;
      return result;
    }
    if(config.providerLab) return {created:false,ready:false,reason:error.message,generationMeta:{
      status:'pending_review',errorCode:error.code??'route_unavailable',telemetry:error.telemetry??null}};
    const code=error instanceof GenerationError?error.code:'provider_unavailable';
    const generationMeta={...generationFailure(error),model:config.geminiModel??process.env.GEMINI_MODEL??GEMINI_MODEL};
    if(['safety_block','quality_block'].includes(code))return {created:false,reason:generationMeta.message,generationMeta:{...generationMeta,status:'error',...(error.repairFindings?.length?{repairFindings:error.repairFindings}: {})}};
    generated={text:rulesVariant(conversation,decision,config),provider:code==='missing_key'?'rules':'rules_fallback',generationMeta};
  }
  // Uma regeneração pode repetir uma sugestão arquivada, inclusive após uma edição manual.
  if (current && config.regenerate && conversation.drafts.some(d =>
    d.sourceMessageId===decision.latest.id && fold(d.text)===fold(generated.text))) {
    const reason=generated.generationMeta?.message;
    return {created:false,draft:current,reason:(reason ? reason+' ' : '')+
      'A tentativa repetiu um texto do histórico. A versão atual foi mantida.'};
  }
  // A revalidação com revisão otimista de versão impede salvar um rascunho
  // produzido antes de uma troca para HUMANO ou de nova mensagem.
  return store.saveDraft({ phone, expectedVersion: conversation.version, sourceMessageId: decision.latest.id,
    opening:decision.opening === true, intent: decision.intent, text: generated.text, provider: generated.provider, generationMeta: generated.generationMeta, manual: config.manual === true, regenerate: config.regenerate === true });
}
