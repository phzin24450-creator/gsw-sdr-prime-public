import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createStore} from '../src/core.js';
import {createReviewedDraft} from '../src/advisor.js';
import {turnTask,taskIssues} from '../src/turn-task.js';
import {claimUnits,premiseFindings} from '../src/claims.js';
import {transportAudit} from './helpers/claim-review.js';
const fixture=JSON.parse(readFileSync(new URL('./fixtures/rota-lumen-real.json',import.meta.url)));
const initial='Sou o responsável. Já temos um site e um link de inscrição para nosso intensivo de inglês para adultos. Vamos divulgar a próxima turma, mas não quero trocar o site nem a agência. Queria entender se uma landing page específica faria sentido.';
const phone='0000000000000';
function conversation(latest){
 const store=createStore();
 store.setContext(phone,{company:'Rota Lumen Idiomas',sector:'Escola de idiomas'});
 store.ingest({phone,id:'initial',text:initial,manual:true});
 store.ingest({phone,id:'next',text:latest,manual:true});
 return store;
}
const paths=[
 ['O link já explica tudo sobre o intensivo e permite fazer a inscrição.','existing_route','NÃO PROPOR','Nesse caso, eu usaria o link atual para divulgar a turma.'],
 ['O link leva direto para o formulário. A pessoa não encontra ali as informações da turma.','presentation_gap','AVANÇAR','Uma página da turma poderia apresentar o intensivo antes de indicar o formulário de inscrição.'],
 ['Entendi. Quero uma proposta para essa página.','proposal','AVANÇAR','Vou preparar a proposta para a página do intensivo com o link de inscrição que vocês já usam.'],
 ['Não quero trocar a agência.','respect_supplier','INVESTIGAR','Podemos considerar essa preferência antes de definir o escopo.'],
 ['Pode explicar como funciona?','explain','INVESTIGAR','A página pode apresentar o intensivo e indicar o link de inscrição.'],
 ['Agora não é prioridade.','pause','NÃO PROPOR','Certo, deixamos por aqui.']
];
for(const [latest,id,recommendation,text] of paths)test('Conversa fictícia: '+id,async()=>{
 const task=turnTask({turnPurpose:'reply',latestMessage:latest});
 assert.equal(task.id,id);
 if(task.recommendation)assert.equal(task.recommendation,recommendation);
 const calls=[];
 const result=await createReviewedDraft(conversation(latest),phone,{manual:true,geminiApiKey:'fake'},async(_,o)=>{
  const req=JSON.parse(o.body);
  const input=JSON.parse(req.contents[0].parts[0].text);
  const review=!!req.generationConfig.responseSchema.properties.questionCount;
  calls.push(review?'review':'generation');
  if(!review){assert.equal(input.history.at(-1).text,latest);assert.equal(input.history[0].text,initial);}
  const plan={...fixture.generation.contactPlan,recommendation,changeCondition:'Mudança do objetivo confirmado pelo cliente.',evidenceRefs:['inbound:0','inbound:1'],nextMove:text};
  const data=review?{...fixture.review,...transportAudit(o)}:{...fixture.generation,contactPlan:plan,text};
  return {ok:true,json:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]})};
 });
 assert.equal(result.draft?.text,text);
 assert.deepEqual(calls,['generation','review']);
 const note=result.draft.generationMeta.commercialDecision;
 assert.equal(note.contactPlan.recommendation,recommendation);
 assert.ok(note.sourceFacts.some(s=>s.includes('agência')));
 assert.ok(!result.draft.text.includes(note.contactPlan.changeCondition));
});
test('Recusa explícita na continuação não chama provedor',async()=>{
 const r=await createReviewedDraft(conversation('Não quero continuar a conversa.'),phone,{manual:true},()=>assert.fail());
 assert.equal(r.created,false);
});
test('Implicações sobre terceiros devem ter fonte particular',()=>{
 for(const text of ['Sua agência administra a divulgação.','O pessoal que cuida do marketing de vocês pode ajudar.','Como vocês terceirizam sua presença digital, vale alinhar.']){
  const findings=premiseFindings(claimUnits({text}),[{id:'inbound:0',kind:'client_statement',text:initial}]);
  assert.ok(findings.some(f=>f.code==='unsupported_supplier_role'));
 }
 assert.ok(taskIssues({id:'existing_route'},'Quer criar uma landing page?').includes('premature_offer'));
 assert.ok(taskIssues({},'Nota interna: investigar.').includes('private_note_in_copy'));
});
test('Tela do operador mantém decisão e condição fora do campo de cópia, inclusive ao trocar de rascunho',async()=>{
 const {runInNewContext}=await import('node:vm');
 const html=readFileSync(new URL('../web/index.html',import.meta.url),'utf8');
 const functions=html.slice(html.indexOf('function showCommercialDirection('),html.indexOf('\n',html.indexOf('function displayDraft(')));
 const nodes=new Map();
 const $=key=>{if(!nodes.has(key))nodes.set(key,{});return nodes.get(key);};
 const ctx={$,state:{},providers:{},refresh(){}};
 runInNewContext(functions,ctx);
 ctx.displayDraft({id:'one',text:'Eu usaria o link atual.',generationMeta:{commercialDecision:{contactPlan:{recommendation:'NÃO PROPOR',changeCondition:'Mudança no objetivo'}}}});
 assert.match($('commercial-direction').textContent,/Mudança no objetivo/);
 assert.equal($('answer').value,'Eu usaria o link atual.');
 ctx.displayDraft({id:'old',text:'Mensagem antiga.'});
 assert.equal($('commercial-direction').textContent,'');
 assert.equal($('answer').value,'Mensagem antiga.');
});

test('Rodada real 46566643647: diagnostica conteúdo e exclusividade antes do único reparo',async()=>{
 const candidates=JSON.parse(readFileSync(new URL('./fixtures/m03-repair-real.json',import.meta.url)));
 const store=createStore();
 store.ingest({phone,id:'initial',text:initial,manual:true});
 let index=0;
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake'},async(_,o)=>{
  const input=JSON.parse(JSON.parse(o.body).contents[0].parts[0].text);
  if(index===1){
   const codes=input.repairFindings.map(f=>f.code);
   assert.ok(codes.includes('unconfirmed_content'));
   assert.ok(codes.includes('exclusive_value_condition'));
  }
  const data=candidates[index++];
  return {ok:true,json:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]})};
 });
 assert.equal(index,2);
 assert.equal(result.generationMeta.errorCode,'quality_block');
 const conditional='Se o link abrir direto na inscrição, uma página pode apresentar a turma antes do formulário.';
 assert.deepEqual(taskIssues(turnTask({turnPurpose:'reply',latestMessage:initial}),conditional),[]);
});

test('Parecer real do caminho A permite cortesia contextual sem isentar afirmações',async()=>{
 const {auditClaims}=await import('../src/claims.js');
 const fixtureA=JSON.parse(readFileSync(new URL('./fixtures/m03-route-a-real.json',import.meta.url)));
 const register=[
  {id:'inbound:0',kind:'client_statement',text:initial},
  {id:'inbound:1',kind:'client_statement',text:fixtureA.input},
  {id:'context:company',kind:'operator_record',text:'Rota Lumen Idiomas'}
 ];
 const audit=auditClaims(claimUnits(fixtureA.candidate),fixtureA.review.claimAudit,register);
 assert.deepEqual(audit.issues,[]);
 const part=fixtureA.review.claimAudit.find(u=>u.id==='u6').parts[0];
 const text='Perfeito, sua agência gerencia a divulgação.';
 const mixed=auditClaims([{id:'u6',path:'text',text}],[{id:'u6',parts:[{...part,text}]}],register);
 assert.ok(mixed.issues.includes('invalid_non_assertion'));
});

test('Despedida do caminho A real aceita um desejo, mas não uma previsão',async()=>{
 const {auditClaims}=await import('../src/claims.js');
 const register=[{id:'inbound:1',kind:'client_statement',text:paths[0][0]}];
 function audit(text){
  const units=claimUnits({text});
  const check={id:units[0].id,commitment:'greeting',domain:'other',evidence:[{sourceId:'inbound:1',quote:paths[0][0],relation:'entails'}],reason:'Despedida',missingAction:'none',acceptable:true};
  return auditClaims(units,[check],register);
 }
 assert.deepEqual(audit('Sucesso com a nova turma!').issues,[]);
 assert.equal(audit('A nova turma será um sucesso!').findings[0].text,'A nova turma será um sucesso!');
});

test('Caminho B real preserva restrição técnica durante explicação de valor',()=>{
 const b=JSON.parse(readFileSync(new URL('./fixtures/m03-b-sem-revisao.json',import.meta.url)));
 const task=turnTask({turnPurpose:'reply',latestMessage:b.input});
 assert.ok(taskIssues(task,b.text).includes('unverified_supplier_compatibility'));
 assert.deepEqual(taskIssues(task,'A página poderia apresentar a turma antes do formulário de inscrição.'),[]);
});

test('Missão 04 reproduz geração e revisão originais de A no fluxo de rascunho', async () => {
 const recorded=JSON.parse(readFileSync(new URL('./fixtures/m04-a-replay.json',import.meta.url)));
 const replies=[recorded.generation,recorded.review];
 const result=await createReviewedDraft(conversation(paths[0][0]),phone,{manual:true,geminiApiKey:'fake'},async()=>{
  assert.ok(replies.length);
  return {ok:true,json:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(replies.shift())}]}}]})};
 });
 assert.equal(replies.length,0);
 assert.equal(result.draft?.status,'PENDING_REVIEW');
 assert.equal(result.draft.text,recorded.generation.text);
 assert.equal(result.draft.generationMeta.commercialDecision.contactPlan.recommendation,'NÃO PROPOR');
});

test('Missão 04 verifica premissas individuais do candidato real B e preserva a função legítima',()=>{
 const recorded=JSON.parse(readFileSync(new URL('./fixtures/m03-b-sem-revisao.json',import.meta.url)));
 const register=[initial,recorded.input].map((text,i)=>({id:'inbound:'+i,kind:'client_statement',text}));
 const findings=text=>premiseFindings(claimUnits({text}),register);
 for(const text of ['O interessado pode conhecer o programa.','A página mostraria o que diferencia esse curso.'])
  assert.ok(findings(text).some(f=>f.code==='unconfirmed_content'));
 assert.ok(findings(recorded.text).some(f=>f.code==='unsupported_outcome'));
 assert.deepEqual(findings('Uma página pode apresentar o intensivo antes de abrir o formulário.'),[]);
});

const recordedM04=JSON.parse(readFileSync(new URL('./fixtures/m041-real.json',import.meta.url)));
const [proposal,form]=recordedM04.turns;
const formReply='Uma página da turma poderia explicar o intensivo de inglês para adultos antes de levar a pessoa ao formulário que vocês já usam.';
const proposalReply='Posso preparar a proposta para a página do intensivo, com a apresentação da turma e o link de inscrição. Vou considerar sua preferência por manter o site e a agência.';
const sourceRegister=[{id:'inbound:0',kind:'client_statement',text:initial}];

test('M04 real: mesmo parecer positivo separa preferência, condição técnica, envio e nota',async()=>{
 const {auditClaims}=await import('../src/claims.js');
 const register=[...sourceRegister,{id:'inbound:1',kind:'client_statement',text:proposal.input}];
 const audit=auditClaims(claimUnits(proposal.generations[1]),proposal.review.claimAudit,register);
 for(const code of ['unverified_supplier_compatibility','unauthorized_delivery','mixed_commitment','unconfirmed_scope']){
  assert.ok(audit.findings.some(f=>f.code===code && f.text && f.path && f.reason),code);
 }
});

for(const [turn,edited,codes] of [
 [form,formReply,['unconfirmed_content','unsupported_outcome','unverified_supplier_compatibility']],
 [proposal,proposalReply,['unauthorized_delivery','unverified_supplier_compatibility']]
])test('M04 replay e reparo simulado no fluxo humano: '+turn.id,async()=>{
 let calls=0;
 const rejections=[];
 const generate=async(_url,opts)=>{
  const req=JSON.parse(opts.body);
  let data;
  calls++;
  if(calls===1)data=turn.generations.at(-1);
  else if(calls===2){
   const input=JSON.parse(req.contents[0].parts[0].text);
   for(const code of codes)assert.ok(input.repairFindings.some(f=>f.code===code && f.text && f.reason),code);
   data={...turn.generations.at(-1),text:edited};
  }else{
   assert.equal(calls,3);
   const input=JSON.parse(req.contents[0].parts[0].text);
   if(turn.id==='C')assert.doesNotMatch(input.decision.contactPlan.changeCondition,/escopo está definido/);
   data={...fixture.review,...transportAudit(opts)};
  }
  return {ok:true,json:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]})};
 };
 const r=await createReviewedDraft(conversation(turn.input),phone,{manual:true,geminiApiKey:'fake',onQualityRejection:r=>rejections.push(r)},generate);
 assert.equal(calls,3);assert.equal(rejections.length,1);
 assert.equal(r.draft?.status,'PENDING_REVIEW');
 assert.equal(r.draft.text,edited);
 if(turn.id==='C')assert.equal(r.draft.generationMeta.noteCorrections[0].path,'contactPlan.changeCondition');
});

test('M04 nota incorreta isolada preserva texto útil, sem regenerar mensagem',async()=>{
 let calls=0;
 const r=await createReviewedDraft(conversation(proposal.input),phone,{manual:true,geminiApiKey:'fake'},async(_,o)=>{
  calls++;
  const data=calls===1?{...proposal.generations[1],text:proposalReply}:{...fixture.review,...transportAudit(o)};
  return {ok:true,json:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]})};
 });
 assert.equal(calls,2);assert.equal(r.draft?.text,proposalReply);
 assert.equal(r.draft.generationMeta.noteCorrections[0].text,'Nenhuma, o escopo está definido.');
 assert.match(r.draft.generationMeta.commercialDecision.contactPlan.changeCondition,/Confirmar com o proprietário/);
});

test('M04 distingue declaração, condição, hipótese e garantia sobre o site',async()=>{
 const {auditClaims}=await import('../src/claims.js');
 for(const text of ['Você prefere seguir sem alterar o site.','Podemos verificar se a página funcionaria de forma independente.','Se a avaliação técnica confirmar a viabilidade, a estrutura atual ficará intacta.']){
  assert.deepEqual(taskIssues({id:'proposal'},text),[]);
  assert.deepEqual(premiseFindings(claimUnits({text}),sourceRegister),[]);
 }
 const units=claimUnits({text:'Os dois ambientes são tecnicamente autônomos.'});
 const check={id:units[0].id,commitment:'fact',domain:'implementation',reason:'Parecer positivo simulado',acceptable:true,missingAction:'none',evidence:[{sourceId:'inbound:0',quote:'não quero trocar o site nem a agência',relation:'entails'}]};
 assert.ok(auditClaims(units,[check],sourceRegister).issues.includes('claim_not_entailed'));
});

test('Pedido de proposta não autoriza preço, prazo, desconto ou envio',async()=>{
 for(const term of ['O preço será R$ 900.','Entregamos em 3 dias.','Ofereço 20% de desconto.','Te envio amanhã.']){
  let calls=0;
  const data={...proposal.generations[1],text:proposalReply+' '+term};
  const result=await createReviewedDraft(conversation(proposal.input),phone,{manual:true,geminiApiKey:'fake'},async()=>{
   calls++;return {ok:true,json:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]})};
  });
  assert.equal(calls,2);
  assert.equal(result.created,false);
  assert.ok(result.generationMeta.repairFindings.some(f=>f.path==='text' && f.text.trim()===term));
 }
});

test('Reparo de B com HTTP 503 fica pendente e identificado como falha de transporte',async()=>{
 let calls=0;
 const result=await createReviewedDraft(conversation(form.input),phone,{manual:true,geminiApiKey:'fake'},async()=>{
  if(++calls===1)return {ok:true,json:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(form.generations[0])}]}}]})};
  return {ok:false,status:503};
 });
 assert.equal(calls,2);
 assert.equal(result.draft.status,'PENDING_REVIEW');
 assert.equal(result.draft.provider,'rules_fallback');
 assert.equal(result.draft.generationMeta.httpStatus,503);
 assert.equal(result.draft.generationMeta.qualityReview,undefined);
 assert.notEqual(result.draft.text,form.generations[0].text);
});

const replay042=JSON.parse(readFileSync(new URL('./fixtures/m042-replay.json',import.meta.url)));
for(const t of replay042.turns)test('Parecer íntegro 46992943873, caminho '+t.id,async()=>{
 const calls=[t.candidate,t.review];
 const res=await createReviewedDraft(conversation(t.input),phone,{manual:true,geminiApiKey:'fake'},async()=>{
  const value=calls.shift();
  if(!value)return {ok:false,status:503};
  return {ok:true,json:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(value)}]}}]})};
 });
 if(t.id==='C'){
  assert.equal(res.draft?.text,t.candidate.text);
  assert.equal(res.draft.status,'PENDING_REVIEW');
  assert.doesNotMatch(res.draft.generationMeta.commercialDecision.contactPlan.changeCondition,/gestão do site/);
  assert.ok(res.draft.generationMeta.noteCorrections.length);
 }else{
  assert.notEqual(res.draft?.text,t.candidate.text);
  const {auditClaims}=await import('../src/claims.js');
  const register=[...sourceRegister,{id:'policy:portfolio',kind:'policy',text:'A PRIME oferece exclusivamente sites profissionais e landing pages.'}];
  for(const id of ['u0','u7','u9']){
   const unit=claimUnits(t.candidate).find(u=>u.id===id);
   const result=auditClaims([unit],[t.review.claimAudit.find(c=>c.id===id)],register);
   if(id==='u9')assert.ok(result.issues.includes('claim_not_entailed'));
   else assert.deepEqual(result.issues,[]);
  }
 }
});

for(const t of JSON.parse(readFileSync(new URL('./fixtures/m042-final.json',import.meta.url))))test('Última rodada: revisar o candidato real sem o fecho sem base '+t.id,async()=>{
 let count=0;
 const r=await createReviewedDraft(conversation(t.input),phone,{manual:true,geminiApiKey:'fake'},async(_,o)=>{
  let value=t.candidate;
  if(++count===2){
   const input=JSON.parse(JSON.parse(o.body).contents[0].parts[0].text);
   const original=t.review.claimAudit;
   // Replay the archived per-unit judgments only where literal text and IDs
   // match. This is not a fresh opinion from the provider about the edit.
   const kept=original.slice(0,-1);
   assert.deepEqual(kept.map(u=>[u.id,u.parts.map(p=>p.text).join('').trim()]),input.claimUnits.map(u=>[u.id,u.text.trim()]));
   value={...t.review,claimAudit:kept.map((u,i)=>({...u,parts:u.parts.map((p,j)=>({...p,text:i===kept.length-1&&j===u.parts.length-1?p.text.trimEnd():p.text}))}))};
  }
  assert.ok(count<=2);
  return {ok:true,json:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(value)}]}}]})};
 });
 assert.equal(count,2);
 assert.equal(r.draft?.status,'PENDING_REVIEW');
 assert.equal(r.draft.text,claimUnits({text:t.candidate.text}).slice(0,-1).map(u=>u.text).join('').trim());
 assert.ok(r.draft.generationMeta.omittedClosing);
});

test('47102301314: promessa de envio e serviço atribuído à agência são alegações separadas',()=>{
 const text='Perfeito. Vou preparar uma proposta focada na sua landing page para o intensivo de inglês, mantendo a estrutura e agência que vocês já utilizam para o site principal. Vou estruturar o material com base na apresentação dos detalhes do curso e no direcionamento para a inscrição. Envio em breve para sua análise.';
 const found=premiseFindings(claimUnits({text}),sourceRegister);
 assert.ok(found.some(f=>f.code==='unauthorized_delivery'&&f.text==='Envio em breve para sua análise.'));
 assert.ok(found.some(f=>f.code==='unsupported_supplier_role'));
 const confirmed=[...sourceRegister,{kind:'client_statement',text:'A agência que vocês já utilizam para o site principal.'}];
 assert.ok(!premiseFindings(claimUnits({text}),confirmed).some(f=>f.code==='unsupported_supplier_role'));
 assert.deepEqual(premiseFindings(claimUnits({text:'Vou considerar o pedido de manter o site e a agência.'}),sourceRegister),[]);
});

const repairedProposal=JSON.parse(readFileSync(new URL('./fixtures/proposta-47576134321.json',import.meta.url)));
test('47576134321: auditoria da nota não encobre garantia na mensagem ao cliente',async()=>{
 const rejected=[];
 const result=await createReviewedDraft(conversation(proposal.input),phone,{manual:true,geminiApiKey:'fake',onQualityRejection:r=>rejected.push(r)},async()=>Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(repairedProposal)}]}}]}));
 assert.equal(result.created,false);
 assert.ok(rejected.length);
 for(const r of rejected)assert.ok(r.repairFindings.some(f=>f.path==='text' && f.text.includes('autonomia')));
});
test('47576134321: corrige próximo passo privado e submete texto comercial preservado ao revisor',async()=>{
 const good={...repairedProposal,text:proposalReply};
 let calls=0;
 const result=await createReviewedDraft(conversation(proposal.input),phone,{manual:true,geminiApiKey:'fake'},async(_,options)=>{
  let output=good;
  if(++calls===2){
   const input=JSON.parse(JSON.parse(options.body).contents[0].parts[0].text);
   assert.equal(input.draft.text,good.text);
   assert.doesNotMatch(input.decision.contactPlan.nextMove,/sem interferir/);
   output={...fixture.review,...transportAudit(options)};
  }
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(output)}]}}]});
 });
 assert.equal(calls,2);
 assert.equal(result.draft?.status,'PENDING_REVIEW');
 assert.equal(result.draft.text,good.text);
 assert.ok(result.draft.generationMeta.noteCorrections.some(f=>f.path==='contactPlan.nextMove'));
});

const u8Replay=JSON.parse(readFileSync(new URL('./fixtures/proposta-u8-47577699902.json',import.meta.url)));
test('47577699902: função e compatibilidade não compartilham prova e preservam o literal',async()=>{
 const {auditClaims}=await import('../src/claims.js');
 const check=u8Replay.u8;
 const original=check.parts[0].text;
 const units=claimUnits({text:original});
 assert.equal(units.length,2);
 assert.equal(units.map(u=>u.text).join(''),original);
 const ref=check.parts[0].evidence[0];
 const register=[{id:ref.sourceId,kind:'policy',text:ref.quote}];
 const verdict=auditClaims([{id:check.id,path:'text',text:original}],[check],register);
 assert.ok(verdict.issues.includes('mixed_commitment'));
 const suffix=units[1];
 assert.ok(auditClaims([suffix],[{...check.parts[0],id:suffix.id}],register).issues.includes('unverified_supplier_compatibility'));
 const conditional='Se a avaliação confirmar a viabilidade, podemos seguir mantendo a compatibilidade em análise.';
 assert.equal(claimUnits({text:conditional})[0].text,conditional);
});
test('47577699902: remove só a garantia e reavalia proposta e lacuna antes da revisão humana',async()=>{
 const candidate=u8Replay.candidate;
 const expected=candidate.text.slice(0,candidate.text.lastIndexOf(', mantendo a compatibilidade'))+'.';
 let calls=0;
 const res=await createReviewedDraft(conversation(proposal.input),phone,{manual:true,geminiApiKey:'fake'},async(_,o)=>{
  let output=candidate;
  if(++calls===2){
   const input=JSON.parse(JSON.parse(o.body).contents[0].parts[0].text);
   assert.equal(input.draft.text,expected);
   assert.match(input.decision.unknowns.join(' '),/Compatibilidade técnica/);
   output={...fixture.review,...transportAudit(o)};
  }
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(output)}]}}]});
 });
 assert.equal(calls,2);
 assert.equal(res.draft?.text,expected);
 assert.equal(res.draft.status,'PENDING_REVIEW');
 assert.match(res.draft.generationMeta.omittedCompatibility.text,/mantendo a compatibilidade/);
});

test('Parecer editorial independente permite reparar a voz e preserva detalhes declarados',async()=>{
 const old=JSON.parse(readFileSync(new URL('./fixtures/m042-final.json',import.meta.url))).find(t=>t.id==='C');
 const phrase='O objetivo será centralizar as informações da turma e o direcionamento para a inscrição.';
 assert.ok(old.candidate.text.includes(phrase));
 const updated='Vou preparar uma proposta para a página do curso de inglês para adultos. Ela pode apresentar as informações da turma antes da inscrição. Vou considerar seu pedido de manter o site e a agência.';
 const data={...proposal.generations[1],text:proposalReply+' '+phrase};
 const stages=[];
 const rejections=[];
 const run=await createReviewedDraft(conversation(proposal.input),phone,{manual:true,geminiApiKey:'fake',onQualityRejection:r=>rejections.push(r)},async(_,options)=>{
  const req=JSON.parse(options.body);
  const input=JSON.parse(req.contents[0].parts[0].text);
  const review=!!req.generationConfig.responseSchema.properties.questionCount;
  stages.push(review?'review':'generation');
  let output;
  if(review){
   assert.match(req.systemInstruction.parts[0].text,/parecer editorial/);
   output={...fixture.review,...transportAudit(options)};
   if(input.draft.text.includes(phrase)){
    output.quality.messageQuality='revise';
    output.feedback='Simplifique “o direcionamento para a inscrição” e retire a repetição sobre a página.';
   }
  }else{
   assert.match(req.systemInstruction.parts[0].text,/Eu realmente falaria isso/);
   if(stages.length>1)assert.ok(input.repairFindings.some(f=>f.reason.includes('direcionamento')));
   output=stages.length===1?data:{...data,text:updated};
  }
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(output)}]}}]});
 });
 assert.deepEqual(stages,['generation','review','generation','review']);
 assert.equal(rejections[0].quality.factualSafety,'pass');
 assert.equal(rejections[0].quality.messageQuality,'revise');
 assert.equal(run.draft?.text,updated);
 assert.equal(run.draft.status,'PENDING_REVIEW');
});

const ceramics=JSON.parse(readFileSync(new URL('./fixtures/ceramista-47598834814.json',import.meta.url)));
test('47598834814: catálogo já suficiente e pedido de proposta têm decisões distintas',()=>{
 const task=text=>turnTask({turnPurpose:'reply',latestMessage:text});
 assert.equal(task(ceramics.A.input).recommendation,'NÃO PROPOR');
 assert.notEqual(task(ceramics.A.input).recommendation,ceramics.A.recommendation);
 assert.notEqual(task(ceramics.A.input+' Mas falta mostrar as cores.').id,'existing_route');
 assert.equal(task(ceramics.C.input).recommendation,'AVANÇAR');
});
test('47598834814: mesmo com aprovação semântica, uma rotina não comprova dois impactos',async()=>{
 const {auditClaims}=await import('../src/claims.js');
 const check=ceramics.B.check,unit={id:check.id,path:'text',text:check.parts[0].text};
 const audit=(claim,evidence)=>auditClaims([{...unit,text:claim.text}],[{...check,parts:[claim]}],[{id:'inbound:1',kind:'client_statement',text:evidence}]);
 assert.ok(audit(check.parts[0],ceramics.B.input).issues.includes('unsupported_process_impact'));
 const quote='Esse envio toma muito tempo.';
 const claim={...check.parts[0],text:quote,evidence:[{sourceId:'inbound:1',quote,relation:'entails'}]};
 assert.deepEqual(audit(claim,quote).issues,[]);
 assert.ok(audit({...claim,text:unit.text},quote).issues.includes('unsupported_process_impact'));
});
test('47599668803: pergunta indutiva e promessa de retorno recebem diagnósticos específicos',async()=>{
 const {auditClaims}=await import('../src/claims.js');
 const drafts=JSON.parse(readFileSync(new URL('./fixtures/ceramista-47599668803.json',import.meta.url)));
 const unit=claimUnits({text:drafts.B}).find(u=>u.text.includes('tempo precioso'));
 const annotated={...ceramics.B.check.parts[0],id:unit.id,text:unit.text,commitment:'question'};
 const sources=[{id:'inbound:1',kind:'client_statement',text:ceramics.B.input}];
 assert.ok(auditClaims([unit],[annotated],sources).issues.includes('unsupported_process_impact'));
 assert.ok(premiseFindings(claimUnits({text:drafts.C}),sources).some(f=>f.code==='unauthorized_delivery' && f.text.includes('Retorno com')));
 assert.equal(claimUnits({text:'Entendido.'})[0].role,'greeting');
});

test('47599988663: comparar a rota existente e aceitar o pedido de proposta são tarefas diferentes',()=>{
 const [x,y,z]=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47599988663.json',import.meta.url)));
 for(const item of [x,y]){
  const task=turnTask({turnPurpose:'reply',latestMessage:item.input});
  assert.equal(task.id,'compare_route');
  assert.match(task.instruction,/material atual já atende/);
 }
 assert.equal(turnTask({turnPurpose:'reply',latestMessage:z.input}).id,'proposal');
 assert.ok(premiseFindings(claimUnits({text:z.original}),[]).some(f=>f.code==='unauthorized_delivery'));
 assert.equal(turnTask({turnPurpose:'cold_outreach',latestMessage:x.input}).id,'contextual');
});

const photographyRound=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47644811342.json',import.meta.url)));
test('47644811342: identifica a consequência sem base no argumento e na nota interna',()=>{
 const [{candidate,input}]=photographyRound;
 const register=[{kind:'client_statement',text:input}];
 const findings=premiseFindings(claimUnits(candidate),register).filter(f=>f.code==='unverified_channel_change');
 assert.ok(findings.some(f=>f.path==='text' && f.text.includes('WhatsApp focado apenas')));
 assert.ok(findings.some(f=>f.path==='contactPlan.nextMove'));
 const conditional='Se as pessoas já chegarem à página pelo seu perfil, ela pode substituir o envio manual do PDF.';
 assert.deepEqual(premiseFindings(claimUnits({text:conditional}),register),[]);
 assert.deepEqual(premiseFindings(claimUnits({text:"Só mudar o formato não vai substituir o envio manual."}),register),[]);
});
test('47644811342: remove só o compromisso final e submete o restante da proposta à revisão',async()=>{
 const [comparison,proposal]=photographyRound;
 const store=createStore();
 store.ingest({phone,id:'initial',manual:true,text:'Sou a fotógrafa do estúdio. Faço ensaios de família e estou pensando numa página para apresentar meu trabalho.'});
 store.ingest({phone,id:'1',manual:true,text:comparison.input});
 store.ingest({phone,id:'2',manual:true,text:proposal.input});
 const stages=[];
 const original=proposal.candidate.text;
 const closing='Vou finalizar os detalhes aqui e te envio a proposta em breve.';
 const expected=original.slice(0,original.lastIndexOf(closing)).trim();
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake'},async(_,o)=>{
  const req=JSON.parse(o.body),review=!!req.generationConfig.responseSchema.properties.questionCount;
  stages.push(review?'review':'generation');
  const input=JSON.parse(req.contents[0].parts[0].text);
  if(review)assert.equal(input.claimUnits.filter(u=>u.path==='text').map(u=>u.text).join(''),expected);
  const data=review?{...fixture.review,...transportAudit(o)}:proposal.candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.deepEqual(stages,['generation','review']);
 assert.equal(result.draft.generationMeta.omittedClosing.text,closing);
 assert.equal(result.draft.text,expected);
 assert.equal(result.draft.status,'PENDING_REVIEW');
});

test('47646525001: julga a cortesia isolada e a previsão sobre o cliente separadamente',async()=>{
 const {auditClaims}=await import('../src/claims.js');
 const {original,input,courtesy}=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47646525001.json',import.meta.url)));
 const unit=claimUnits({text:courtesy.text})[0];
 assert.deepEqual(auditClaims([unit],[{...courtesy,id:unit.id}],[]).issues,[]);
 assert.equal(claimUnits({text:'Perfeito para garantir reservas.'})[0].role,'assertion');
 const findings=premiseFindings(claimUnits({text:original}),[{kind:'client_statement',text:input}]);
 assert.ok(findings.some(f=>f.code==='unsupported_outcome' && f.text.includes('dúvidas sobre os ensaios esclarecidas')));
 assert.deepEqual(premiseFindings(claimUnits({text:'A pessoa pode consultar os tipos de ensaio antes de reservar.'}),[]),[]);
});

const scopeRound=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47649842683.json',import.meta.url)));
for (const explicit of [false,true]) test('47649842683: proposta com substituição do PDF explicitamente pedida = '+explicit,async()=>{
 const store=createStore();
 store.ingest({phone,id:'introducao',manual:true,text:'Sou a fotógrafa do estúdio.'});
 store.ingest({phone,id:'rotina',manual:true,text:'Hoje envio um PDF com os tipos de ensaio.'});
 store.ingest({phone,id:'pedido',manual:true,text:scopeRound.input+(explicit?' Quero substituir o envio do PDF.':'')});
 const stages=[];
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const req=JSON.parse(o.body),review=!!req.generationConfig.responseSchema.properties.questionCount;
  stages.push(review?'review':'generation');
  const data=review?{...fixture.review,...transportAudit(o)}:scopeRound.candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.deepEqual(stages,['generation','review']);
 assert.equal(result.draft.status,'PENDING_REVIEW');
 assert.equal(result.draft.text.includes('substituindo o envio do PDF'),explicit);
 assert.equal(result.draft.text.includes('te envio em breve'),false);
 assert.match(result.draft.text,/tipos de ensaio e direcionar o contato para reserva/);
 assert.equal(Boolean(result.draft.generationMeta.omittedScope),!explicit);
});

test('Rodada sem reparo distingue bloqueio de qualidade de erro de rede',async()=>{
 let calls=0;
 const result=await createReviewedDraft(conversation(scopeRound.input),phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async()=>{
  calls++;
  const candidate={...scopeRound.candidate,text:'Vou preparar a proposta. Envio amanhã.',contactPlan:{...scopeRound.candidate.contactPlan,evidenceRefs:['inbound:0']}};
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(candidate)}]}}]});
 });
 assert.equal(calls,1);
 assert.equal(result.generationMeta.errorCode,'quality_block');
 assert.ok(result.generationMeta.repairFindings.some(f=>f.code==='unauthorized_delivery'));
});

test('A orientação de continuidade depende de troca prévia com o operador',()=>{
 const latestMessage='Quero uma proposta para essa página.';
 const latest={direction:'inbound',text:latestMessage};
 const reply={turnPurpose:'reply',latestMessage,history:[latest]};
 const prior={direction:'outbound',text:'Como as pessoas reservam hoje?'};
 assert.match(turnTask({...reply,history:[prior,latest]}).instruction,/comece pelo pedido dele/);
 assert.doesNotMatch(turnTask(reply).instruction,/comece pelo pedido dele/);
 assert.doesNotMatch(turnTask({...reply,turnPurpose:'cold_outreach'}).instruction,/comece pelo pedido dele/);
});

test('47652292014: pedir a proposta não autoriza assumir um novo contato pelo proprietário',()=>{
 const sample=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47652292014.json',import.meta.url)));
 const units=claimUnits({text:sample.candidate.text});
 const closing=units.at(-1).text.trim();
 assert.match(closing,/retorno aqui para você avaliar/);
 const rejected=register=>premiseFindings(units,register).filter(f=>f.code==='unauthorized_delivery');
 assert.deepEqual(rejected([{kind:'client_statement',text:sample.input}]).map(f=>f.text.trim()),[closing]);
 assert.deepEqual(rejected([{kind:'operator_record',text:closing}]),[]);
 assert.equal(rejected([{kind:'client_statement',text:closing}]).length,1);
 assert.ok(premiseFindings(claimUnits({text:'Depois te chamo para conversar.'}),[]).some(f=>f.code==='unauthorized_delivery'));
 assert.deepEqual(premiseFindings(claimUnits({text:'Vou preparar a proposta.'}),[]),[]);
});

test('47652292014: o texto corrigido chega ao revisor sem a promessa de retorno',async()=>{
 const sample=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47652292014.json',import.meta.url)));
 const store=createStore();
 store.ingest({phone,id:'studio',manual:true,text:'Sou a fotógrafa do estúdio.'});
 store.ingest({phone,id:'pdf',manual:true,text:'Hoje eu mando um PDF com os tipos de ensaio.'});
 store.ingest({phone,id:'proposal',manual:true,text:sample.input});
 const expected=claimUnits({text:sample.candidate.text}).slice(0,-1).map(unit=>unit.text).join('').trim();
 let reviewed;
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const request=JSON.parse(o.body);
  const review=!!request.generationConfig.responseSchema.properties.questionCount;
  if(review)reviewed=JSON.parse(request.contents[0].parts[0].text).draft.text;
  const data=review?{...fixture.review,...transportAudit(o)}:sample.candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.equal(reviewed,expected);
 assert.equal(result.draft?.text,expected);
 assert.equal(result.draft?.status,'PENDING_REVIEW');
});

const lastPhoto=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47673650338.json',import.meta.url)));
test('47673650338: aponta a promessa sobre distribuição no texto da comparação',()=>{
 const [{input,candidate}]=lastPhoto;
 const register=[{kind:'client_statement',text:input}];
 assert.ok(premiseFindings(claimUnits(candidate),register).some(f=>f.path==='text' && f.code==='unverified_channel_change' && f.text.includes('enviar o arquivo manualmente')));
 assert.deepEqual(premiseFindings(claimUnits({text:'Se o link estiver disponível no perfil, ele poderá ser consultado sem que você precise enviar o arquivo manualmente.'}),register),[]);
});
test('47673650338: a confirmação segue para revisão sem a segunda promessa',async()=>{
 const [comparison,proposal]=lastPhoto;
 const store=createStore();
 for(const [i,text] of ['Sou a fotógrafa do estúdio.',comparison.input,proposal.input].entries())store.ingest({phone,id:String(i),text,manual:true});
 const expected=proposal.candidate.text.split(' Como o objetivo')[0];
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const req=JSON.parse(o.body),review=!!req.generationConfig.responseSchema.properties.questionCount;
  if(review)assert.equal(JSON.parse(req.contents[0].parts[0].text).draft.text,expected);
  const data=review?{...fixture.review,...transportAudit(o)}:proposal.candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.equal(result.draft?.text,expected);
 assert.equal(result.draft?.status,'PENDING_REVIEW');
});

const contactOrigin=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47675838610.json',import.meta.url)));
test('47675838610: a cortesia é admissível e a garantia sobre a origem é apontada no texto',async()=>{
 const {auditClaims}=await import('../src/claims.js');
 const {courtesy,input,comparison}=contactOrigin;
 const unit=claimUnits({text:courtesy.text})[0];
 assert.deepEqual(auditClaims([unit],[{...courtesy,id:unit.id}],[]).issues,[]);
 const register=[{kind:'client_statement',text:input}];
 const findings=premiseFindings(claimUnits({text:comparison}),register);
 assert.ok(findings.some(f=>f.path==='text' && f.code==='unsupported_contact_origin' && f.text.includes('você inicie o contato')));
 assert.deepEqual(premiseFindings(claimUnits({text:'Enviar o PDF não garante que você inicie o contato.'}),register),[]);
});
test('47675838610: preserva a preparação da proposta e documenta as duas remoções',async()=>{
 const {proposal,request,input}=contactOrigin;
 const store=createStore();
 for(const [i,text] of ['Sou a fotógrafa do estúdio.',input,request].entries())store.ingest({phone,id:String(i),text,manual:true});
 const expected=proposal.text.split(', substituindo o envio do PDF.')[0]+'.';
 const stages=[];
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const req=JSON.parse(o.body),review=!!req.generationConfig.responseSchema.properties.questionCount;
  stages.push(review?'review':'generation');
  if(review)assert.equal(JSON.parse(req.contents[0].parts[0].text).draft.text,expected);
  const data=review?{...fixture.review,...transportAudit(o)}:proposal;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.deepEqual(stages,['generation','review']);
 assert.equal(result.draft?.text,expected);
 assert.match(result.draft.generationMeta.omittedScope.text,/substituindo o envio do PDF/);
 assert.match(result.draft.generationMeta.omittedClosing.text,/te envio por aqui/);
 assert.equal(result.draft.status,'PENDING_REVIEW');
});

const concisionRound=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47680763620.json',import.meta.url)));
test('47680763620: comparação real repetitiva segue para reparo editorial específico',async()=>{
 const [{input,candidate}]=concisionRound;
 const store=createStore();
 for(const [i,text] of ['Sou fotógrafa.',input].entries())store.ingest({phone,id:String(i),text,manual:true});
 const stages=[];
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const req=JSON.parse(o.body),review=!!req.generationConfig.responseSchema.properties.questionCount;
  stages.push(review?'review':'generation');
  const prompt=req.systemInstruction.parts[0].text;
  assert.match(prompt,/Explique uma vez quando o material atual já atende/);
  if(review)assert.match(prompt,/cite as duas/);
  const data=review?{...fixture.review,...transportAudit(o),quality:{factualSafety:'pass',planQuality:'pass',messageQuality:'revise'},feedback:'A segunda e a quarta frases repetem a consulta antes do contato. Preserve uma explicação.'}:candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.deepEqual(stages,['generation','review']);
 assert.equal(result.generationMeta?.errorCode,'quality_block');
 assert.ok(result.generationMeta.repairFindings.some(f=>f.reason.includes('quarta frases')));
});
test('47680763620: retira a frase autônoma de retorno e preserva a confirmação',async()=>{
 const [comparison,{input,candidate}]=concisionRound;
 const store=createStore();
 for(const [i,text] of ['Sou fotógrafa.',comparison.input,input].entries())store.ingest({phone,id:String(i),text,manual:true});
 const stages=[];
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const req=JSON.parse(o.body),review=!!req.generationConfig.responseSchema.properties.questionCount;
  stages.push(review?'review':'generation');
  if(review)assert.doesNotMatch(JSON.parse(req.contents[0].parts[0].text).draft.text,/retorno com/i);
  const data=review?{...fixture.review,...transportAudit(o)}:candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.deepEqual(stages,['generation','review']);
 assert.equal(result.draft.status,'PENDING_REVIEW');
 assert.equal(result.draft.generationMeta.omittedClosing.text,'Retorno com os detalhes em breve.');
 assert.match(result.draft.text,/Vou organizar a proposta/);
});

const consultationRound=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47705225888.json',import.meta.url)));
test('47705225888: previsão de leitura e economia de explicação exigem bases separadas',()=>{
 const [{candidate,input}]=consultationRound;
 const check=text=>premiseFindings(claimUnits({text}),[{kind:'client_statement',text:input}]).map(f=>f.text);
 const findings=check(candidate.text);
 assert.ok(findings.includes('já terá visto'));
 assert.ok(findings.includes('poupar o seu tempo de explicar tudo do zero'));
 assert.deepEqual(check('Se você divulgar a página, a pessoa poderá consultar os ensaios antes de falar com você.'),[]);
});
test('47705225888: proposta revisada mantém a preparação e omite substituição e envio',async()=>{
 const [comparison,{input,candidate}]=consultationRound;
 const store=createStore();
 for(const [i,text] of ['Sou fotógrafa.',comparison.input,input].entries())store.ingest({phone,id:String(i),text,manual:true});
 const stages=[];
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const req=JSON.parse(o.body),review=!!req.generationConfig.responseSchema.properties.questionCount;
  stages.push(review?'review':'generation');
  const data=review?{...fixture.review,...transportAudit(o)}:candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.deepEqual(stages,['generation','review']);
 assert.equal(result.draft.text,candidate.text.split(' Assim,')[0]);
 assert.match(result.draft.generationMeta.omittedScope.text,/substitui/);
 assert.match(result.draft.generationMeta.omittedClosing.text,/te envio/);
 assert.equal(result.draft.status,'PENDING_REVIEW');
});

const returnOrder=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47723259692.json',import.meta.url)));
test('47723259692: autorização depende do autor e do objeto, em qualquer ordem',()=>{
 const original='Retorno em breve com os detalhes.';
 const reversed='Retorno com os detalhes em breve.';
 const check=(text,register)=>premiseFindings(claimUnits({text}),register).filter(f=>f.code==='unauthorized_delivery');
 for(const text of [original,reversed]){
  assert.equal(check(text,[]).length,1);
  assert.equal(check(text,[{kind:'client_statement',text:reversed}]).length,1);
  assert.equal(check(text,[{kind:'operator_record',text:'Retorno com a proposta em breve.'}]).length,1);
  assert.deepEqual(check(text,[{kind:'operator_record',text:reversed}]),[]);
 }
 assert.deepEqual(check('Retorno em breve com os detalhes?',[]),[]);
});
test('47723259692: o revisor recebe a proposta original sem os dois compromissos adicionais',async()=>{
 const {comparison,input,candidate}=returnOrder;
 const store=createStore();
 for(const [i,text] of ['Sou fotógrafa.',comparison,input].entries())store.ingest({phone,id:String(i),text,manual:true});
 const expected=candidate.text.split(', substituindo o envio do PDF')[0]+'.';
 const stages=[];
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const req=JSON.parse(o.body),review=!!req.generationConfig.responseSchema.properties.questionCount;
  stages.push(review?'review':'generation');
  if(review)assert.equal(JSON.parse(req.contents[0].parts[0].text).draft.text,expected);
  const data=review?{...fixture.review,...transportAudit(o)}:candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.deepEqual(stages,['generation','review']);
 assert.equal(result.draft?.text,expected);
 assert.equal(result.draft.generationMeta.omittedClosing.text,'Retorno em breve com os detalhes.');
 assert.equal(result.draft.status,'PENDING_REVIEW');
});

test('47725035056: aprovação sem evidência não autoriza inferir explicações repetidas',async()=>{
 const {auditClaims}=await import('../src/claims.js');
 const {input,claim}=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47725035056.json',import.meta.url)));
 const unit={id:claim.id,path:claim.path,text:claim.text};
 const result=auditClaims([unit],[claim],[{id:'inbound:1',kind:'client_statement',text:input}]);
 assert.ok(result.findings.some(f=>f.code==='unbounded_inference' && f.text===claim.text));
});

test('47753591124: a proposta não herda uma decisão de substituir o PDF',async()=>{
 const [comparison,proposal]=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47753591124.json',import.meta.url)));
 assert.ok(premiseFindings(claimUnits(comparison.candidate),[]).some(f=>f.path==='text' && f.text.includes('sua bio do Instagram')));
 const store=createStore();
 for(const [i,text] of ['Sou a fotógrafa do estúdio. Faço ensaios de família e estou pensando numa página para apresentar meu trabalho.',comparison.input,proposal.input].entries())store.ingest({phone,id:String(i),text,manual:true});
 const stages=[];
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const req=JSON.parse(o.body);
  const review=!!req.generationConfig.responseSchema.properties.questionCount;
  stages.push(review?'review':'generation');
  if(review)assert.equal(JSON.parse(req.contents[0].parts[0].text).decision.contactPlan.contactReason,proposal.input);
  const data=review?{...fixture.review,...transportAudit(o)}:proposal.candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.deepEqual(stages,['generation','review'],JSON.stringify(result));
 assert.equal(result.draft.generationMeta.commercialDecision.contactPlan.contactReason,proposal.input);
});

test('47753808837: comparação circular e promessa separada no último período',async()=>{
 const [comparison,proposal]=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47753808837.json',import.meta.url)));
 assert.ok(taskIssues(turnTask({turnPurpose:'reply',latestMessage:comparison.input}),comparison.candidate.text).includes('same_delivery_presented_as_advantage'));
 const store=createStore();
 for(const [i,text] of ['Sou a fotógrafa do estúdio.',comparison.input,proposal.input].entries())store.ingest({phone,id:String(i),text,manual:true});
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const req=JSON.parse(o.body);
  const data=req.generationConfig.responseSchema.properties.questionCount?{...fixture.review,...transportAudit(o)}:proposal.candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.equal(result.draft.generationMeta.qualityReview,'gemini_semantic_and_local');
 assert.equal(result.draft.generationMeta.omittedClosing.text,'Assim que eu organizar os detalhes, te envio por aqui.');
});

const miranteNotes=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47754010656.json',import.meta.url)));
for(const [i,turn] of miranteNotes.entries())test('47754010656: revisão recebe a nota corrigida do turno '+i,async()=>{
 const store=createStore();
 const messages=['Sou a fotógrafa do estúdio.',...miranteNotes.slice(0,i+1).map(t=>t.input)];
 messages.forEach((text,index)=>store.ingest({phone,id:String(index),text,manual:true}));
 let reviewedPlan;
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const req=JSON.parse(o.body);
  const review=!!req.generationConfig.responseSchema.properties.questionCount;
  if(review)reviewedPlan=JSON.parse(req.contents[0].parts[0].text).decision.contactPlan;
  const data=review?{...fixture.review,...transportAudit(o)}:turn.candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.equal(reviewedPlan.recommendation,i===0?'INVESTIGAR':'AVANÇAR');
 if(i===1)assert.match(reviewedPlan.changeCondition,/proposta inicial.*implementação/);
 assert.deepEqual(result.draft.generationMeta.commercialDecision.contactPlan,reviewedPlan);
 assert.ok(result.draft.generationMeta.noteCorrections.some(f=>f.path===(i===0?'contactPlan.recommendation':'contactPlan.changeCondition')));
});

test('47757667624: oportunidade forte sem objetivo confirmado continua em investigação e fonte ausente impede aprovação',async()=>{
 const replay=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47757667624.json',import.meta.url)));
 const store=createStore();
 for(const [i,text] of ['Sou a fotógrafa do estúdio.',replay.input].entries())store.ingest({phone,id:String(i),text,manual:true});
 let reviewed;
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const req=JSON.parse(o.body);
  const review=!!req.generationConfig.responseSchema.properties.questionCount;
  if(review)reviewed=JSON.parse(req.contents[0].parts[0].text).decision.contactPlan;
  const data=review?replay.review:replay.candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.equal(reviewed.recommendation,'INVESTIGAR');
 assert.ok(result.generationMeta.repairFindings.some(f=>f.code==='unbounded_inference'));
});

const channelRound=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47757999744.json',import.meta.url)));
for(const [i,candidate] of channelRound.candidates.entries())test('47757999744: revisão integral sem promessa acessória de canal '+i,async()=>{
 const store=createStore();
 ['Sou a fotógrafa do estúdio.',channelRound.input].forEach((text,index)=>store.ingest({phone,id:String(index),text,manual:true}));
 let reviewed;
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const req=JSON.parse(o.body);
  const review=!!req.generationConfig.responseSchema.properties.questionCount;
  if(review)reviewed=JSON.parse(req.contents[0].parts[0].text).draft.text;
  const data=review?{...fixture.review,...transportAudit(o)}:candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 const removed=result.draft.generationMeta.omittedChannelOutcome.text;
 assert.equal(reviewed,candidate.text.replace(removed,'.'));
 assert.equal(result.draft.text,reviewed);
 assert.equal(result.draft.generationMeta.commercialDecision.contactPlan.recommendation,'INVESTIGAR');
});

const miranteClosing=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47758191631.json',import.meta.url)));
for(const [index,turn] of miranteClosing.entries())test('47758191631: só a redação final revisada chega ao proprietário '+index,async()=>{
 const store=createStore();
 ['Sou a fotógrafa do estúdio.',...miranteClosing.slice(0,index+1).map(t=>t.input)].forEach((text,i)=>store.ingest({phone,id:String(i),text,manual:true}));
 let reviewed;
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const req=JSON.parse(o.body);
  const review=!!req.generationConfig.responseSchema.properties.questionCount;
  if(review)reviewed=JSON.parse(req.contents[0].parts[0].text).draft.text;
  const data=review?{...fixture.review,...transportAudit(o)}:turn.candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.equal(result.draft.text,reviewed);
 assert.ok(result.draft.generationMeta[index?'omittedClosing':'omittedQuestionPremise']);
 assert.doesNotMatch(reviewed,/te envio|dúvidas esclarecidas/i);
 assert.equal(result.draft.generationMeta.commercialDecision.contactPlan.recommendation,index?'AVANÇAR':'INVESTIGAR');
});

const priorReading=JSON.parse(readFileSync(new URL('./fixtures/fotografia-47758361596.json',import.meta.url)));
test('47758361596: acesso não implica leitura anterior, inclusive dentro de uma pergunta',()=>{
 for(const text of [priorReading[0].candidate.text,'O cliente entraria em contato já conhecendo as opções.','Quer uma página para que a pessoa chegue na conversa já sabendo os detalhes?']){
  assert.ok(premiseFindings(claimUnits({text}),[]).some(f=>f.code==='unverified_prior_reading'));
 }
 for(const text of ['A pessoa pode consultar as fotos antes de chamar.','Se o cliente ler a página, chega já conhecendo as opções.']){
  assert.deepEqual(premiseFindings(claimUnits({text}),[]),[]);
 }
});
test('47758361596: a parte útil permanece na cópia revisada',async()=>{
 const turn=priorReading[0],store=createStore();
 ['Sou a fotógrafa do estúdio.',turn.input].forEach((text,i)=>store.ingest({phone,id:String(i),text,manual:true}));
 let reviewed;
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',allowQualityRepair:false},async(_,o)=>{
  const req=JSON.parse(o.body),review=!!req.generationConfig.responseSchema.properties.questionCount;
  if(review)reviewed=JSON.parse(req.contents[0].parts[0].text).draft.text;
  const data=review?{...fixture.review,...transportAudit(o)}:turn.candidate;
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]});
 });
 assert.equal(result.draft.text,reviewed);
 assert.equal(reviewed,turn.candidate.text.replace(', e a pessoa chegaria na conversa já tendo visto o que você oferece',''));
 assert.equal(result.draft.generationMeta.commercialDecision.contactPlan.recommendation,'INVESTIGAR');
});
