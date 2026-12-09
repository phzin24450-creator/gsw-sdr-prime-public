# Laboratório multimodelo PRIME

O caminho normal da aplicação permanece Gemini. O laboratório usa createReviewedDraft, o histórico em memória, o mesmo planejador e a auditoria de alegações. A interface atual continua sem seleção de modelo. A seleção no laboratório é feita por arquivo local de configuração, sem segredos nele.

## Rodar um caso fictício

1. Confirme a permissão de uso, o endpoint, a cota gratuita disponível e o modelo exato. Configure somente a credencial dedicada ao teste fora do arquivo. Bloqueie cobrança no provedor. A declaração freeConfirmed na configuração não consulta saldo nem substitui esse limite.
2. Copie o exemplo abaixo. Defina enabled e freeConfirmed como true somente para as rotas conferidas. Um teste pode usar rotas diferentes na geração e revisão. Neste exemplo, o modelo é o mesmo.
3. Execute node scripts/prime-provider-lab.mjs config.json vertice resultado.json. O arquivo de saída deve ser novo. Somente casos de cenarios.json são aceitos. O gabarito não entra no prompt.
4. Para comparar, repita com o mesmo caso e o segundo arquivo de configuração. Não altere o contexto confirmado entre as execuções. Cada comando admite no máximo uma geração e uma revisão em modo comparativo. Preserve as duas saídas mesmo se uma falhar.

~~~json
{
  "generation": "glm",
  "semantic_review": "glm",
  "routes": [
    {"id":"glm","provider":"zai","model":"glm-4.7-flash","enabled":false,
     "freeConfirmed":false,"stages":["generation","semantic_review"]}
  ]
}
~~~

Provedores de texto aceitos: gemini, zai, nvidia, cloudflare, openrouter e kilo. Cloudflare requer accountId; OpenRouter requer executor fixo, usado para restringir o backend. Kilo requer modelo nominal. Se o gateway omitir o executor final, a telemetria deixa o campo nulo. Excluir esse resultado de comparações que exigem comprovar o backend. Custo desconhecido também fica nulo. Os prints continuam exclusivamente no fluxo visual existente.

Para escolha automática experimental, usar auto no papel desejado e fornecer evidence por papel na rota, com run, score e criticalErrors. A pontuação é fornecida pelo avaliador com referência a uma execução. A aplicação não certifica esses registros. Não há classificação pré-preenchida. A estratégia comercial é inferida do turno; strategy opcional permite indicar um dos valores do schema como preferência, sujeita ao estágio e à auditoria.

Para pesquisar, executar node scripts/prime-provider-lab.mjs --research vertice fontes.json em ambiente com PARALLEL_API_KEY autorizada. A pesquisa usa somente o nome da empresa fictícia; coincidência de nome com empresa real não valida identidade. Para testes inteiramente sintéticos, usar o transporte simulado. O operador deve examinar a página e sua identidade. Para usar a observação, fornecer confirmedResearch no arquivo de configuração com file, index, observation e verifiedOn. O texto do operador entra no registro público existente com a URL da fonte. Não confirmar inferências de dor, intenção ou exclusividade. Em caso de identidade ambígua, manter desconhecido.

A execução comparativa desliga reparo e fallback. A biblioteca permite fallback configurado por etapa fora do comparativo, apenas após 502/503/504. Cada tentativa entra na telemetria. Não há tarefa agendada, alteração do banco ou envio. Não conectar o laboratório a dados operacionais sem aprovar os termos e o tratamento de dados.
