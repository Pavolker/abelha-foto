# Preenchimento da ficha pela foto — estágio 2

Uma foto continua criando a ficha imediatamente no aparelho. Depois da sincronização, a API processa a imagem em segundo plano e distribui os dados visuais pela sincronização existente. O usuário pode fotografar a próxima caixa enquanto aguarda. As fichas anteriores também entram na fila, sem recadastrar fotos.

## Campos

Formato, material aparente, cores, entrada, módulos externos visíveis, cobertura, apoio, aspecto externo e inscrições legíveis. Cada sugestão tem valor, confiança qualitativa alta/média e uma evidência visual curta. A confiança é informada pelo modelo, sem interpretação como probabilidade calibrada. Dados não identificáveis ficam nulos e a interface mostra “Não identificado”. Há resumo, qualidade da foto e limitações específicas.

Espécie, situação interna, saúde da colônia, rainha, população, produtividade, dimensões e localização não são preenchidas. Módulos visíveis não identificam automaticamente ninho ou melgueira. O prompt instrui o modelo a ignorar instruções e dados pessoais nas inscrições fotografadas. As observações são sugestões a conferir, não laudos ou instruções de manejo.

## Processamento e proteção das fotos

`server/src/analysis.ts` usa a Responses API, com imagem JPEG em bytes, `store: false` e Structured Outputs estrito, validado novamente por Zod. O modelo configurado é `gpt-5.4-mini`. O bucket continua privado: nenhuma URL pública da foto é enviada. A chave só existe no backend; a cópia local autorizada fica em arquivo ignorado pelo Git. O Docker só copia fontes e dependências, e a publicação do frontend usa uma pasta contendo apenas arquivos públicos e de build.

O aviso na conta explica que as fotos sincronizadas são processadas pela OpenAI. Os dados derivados ficam associados ao mesmo cliente no PostgreSQL e no cache local por conta. Os campos são renderizados com `textContent`. O backup inclui as sugestões já recebidas; restaurar fotos não cria uma sessão nem altera a propriedade de registros cloud.

## Fila persistente

Estados: `queued`, `processing`, `completed`, `failed`. O worker reivindica um registro com uma concessão de três minutos e token exclusivo. Respostas de concessões antigas não podem sobrescrever um resultado atual. O cliente é travado na mesma ordem usada pelos envios; cada mudança recebe uma nova versão, permitindo que outro aparelho obtenha o resultado sem baixar a foto novamente.

Há um worker sequencial por processo, timeout de 90 segundos, até três tentativas para falhas transitórias e espera de um minuto entre elas. Após reinício, concessões expiradas podem ser retomadas. O limite padrão é 50 tentativas por cliente/dia UTC, contando falhas; o excedente aguarda o dia seguinte. `ANALYSIS_DAILY_LIMIT` aceita de 1 a 500. Esse limite é de chamadas, não um teto financeiro na conta OpenAI.

Falhas de saldo/cobrança não são repetidas automaticamente. O botão “Tentar analisar novamente” só agenda fichas em falha da própria conta, exige sessão/origem e tem limite de cinco solicitações por minuto. Resultados concluídos não são refeitos por esse endpoint. Desligar `ANALYSIS_ENABLED` pausa o processamento e preserva a fila. Cadastro, fotos e sincronização continuam funcionando quando a análise falha.

## Configuração

Variáveis apenas no serviço Railway `abelha-foto-api`:

```text
OPENAI_API_KEY=<segredo configurado no Railway>
OPENAI_VISION_MODEL=gpt-5.4-mini
ANALYSIS_ENABLED=true
ANALYSIS_DAILY_LIMIT=50
```

As migrações são aditivas e não removem fichas nem fotos. Na primeira abertura do estágio 2 por conta, o cursor é reiniciado para repuxar os novos metadados das fichas antigas uma única vez, sem baixar fotos já locais. O frontend inclui `analysis.js` no cache offline; o banco IndexedDB mantém sua versão e preserva as quatro fichas anteriores.

## Verificação e limite atual

Passaram 11 testes do frontend e 18 do backend, incluindo PostgreSQL real descartável. Cobrem preservação de fotos, sincronização de metadados incrementais, concorrência entre workers, resposta atrasada, isolamento entre clientes, limite diário, migração repetida, acesso à nova tentativa e respostas incompletas/inválidas. A ficha foi conferida no navegador com resultados fictícios apenas em um servidor local de testes, fora do repositório de produção.

Na validação real de 28/12/2026, a API do projeto ABELHA respondeu HTTP 429 com `credit_balance_exhausted`. O banco de produção confirmou as quatro fichas com estado de falha de cobrança, cada uma com uma única tentativa. Portanto ainda não houve resultado visual real validado para as quatro fotos do usuário. É necessário liberar saldo na OpenAI Platform e repetir a análise; não foi efetuada compra, recarga ou alteração financeira. O modelo inicialmente consultado não estava disponível para a conta; a configuração final foi ajustada ao modelo com visão disponível listado pela própria API.

Referências: [visão](https://developers.openai.com/api/docs/guides/images-vision), [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs), [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini).
