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
