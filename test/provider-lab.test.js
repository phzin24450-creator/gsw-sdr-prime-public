import test from 'node:test';
import assert from 'node:assert/strict';
import {requestRoute,selectRoute,researchPublicCompany} from '../src/provider-lab.js';
import {createReviewedDraft} from '../src/advisor.js';
import {createStore} from '../src/core.js';
const route={id:'glm',provider:'zai',model:'glm-4.7-flash',enabled:true,freeConfirmed:true,key:'fake',stages:['generation','semantic_review']};
const reply=(text,model=route.model)=>Response.json({model,choices:[{finish_reason:'stop',message:{content:text}}],usage:{prompt_tokens:11,completion_tokens:6,total_tokens:17}});
const options={body:JSON.stringify({systemInstruction:{parts:[{text:'regra'}]},contents:[{parts:[{text:'entrada'}]}],generationConfig:{responseSchema:{},temperature:0,maxOutputTokens:300}})};
test('manual exige preço, disponibilidade e papel; automático exige avaliação do papel',()=>{
 assert.equal(selectRoute([route],'glm','generation'),route);
 for(const r of [{...route,enabled:false},{...route,freeConfirmed:false},{...route,stages:[]},{...route,key:''}])
  assert.throws(()=>selectRoute([r],'glm','generation'));
 assert.throws(()=>selectRoute([route],'auto','generation'));
 const scored={...route,evidence:{generation:{run:'fixture',score:7,criticalErrors:0}}};
 assert.equal(selectRoute([scored],'auto','generation'),scored);
 assert.throws(()=>selectRoute([scored],'auto','semantic_review'));
});
test('adaptador envia somente a credencial da rota e guarda tokens e modelo real',async()=>{
 const call={};const res=await requestRoute(route,'unused',options,call,async(url,o)=>{
  assert.equal(new URL(url).hostname,'api.z.ai');assert.deepEqual(Object.keys(o.headers).sort(),['Authorization','Content-Type']);
  assert.equal(JSON.parse(o.body).messages[1].content,'entrada');return reply('{}');
 });
 assert.equal((await res.json()).usageMetadata.totalTokenCount,17);assert.equal(call.returnedModel,route.model);assert.equal(call.costUsd,null);
});
test('substituição de modelo invalida o retorno',async()=>{
 assert.equal((await requestRoute(route,'unused',options,{},async()=>reply('{}','outro'))).status,422);
});
test('Parallel retorna trechos pendentes e separa publicação de consulta',async()=>{
 const rows=await researchPublicCompany('Empresa fictícia',{apiKey:'fake',fetcher:async(url,o)=>{
 assert.equal(url,'https://api.parallel.ai/v1/search');assert.deepEqual(JSON.parse(o.body).search_queries,['Empresa fictícia']);
 return Response.json({results:[{url:'https://exemplo.invalid',title:'Empresa',excerpts:['Agenda pública']},{url:'file:///local'}]});
 }});
 assert.equal(rows.length,1);assert.equal(rows[0].publishedOn,null);assert.equal(rows[0].status,'aguarda_conferencia');
});
async function run(fetcher,extra={},text='Quero uma proposta de página para apresentar os ensaios.'){
 const store=createStore(),phone='0000000000000';store.ingest({phone,manual:true,id:'fixture',text});
 return createReviewedDraft(store,phone,{manual:true,providerLab:{comparison:true,generation:'glm',semantic_review:'glm',routes:[route],...extra}},fetcher);
}
test('503 em comparativo não usa alternativa nem produz rascunho',async()=>{
 let count=0;const r=await run(async()=>{count++;return new Response(null,{status:503})},{fallback:{generation:'alternativa'}});
 assert.equal(count,1);assert.equal(r.created,false);assert.equal(r.generationMeta.telemetry.calls[0].httpStatus,503);
});
test('fallback escolhido explicitamente registra as duas tentativas e recusa texto sem plano',async()=>{
 let count=0;const r=await run(async()=>++count===1?new Response(null,{status:503}):reply('Um texto sem plano'),
 {comparison:false,fallback:{generation:'outra'},routes:[route,{...route,id:'outra'}]});
 assert.equal(count,2);assert.equal(r.created,false);assert.deepEqual(r.generationMeta.telemetry.calls.map(c=>c.httpStatus),[503,200]);
});
test('opt-out impede tráfego mesmo com adaptador configurado',async()=>{
 let count=0;const r=await run(async()=>{count++;return reply('{}')},{},'Não entrem mais em contato. Removam meu número.');
 assert.equal(count,0);assert.equal(r.created,false);
});
for(const text of ['Não entrem mais em contato.','Removam meu número.'])test('DNC: '+text,async()=>{
 const r=await run(()=>assert.fail('tráfego após DNC'),{},text);assert.equal(r.created,false);assert.match(r.reason,/opt-out/);
});
test('o planejamento recebe somente a observação conferida pelo operador',async()=>{
 const {confirmedResearchContext}=await import('../src/provider-lab.js');
 const candidate={url:'https://vertice.example.invalid',status:'aguarda_conferencia',excerpts:['suposta perda de alunos']};
 assert.throws(()=>confirmedResearchContext(candidate));
 assert.deepEqual(confirmedResearchContext(candidate,{observation:'O botão abre a lista de cursos.',verifiedOn:'2026-12-09'}),
 {observation:'O botão abre a lista de cursos.',verifiedOn:'2026-12-09',sourceUrl:candidate.url});
});
test('duas rotas simuladas usam o histórico Rota Lumen e deixam o texto para aprovação humana',async()=>{
 const {readFile}=await import('node:fs/promises');
 const {transportAudit}=await import('./helpers/claim-review.js');
 const fixture=JSON.parse(await readFile(new URL('./fixtures/rota-lumen-real.json',import.meta.url)));
 const phone='0000000000000',store=createStore(),outputs=[];
 store.setContext(phone,{company:'Rota Lumen Idiomas',sector:'Escola de idiomas'});
 store.ingest({phone,id:'initial',manual:true,text:'Sou o responsável. Já temos um site e um link de inscrição para nosso intensivo de inglês para adultos. Vamos divulgar a próxima turma, mas não quero trocar o site nem a agência. Queria entender se uma landing page específica faria sentido.'});
 store.ingest({phone,id:'next',manual:true,text:'O link já explica tudo sobre o intensivo e permite fazer a inscrição.'});
 const text='Nesse caso, eu usaria o link atual para divulgar a turma.';
 const plan={...fixture.generation.contactPlan,recommendation:'NÃO PROPOR',changeCondition:'Mudança do objetivo confirmado pelo cliente.',evidenceRefs:['inbound:0','inbound:1'],nextMove:text};
 const reviewer={...route,id:'review',provider:'nvidia',model:'fixture-review'};
 const result=await createReviewedDraft(store,phone,{manual:true,providerLab:{comparison:true,generation:'glm',semantic_review:'review',routes:[route,reviewer],onOutput:r=>outputs.push(r)}},async(url,o)=>{
  const body=JSON.parse(o.body);
  if(url.includes('api.z.ai'))return reply(JSON.stringify({...fixture.generation,contactPlan:plan,text}));
  assert.equal(url,'https://integrate.api.nvidia.com/v1/chat/completions');
  const canonical={body:JSON.stringify({contents:[{parts:[{text:body.messages[1].content}]}]})};
  return reply(JSON.stringify({...fixture.review,...transportAudit(canonical)}),reviewer.model);
 });
 assert.equal(result.draft?.text,text);assert.equal(result.draft.status,'PENDING_REVIEW');
 assert.equal(result.draft.provider,'zai');assert.deepEqual(outputs.map(r=>r.provider),['zai','nvidia']);
 assert.deepEqual(result.draft.generationMeta.telemetry.calls.map(c=>c.returnedModel),[route.model,reviewer.model]);
});
