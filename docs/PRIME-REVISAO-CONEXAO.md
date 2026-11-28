# PRIME | Revisão comercial do Copiloto
28 de novembro de 2026 · Branch work/prime-turno-comercial

**Decisão.** A reprovação comercial do último teste real continua válida. A nova versão intercepta o erro registrado e melhora duas instruções que podiam levar o vendedor a responder fora do estágio ou do nicho. A nova geração ainda precisa de avaliação humana.

## Evidência e diagnóstico

No commit 081ae7dc622b01071407cf1b8f733d0fa1734f72, o modelo gemini-3.1-flash-lite recebeu a conversa fictícia da Rota Lumen no estilo Consultivo. Na geração, o planejamento deixou unknowns vazio e a mensagem atribuiu à agência a gestão da presença da escola. O cliente informou que queria manter a agência. Não descreveu seu trabalho. Na revisão, a unidade u6 reuniu a existência da agência, uma responsabilidade atribuída a ela e a utilidade proposta para a página. O texto da fonte policy:functions cobria apenas a última parte. O servidor aceitou a citação literal e o domínio escolhido pelo próprio revisor para toda a frase. A revisão também aceitou uma suposta distração no site e uma única condição para a página ter valor.

[Execução real anterior](https://github.com/phzin24450-creator/gsw-sdr-prime-public/actions/runs/46169926035) · [Geração e parecer integrais](../test/fixtures/rota-lumen-real.json)

## Mudanças e alcance

A partir de 018d3cf, a revisão pede uma avaliação independente para cada compromisso da frase. A checagem local identifica atribuições de trabalho ao fornecedor nas construções cobertas, exige apoio específico e aponta o trecho a reparar. A auditoria registra a base da alegação e distingue declaração do cliente, fato sustentado, inferência, hipótese, lacuna e conteúdo sem apoio. A política de apresentação de uma página não prova a atividade de terceiros. No caso da Rota Lumen, também há regressões para distrações não relatadas, conclusão exclusiva sobre valor e lista de lacunas vazia quando a própria mensagem condiciona a recomendação ao conteúdo do link.

O planejamento orienta a conectar a utilidade do serviço ao objetivo declarado e consultar o histórico antes de perguntar. Nesta revisão adicional, um pedido explícito de proposta tem prioridade sobre a simples menção a manter a agência. O escopo e as restrições continuam valendo. A instrução de explicar um serviço também deixou de pressupor que o cliente tem um programa e um link. Essa premissa indevida partia do próprio aplicativo e podia aparecer mesmo em outro nicho.

## Antes e depois

**Original integral, Gemini real**
 
> Entendido. Como você já tem um site e uma agência que gerencia sua presença, a landing page funcionaria apenas como um complemento focado na divulgação deste intensivo específico. Ela seria útil se você quiser isolar as informações da turma e o link de inscrição em uma página dedicada, evitando distrações do site principal durante a campanha. Se o link de inscrição atual já centraliza as informações necessárias e cumpre bem esse papel na sua estratégia, ele pode ser suficiente. A landing page só acrescentaria valor se você sentir que o site atual dificulta o foco na conversão para esse curso específico.

**Exemplo de reparo usado no teste simulado**

> Uma página da turma poderia reunir os detalhes do intensivo e levar ao link de inscrição que vocês já usam. Se o link já explica a turma antes da inscrição, ele pode bastar. O que aparece hoje quando alguém abre esse link?

## Ideias para o proprietário avaliar

Estes exemplos editoriais usam situações fictícias e ilustram decisões diferentes. Não foram inseridos como respostas prontas.

- **Contato frio.** Supondo que Pedro verificou e registrou uma publicação com fotos de mesas sob medida e convite para pedir o catálogo: “Oi, sou o Pedro, da PRIME. Vi as mesas sob medida que vocês mostraram na publicação do catálogo. Trabalho com sites e queria entender uma coisa: quando alguém pede para ver os outros modelos, o que vocês costumam enviar?” A resposta revela se já existe uma forma adequada de apresentar as peças.
- **No telefone.** Para a mesma observação: “Aqui é o Pedro, da PRIME. Eu trabalho com sites e liguei por causa da publicação das mesas sob medida. Posso te perguntar como vocês mostram os outros modelos para quem se interessa?” Faça uma pausa. Se a pessoa não quiser conversar, encerre.
- **Se o link da escola já resolve.** Depois de o cliente confirmar que a página atual apresenta a turma e permite inscrição: “Nesse caso, eu divulgaria o link que vocês já têm. Pelo que você descreveu, ele já apresenta a turma e recebe a inscrição.” Essa é uma decisão comercial válida.
- **Se o link abre direto no formulário.** Depois dessa confirmação: “Aí vejo uma função para a página: apresentar o intensivo para quem ainda está decidindo e deixar o formulário que vocês já usam como próximo passo.” A confirmação muda a recomendação.
- **Quando já pediram proposta.** Para o escopo confirmado de página da turma com direcionamento ao formulário existente: “Vou preparar a proposta para a página do intensivo com o encaminhamento para o formulário atual. Nela eu detalho o que entra no trabalho e o investimento.” O compromisso cabe ao proprietário antes de enviar o rascunho.

## Testes e limitações

230 testes locais passaram, zero falhas e zero ignorados. As regras locais detectam as premissas cobertas e o estágio. O transporte simulado exercita rejeição do candidato, reparo e persistência como rascunho pendente de revisão. O replay usa respostas reais anteriores, incluindo o parecer que originalmente aprovou u6. A suíte preserva casos de Ipê Madeira (elogio, familiaridade e exclusividade), Bruma Cerâmica (ausência global e abordagem prematura), Vértice Escola (rota equivalente e timeout), Rumo Idiomas (efeito não garantido) e Trilha Viva (compatibilidade não verificada). Há controles de preço, histórico, recusa, opt-out e modo Humano. As duas novas regressões verificam o planejamento de proposta e explicação fora do nicho de idiomas.

A evidência é mais forte para segurança factual e confiabilidade do fluxo. A conexão, a descoberta e o avanço têm critérios de planejamento e exemplos testados. Naturalidade, diferenciação entre empresas e poder de negociação ainda precisam ser julgados sobre mensagens que o modelo produza espontaneamente. Expressões locais podem perder paráfrases e bloquear formulações válidas. A classificação semântica continua falível. Novas chamadas reais nesta missão: zero.

## Arquivos e validação seguinte

As mudanças acumuladas desde a base estão em src/advisor.js, src/claims.js, src/commercial.js, src/turn-task.js, test/fixtures/rota-lumen-real.json e test/rota-lumen-review.test.js, além deste relatório. As alterações desta última revisão concentram-se em turn-task.js, seu teste e este documento.

Mediante autorização específica, fixar o commit final desta branch e testar apenas a Rota Lumen no ambiente protegido, em conversa estabelecida, com até quatro chamadas para geração, revisão e eventual reparo. Preservar primeira resposta, pareceres, rascunho final e latências. O proprietário avalia se a mensagem ajuda a decidir o que fazer com a próxima turma e se cada afirmação se sustenta. Uma aprovação nesse caso não mede diferenciação entre nichos.
