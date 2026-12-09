// Isolated entry point. Only checked-in fictitious cases can reach a provider.
import {readFile,writeFile} from 'node:fs/promises';
import {createStore} from '../src/core.js';
import {createReviewedDraft} from '../src/advisor.js';
import {selectRoute,researchPublicCompany,confirmedResearchContext} from '../src/provider-lab.js';

const [configPath,caseId,outputPath]=process.argv.slice(2);
if(!configPath || !caseId || !outputPath) throw Error('Uso: node scripts/prime-provider-lab.mjs config.json caso saida.json');
const cases=JSON.parse(await readFile(new URL('../docs/mission09/cenarios.json',import.meta.url)));
const fixture=cases.find(c=>c.id===caseId);
if(!fixture)throw Error('Somente cenários fictícios registrados');
if(configPath==='--research') {
  const candidates=await researchPublicCompany(fixture.entrada.empresa,{apiKey:process.env.PARALLEL_API_KEY});
  await writeFile(outputPath,JSON.stringify({caseId,candidates},null,2),{flag:'wx',mode:0o600});
  process.exit(0);
}
const policy=JSON.parse(await readFile(configPath));
const keys={gemini:'GEMINI_V42_TEST_API_KEY',zai:'ZAI_API_KEY',openrouter:'OPENROUTER_API_KEY',
  kilo:'KILO_API_KEY',cloudflare:'CLOUDFLARE_API_TOKEN',nvidia:'NVIDIA_API_KEY'};
const records=[];
const lab={...policy,comparison:true,fallback:null,onOutput:r=>records.push(r),
  routes:policy.routes.map(r=>({...r,key:process.env[keys[r.provider]]}))};
for(const stage of ['generation','semantic_review'])selectRoute(lab.routes,lab[stage],stage);
const phone='0000000000000',store=createStore(),input=fixture.entrada;
store.setContext(phone,{company:input.empresa,...(input.observacao?{observation:input.observacao,
  sourceUrl:'https://pesquisa.example.invalid',verifiedOn:'2026-12-09'}:{})});
if(policy.confirmedResearch) {
  const {file,index,observation,verifiedOn}=policy.confirmedResearch;
  const sources=JSON.parse(await readFile(file));
  if(sources.caseId!==caseId)throw Error('Pesquisa de outro caso');
  store.setContext(phone,confirmedResearchContext(sources.candidates[index],{observation,verifiedOn}));
}
if(caseId==='retomada')store.ingest({phone,manual:true,id:'pedido',text:'Pode retomar hoje o assunto do meu portfólio.'});
if(input.mensagem)store.ingest({phone,manual:true,id:caseId,text:input.mensagem});
const result=await createReviewedDraft(store,phone,{manual:true,opening:input.estagio==='primeiro contato',providerLab:lab});
await writeFile(outputPath,JSON.stringify({caseId,input,comparison:true,records,result},null,2),{flag:'wx',mode:0o600});
