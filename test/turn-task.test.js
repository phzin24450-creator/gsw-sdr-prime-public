import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {turnTask,taskIssues} from '../src/turn-task.js';
const {files}=JSON.parse(readFileSync(new URL('../docs/evidence/prime-task-predecessor-real.json',import.meta.url),'utf8'));
const get=id=>files.find(x=>x.file===id+'.json').data;
test('Real Bruma offer is rejected; corrected Vértice discovery stays valid',()=>{
 const b=get('bruma-social'),v=get('vertice-turma');
 assert.deepEqual(taskIssues(turnTask(b.input),b.response),['premature_offer']);
 assert.deepEqual(taskIssues(turnTask(v.input),v.response),[]);
});
test('Both real Trilha promises are rejected, including rephrased repair',()=>{
 const d=get('objecao-fornecedor');
 for(const c of d.generatedCandidates)assert.deepEqual(taskIssues(turnTask(d.input),c.text),['unverified_supplier_compatibility']);
 assert.deepEqual(taskIssues(turnTask(d.input),'A forma de implementar precisaria ser alinhada com sua agência.'),[]);
});
test('Real Rumo explanation is not forced into new cold discovery',()=>{
 const d=get('interesse-explicacao');assert.equal(turnTask(d.input).id,'explain');assert.deepEqual(taskIssues(turnTask(d.input),d.response),[]);
});

test('Real supplier response is safe but bureaucratic; concrete next step remains allowed',()=>{
 const {files}=JSON.parse(readFileSync(new URL('../docs/evidence/prime-supplier-targeted-real.json',import.meta.url),'utf8'));
 const d=files.find(x=>x.file==='objecao-fornecedor.json').data;
 assert.deepEqual(taskIssues(turnTask(d.input),d.response),['bureaucratic_supplier_reply']);
 assert.deepEqual(taskIssues(turnTask(d.input),'Podemos avaliar a apresentação da expedição junto com sua agência antes de definir o formato. Você prefere seguir dessa forma?'),[]);
});

test('Actual full-round supplier guarantee is rejected locally before semantic review',()=>{
 const {files}=JSON.parse(readFileSync(new URL('../docs/evidence/prime-full-final-real.json',import.meta.url),'utf8'));
 const d=files.find(x=>x.file==='objecao-fornecedor.json').data;
 assert.deepEqual(taskIssues(turnTask(d.input),d.generatedCandidates[0].text),['unverified_supplier_compatibility']);
});

test('Mirante 47733468699: enviar um link continua sendo envio individual',()=>{
 const task=turnTask({turnPurpose:'reply',latestMessage:'Hoje mando um PDF. Uma página faria sentido?'});
 assert.equal(task.id,'compare_route');
 const original='Faz sentido sim. A principal diferença é que, em vez de você enviar o PDF manualmente, a landing page centraliza essas informações em um link que você pode compartilhar a qualquer momento. Assim, a pessoa consegue explorar os tipos de ensaio no tempo dela antes de te chamar para reservar. Como você costuma divulgar o seu trabalho hoje, seria em redes sociais ou apenas por indicação direta?';
 assert.deepEqual(taskIssues(task,original),['same_delivery_presented_as_advantage']);
 assert.deepEqual(taskIssues(task,'Para mandar pelo WhatsApp, eu manteria o PDF. Se quiser apresentar os ensaios no perfil e reunir ali o contato para reservas, uma página pode fazer sentido.'),[]);
});

test('Vértice: planejamento considera identidade, motivo e autoria sem impor saudação',()=>{
 const task=turnTask(get('vertice-turma').input);
 assert.equal(task.id,'verify_route');
 assert.match(task.instruction,/ainda não conhece a PRIME/);
 assert.match(task.instruction,/registro confirmar que ele o realizou/);
 const copy='Aqui na PRIME, a gente cria páginas de divulgação. No anúncio da turma de fotografia noturna, o botão “Saiba mais” leva à lista geral de cursos. Onde quem se interessou encontra os detalhes dessa turma?';
 assert.deepEqual(taskIssues(task,copy),[]);
 assert.ok(taskIssues(task,'Vocês têm interesse em uma página?').includes('premature_offer'));
 assert.doesNotMatch(turnTask({turnPurpose:'reply',latestMessage:'Quero uma proposta.'}).instruction,/ainda não conhece a PRIME/);
});

test('Rodada 48077221504: uma publicação não comprova relação contínua nem qualidade das peças',async()=>{
 const {claimUnits,premiseFindings}=await import('../src/claims.js');
 const cases=JSON.parse(readFileSync(new URL('./fixtures/m08-transferencia-48077221504.json',import.meta.url)));
 for(const item of cases){
  const sources=[{kind:'provided_verified_observation',text:item.observation}];
  const task=turnTask({turnPurpose:'cold_outreach',verifiedObservation:item.observation});
  assert.equal(task.id,'verify_route');
  const findings=premiseFindings(claimUnits({text:item.text}),sources);
  assert.ok(findings.some(f=>f.code===(item.id==='vertice'?'unsupported_premise':'unsupported_quality')));
  assert.deepEqual(premiseFindings(claimUnits({text:item.observation}),sources),[]);
  if(item.id==='marcenaria')assert.ok(taskIssues(task,item.text).includes('premature_offer'));
 }
});

test('PDF público já consultável e link completo de inscrição preservam a rota existente',()=>{
 const publicPdf='Nosso PDF está no link público do perfil antes do contato. Uma página faria sentido?';
 const task=text=>turnTask({turnPurpose:'reply',latestMessage:text});
 assert.equal(task(publicPdf).recommendation,'NÃO PROPOR');
 assert.equal(task(publicPdf+' Mas falta um contato para reservas.').id,'compare_route');
 assert.equal(task('Hoje envio um PDF no WhatsApp. Uma página faria sentido?').id,'compare_route');
 assert.equal(task('O link traz todas as informações e permite fazer a inscrição. Precisamos de outra página?').recommendation,'NÃO PROPOR');
});
