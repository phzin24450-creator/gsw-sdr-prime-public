import {technicalPromise} from './claims.js';
const fold=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export function turnTask(input){
 const observation=fold(input.verifiedObservation);
 if(input.turnPurpose==='cold_outreach' && observation){
  const connection='Primeiro contato: dê contexto cedo a quem ainda não conhece a PRIME. Identifique brevemente quem escreve e, quando necessário, o que a PRIME faz. Ligue a observação verificada à decisão que interessa ao destinatário. A ordem é livre; não imponha saudação, nome próprio ou apresentação decorada. Se o registro só descreve o destino de um botão, descreva o destino. Atribua o clique a Pedro apenas quando o registro confirmar que ele o realizou.';
  if(/pode existir|desconhecid|outra rota|nao localizou|nao identificou|nao (?:foi possivel confirmar|foi confirmad[oa]) se/.test(observation))
   return {id:'verify_route',instruction:connection+' Descubra onde o interessado encontra os detalhes da oferta observada. Indique cedo por que a PRIME se interessou pelo anúncio. Limite a descrição ao registro pontual, sem sugerir que já acompanha a empresa ou avaliar a qualidade do trabalho. Faça uma pergunta sobre o caminho existente antes de oferecer um site. Não presuma ausência, exclusividade, dificuldade ou perda de clientes. contactReason registra a observação e por que ela justifica a conversa.'};
  return {id:'cold_observation',instruction:connection+' Avalie se há motivo específico para conversar. Se faltar relevância, recomende pesquisa ou encerramento.'};
 }
 const latest=fold(input.latestMessage);
 if(input.turnPurpose==='reply' && /^(?:agora |isso )?nao e prioridade[.! ]*$/.test(latest))
  return {id:'pause',recommendation:'NÃO PROPOR',instruction:'A prioridade mudou. Acolha e encerre este turno sem nova oferta, agenda ou pressão.'};
 const proposalRequest=/\b(?:me (?:manda|mande|envia|envie)|pode (?:me )?(?:enviar|mandar|preparar)|quero(?: receber)?) (?:uma |a )?proposta\b/;
 if(input.turnPurpose==='reply' && proposalRequest.test(latest) && !/\bnao\b[^.!?]{0,30}\bproposta\b/.test(latest)){
  const ongoing=input.history?.some(message=>message.direction==='outbound');
  const opening=ongoing?'Leia a última fala junto da resposta anterior de Pedro. Se o cliente apenas deu sequência ao assunto, comece pelo pedido dele. Avalie se saudar de novo e emendar uma confirmação soa como reinício de atendimento. Se o cliente voltou a cumprimentar, corresponda quando couber. Use os verbos que o cliente usaria para explicar como alguém escolhe ou reserva. Evite resumir essa ação com expressões institucionais. ':'';
  return {id:'proposal',recommendation:'AVANÇAR',instruction:opening+'O cliente pediu proposta. Compare cada ação que a proposta anuncia com o último pedido e as preferências explícitas no histórico. Propor uma página não autoriza substituir um material, mudar o canal ou assumir entrega. Só inclua essas decisões quando solicitadas. Consulte o escopo e as restrições já definidos no histórico. Na mensagem, retome só o detalhe que vale confirmar. Se o último turno apenas confirmou o combinado, basta reconhecer o próximo passo. Avance para a preparação da proposta pelo proprietário. Pergunte apenas se faltar uma definição que altere a proposta. Responda em primeira pessoa como Pedro, com uma ação concreta de preparação. Evite abrir novo levantamento de conteúdo se o pedido já permite preparar uma proposta inicial. Separe a preferência e o escopo em frases curtas. A preferência por manter a agência é requisito a considerar no escopo. Encerre ao confirmar a preparação. Acrescentar uma segunda promessa de envio ou retorno exige autorização específica do proprietário. A nota deve distinguir o que basta para preparar uma proposta inicial do que ainda precisa ser confirmado para fechar o escopo. Se o serviço e o objetivo já permitem estimar uma proposta inicial, avance sem pergunta. Trate manter o fornecedor como preferência declarada. Autonomia, atribuições e compatibilidade exigem confirmação própria. Confirme a preparação uma vez, sem repetir a justificativa de venda, usando o vocabulário do cliente. Só discuta canal de entrega quando o cliente levantar o assunto. O pedido já encerrou a comparação: deixe de fora a tentativa de convencer o cliente a mudar a rotina. Ao terminar, releia: se a primeira frase já confirmou a preparação e o escopo, encerre ali. Evite uma segunda confirmação de que vai organizar detalhes ou voltar a falar.'};
 }
 if(input.turnPurpose==='reply' && /\b(?:meu|nosso) (?:catalogo|site) ja (?:mostra|traz|apresenta|tem)\b/.test(latest) &&
    /\bprecos?\b/.test(latest) && /\bcomo (?:encomendar|comprar|pedir)\b/.test(latest) &&
    !/\b(?:nao|mas|porem|falta|preciso|quero|gostaria)\b|\?/.test(latest))
  return {id:'existing_route',recommendation:'NÃO PROPOR',instruction:'Reconheça o que o canal atual já oferece para a decisão descrita. Se ele já permite consultar a oferta e encomendar, recomende usá-lo. Não invente outro objetivo para justificar venda. action=draft permite responder mesmo ao recomendar NÃO PROPOR.'};
 if(input.turnPurpose==='reply' && /\blink\b/.test(latest)){
  if(/(?:ja explica tudo|(?:reune|traz|apresenta) todas as informacoes)/.test(latest) && /permite (?:fazer )?a inscricao/.test(latest) && !/\b(?:nao|mas|porem)\b/.test(latest))
   return {id:'existing_route',recommendation:'NÃO PROPOR',instruction:'O cliente confirmou apresentação e inscrição suficientes. Recomende diretamente usar o link para esta turma. Evite concluir que toda a divulgação está resolvida ou que há resultado de conversão confirmado. Responda que pode usar o caminho existente. Não ofereça outra página nem reabra a investigação. Uma resposta útil ainda é draft mesmo com recomendação NÃO PROPOR.'};
  if(/(?:direto|diretamente) (?:para |ao |pro )(?:o )?formulario/.test(latest) && /nao (?:encontra|apresenta|mostra|tem)/.test(latest))
   return {id:'presentation_gap',recommendation:'AVANÇAR',instruction:'O cliente descreveu uma lacuna antes do formulário. Explique como apresentar a oferta antes da inscrição. Preserve o formulário e as preferências no histórico. Diga diretamente o que o interessado poderia ler antes de abrir a inscrição. Use frases curtas, uma ideia por frase. Evite listar itens específicos que o cliente não mencionou ou repetir a oferta numa pergunta de aceite. Use as informações fornecidas sobre a turma. Trate apresentação antes da inscrição como função possível. Conteúdo, hospedagem e integração dependem de confirmação. Não volte a perguntar o que o link contém.'};
 }
 if(input.turnPurpose==='reply' && /agencia|fornecedor/.test(latest) &&
    /nao quero|manter/.test(latest) && /landing page/.test(latest) &&
    /faz sentido|faria sentido|vale a pena/.test(latest)){
  return {id:'respect_supplier',instruction:'Responda à pergunta sobre a utilidade da landing page. Responda diretamente, sem empatia de roteiro. Enquanto a função atual do link for desconhecida, investigue antes de recomendar a compra. Use somente os elementos informados. Descreva uma utilidade possível, sem tratar falta de espaço, foco ou conteúdo como a única razão para criar uma página. Explique em que condição a página acrescentaria algo e quando o caminho atual já seria suficiente. Ao comparar com um link existente, registre em unknowns o que falta saber do conteúdo dele se isso ainda não foi informado no histórico. O cliente pode já ter uma rota suficiente. Respeite a escolha do fornecedor. Não presuma problemas, integração, resultados nem ausência de mudanças técnicas.'};
 }
 if(/agencia|fornecedor/.test(latest)&&/nao quero|receio|nao vou|manter/.test(latest))return {id:'respect_supplier',instruction:'TAREFA DESTE TURNO: reconhecer a preferência por manter o fornecedor. Não vender independência, projeto isolado ou ausência de alterações. NÃO diga que o site pode ficar como está, nem sem precisar alterar: a viabilidade técnica é desconhecida. Não descreva arquitetura ou como a página funcionaria; responda apenas à preferência de fornecedor. Neste momento responda à preocupação com o fornecedor, não faça uma nova oferta. A decisão sobre formato fica em aberto. Reconheça em linguagem simples que o cliente quer manter a agência; use o objetivo específico já declarado no histórico, sem inventar outro. Proponha um próximo passo reversível sob decisão do cliente: perguntar se ele prefere avaliar a ideia junto com a agência antes de definir o formato. Não diga que já haverá integração nem contate terceiros. Não peça aceite da construção nem prometa preservar tecnicamente a estrutura. No máximo uma pergunta concreta, se ainda não respondida. Não termine apenas com manter o tema em aberto, alinhamento necessário ou gestão vigente: isso não ajuda o cliente a decidir. Comece direto pelo conteúdo; não use Entendo perfeitamente/Compreendo perfeitamente, elogio ou empatia roteirizada.'};
 if(input.turnPurpose==='reply' && /como seria|como funciona|explique|pode explicar/.test(latest))return {id:'explain',instruction:'TAREFA DESTE TURNO: responder à explicação pedida usando somente conteúdo confirmado. Explique a função concreta ligada ao objetivo declarado. Use os materiais e destinos realmente informados no histórico. Não presuma que há curso, programa, formulário ou link. Não precisa terminar com pergunta genérica.'};
 if(input.turnPurpose==='reply' && /\b(?:pagina|site)\b/.test(latest) &&
    /\b(?:faz sentido|faria sentido|vale a pena)\b/.test(latest) &&
    /\b(?:pdf|catalogo|link|formulario)\b/.test(latest)){
  const publicMaterial=/\b(?:link publico|publicad[oa] no perfil|disponivel publicamente)\b/.test(latest);
  const accessibleBefore=/\bantes (?:do (?:primeiro )?contato|de (?:falar|chamar|conversar))\b/.test(latest);
  if(publicMaterial && accessibleBefore && !/\b(?:nao|nem|mas|porem|falta|preciso|dificuldade|gostaria de|quero)\b/.test(latest))
   return {id:'existing_route',recommendation:'NÃO PROPOR',instruction:'O material já pode ser consultado antes do contato. Responda à comparação pelo objetivo declarado. Se não há uma lacuna adicional, recomende manter o material. Não volte a perguntar sobre publicar ou disponibilizar o link. action=draft para responder à pergunta, service=none. Não atribua efeitos ao público.'};
  const alreadyTalking=input.history?.some(m=>m.direction==='outbound');
  const continuity=alreadyTalking?'A conversa já começou. Entre direto na recomendação, sem se reapresentar. ':'';
  return {id:'compare_route',instruction:continuity+'Explique uma vez quando o material atual já atende. Comece pela recomendação para a rotina que o cliente descreveu. Dê ao material atual o mesmo teste de acesso que à página: ambos podem ser enviados na conversa e ambos podem ser divulgados por link. Se o material já atende, diga que vale mantê-lo. Para justificar uma página, descreva o que ela poderia reunir ou permitir fazer naquele lugar e em que situação isso interessaria ao cliente. Não presuma que divulgar um link exige criar uma página. Na resposta e nas notas, mencione pelo nome somente os canais informados. Para exemplificar outro acesso, basta dizer onde alguém encontraria o material, como um link publicado antes da conversa. Não é preciso nomear uma plataforma, listar canais ou prever como o visitante chegará à reserva. Explique cada diferença uma única vez. Depois do exemplo concreto, dispense a frase que apenas repete que a página seria uma boa alternativa. Baseie a recomendação no lugar onde a pessoa encontraria a oferta. Se o contato ainda recebe tudo na mesma conversa, trocar o formato por si só não muda esse acesso. Apresente um uso concreto e condicional para a página fora dessa conversa, sem presumir canal existente, leitura, falta de tempo ou explicações repetidas. Descreva o material disponível, sem prever o que o visitante vai ler, entender ou saber. Responda em poucas frases com o critério para manter o material e uma condição concreta para considerar a página. Use o vocabulário do cliente. Pare após dar o critério de decisão; se fizer uma pergunta, investigue se o cliente quer disponibilizar o material antes do contato. A origem das indicações não responde a essa dúvida.'};
 }
 return {id:'contextual',instruction:'Responda ao último turno respeitando fatos, lacunas, recusas e estágio.'};
}
export function taskIssues(task,text,unknowns){
 const t=fold(text),issues=[];
 if(/(?:nota interna|recomendacao para (?:o operador|pedro))\s*:/.test(t))issues.push('private_note_in_copy');
 if(task?.id==='compare_route'){
  // Contrastar enviar um arquivo com poder enviar um link não estabelece outro acesso.
  const replacement=/\b(?:em vez de|ao inves de|no lugar de) (?:voce |voces )?(?:ter que |precisar )?(?:enviar|mandar|compartilhar)\b[^.!?]{0,65}\b(?:pdf|arquivo|catalogo)\b/;
  const manualLink=/\b(?:passa|manda|envia|compartilha) (?:esse |este |um |o )?link\b|\blink\b[^.!?]{0,50}\b(?:enviar|mandar|compartilhar)\b/;
  if(t.split(/[.!?]/).some(sentence=>replacement.test(sentence) && manualLink.test(sentence) &&
     !/\b(?:publicar|divulgar|publicado|divulgado|perfil|bio|anuncio|vitrine)\b/.test(sentence)))
   issues.push('same_delivery_presented_as_advantage');
 }
 if(task?.id==='existing_route' && /(?:vamos|quer|posso) (?:criar|montar|preparar) (?:outra |uma )?(?:landing page|pagina|proposta)/.test(t))issues.push('premature_offer');
 if(task?.id==='verify_route'&&/consider\w*|avali\w*.{0,70}(?:possibilidade|ter um|site proprio)|interesse.{0,40}(?:site|pagina)|faz sentido.{0,50}(?:site|pagina)/.test(t))issues.push('premature_offer');
 if(['respect_supplier','presentation_gap','proposal'].includes(task?.id)&&technicalPromise(text))issues.push('unverified_supplier_compatibility');
 if(task?.id==='respect_supplier'&&/gestao vigente|premissa clara|manteremos.{0,50}ponto em aberto/.test(t))issues.push('bureaucratic_supplier_reply');
 if(task?.id==='respect_supplier' && /(?:so|somente|apenas) (?:acrescentaria(?: valor)?|seria util|faria sentido) se/.test(t))issues.push('exclusive_value_condition');
 // The candidate itself treats the existing route's content as unresolved.
 if (task?.id==='respect_supplier' && Array.isArray(unknowns) && unknowns.length===0 &&
     /\bse (?:o |esse |este )?link[^.!?]{0,70}\b(?:centraliza|reune|explica|apresenta|contem)\b/.test(t)) {
  issues.push('missing_decision_unknown');
 }
 return issues;
}
