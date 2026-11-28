import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {auditClaims,claimUnits,premiseFindings} from '../src/claims.js';
import {taskIssues,turnTask} from '../src/turn-task.js';
const fixture=JSON.parse(readFileSync(new URL('./fixtures/rota-lumen-real.json',import.meta.url)));
const message='Sou o responsável. Já temos um site e um link de inscrição para nosso intensivo de inglês para adultos. Vamos divulgar a próxima turma, mas não quero trocar o site nem a agência. Queria entender se uma landing page específica faria sentido.';
const sources=[
 {id:'inbound:0',kind:'client_statement',text:message},
 {id:'policy:functions',text:'Uma landing page pode reunir informações fornecidas sobre uma oferta específica e um link de próxima ação informado.'}
];
const units=claimUnits(fixture.generation);
test('Rota Lumen real: parecer original não pode aprovar u6 como função da página',()=>{
 const audit=auditClaims(units,fixture.review.claimAudit,sources);
 assert.ok(audit.findings.some(f=>f.id.startsWith('u6')&&f.code==='unsupported_supplier_role'));
 assert.ok(audit.findings.some(f=>f.id.startsWith('u7')&&f.code==='unverified_site_friction'));
});
test('Rota Lumen: preservar função útil e perguntar somente pela informação decisiva',()=>{
 const text='Uma página da turma poderia reunir os detalhes do intensivo e levar ao link de inscrição que vocês já usam. Se o link já explica a turma antes da inscrição, ele pode bastar. O que aparece hoje quando alguém abre esse link?';
 assert.deepEqual(premiseFindings(claimUnits({text}),sources),[]);
 const task=turnTask({turnPurpose:'reply',latestMessage:message});
 assert.deepEqual(taskIssues(task,text),[]);
 assert.ok(taskIssues(task,fixture.generation.text).includes('exclusive_value_condition'));
});
test('O plano deve registrar a lacuna que a própria mensagem usa para decidir',()=>{
 const task=turnTask({turnPurpose:'reply',latestMessage:message});
 assert.ok(taskIssues(task,fixture.generation.text,[]).includes('missing_decision_unknown'));
 assert.ok(!taskIssues(task,fixture.generation.text,['Conteúdo do link atual']).includes('missing_decision_unknown'));
});
test('Declaração específica sustenta a atividade da agência; política de página não',()=>{
 const text='A agência gerencia sua presença.';
 const u=claimUnits({text});
 const source={id:'inbound:1',kind:'client_statement',text};
 const part={id:u[0].id,commitment:'fact',domain:'relationship',reason:'Atuação declarada',missingAction:'none',acceptable:true,evidence:[{sourceId:source.id,quote:text,relation:'entails'}]};
 const audit=auditClaims(u,[part],[...sources,source]);
 assert.deepEqual(audit.issues,[]);
 assert.equal(audit.ledger[0].basis,'client_declaration');
});

test('Fluxo normal rejeita candidato real, repara uma vez e mantém o rascunho revisado',async()=>{
 const {createReviewedDraft}=await import('../src/advisor.js');
 const {createStore}=await import('../src/core.js');
 const {transportAudit}=await import('./helpers/claim-review.js');
 const store=createStore(),phone='0000000000000';
 store.setContext(phone,{company:'Rota Lumen Idiomas',sector:'Escola de idiomas'});
 store.ingest({phone,id:'lumen',text:message,manual:true});
 const corrected='Uma página da turma poderia reunir os detalhes do intensivo e levar ao link de inscrição que vocês já usam. Se o link já explica a turma antes da inscrição, ele pode bastar. O que aparece hoje quando alguém abre esse link?';
 const calls=[];
 const rejected=[];
 const result=await createReviewedDraft(store,phone,{manual:true,geminiApiKey:'fake',tone:'consultivo',onQualityRejection:r=>rejected.push(r)},async(url,o)=>{
  const review=!!JSON.parse(o.body).generationConfig.responseSchema.properties.questionCount;
  calls.push(review?'review':'generation');
  const payload=review?{...fixture.review,...transportAudit(o),questionCount:1}:calls.length===1?fixture.generation:{...fixture.generation,unknowns:['Conteúdo do link atual'],text:corrected};
  return {ok:true,json:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(payload)}]}}]})};
 });
 assert.ok(rejected[0].issues.includes('unsupported_supplier_role'));
 assert.deepEqual(calls,['generation','generation','review']);
 assert.equal(result.draft.text,corrected);
 assert.equal(result.draft.status,'PENDING_REVIEW');
});

test('Pedido explícito de proposta avança mesmo se o turno menciona manter a agência',()=>{
 const task=turnTask({turnPurpose:'reply',latestMessage:'Vamos manter a agência. Pode me enviar uma proposta para a página da turma?'});
 assert.equal(task.id,'proposal');
 for(const text of ['Não quero receber uma proposta.','Vou passar para o responsável.']){
  assert.notEqual(turnTask({turnPurpose:'reply',latestMessage:text}).id,'proposal');
 }
});
test('Explicação em outro nicho não introduz um programa ou link como confirmado',()=>{
 const task=turnTask({turnPurpose:'reply',latestMessage:'Tenho uma marcenaria. Como funciona um site para mostrar meus móveis?'});
 assert.equal(task.id,'explain');
 assert.doesNotMatch(task.instruction,/programa que o cliente já tem|link informado/);
});
