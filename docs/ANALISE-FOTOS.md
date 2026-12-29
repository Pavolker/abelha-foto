# Preenchimento da ficha pela foto — estágio 2

Uma foto continua criando a ficha imediatamente no aparelho. Depois da sincronização, a API processa a imagem em segundo plano e distribui os dados visuais pela sincronização existente. O usuário pode fotografar a próxima caixa enquanto aguarda. As fichas anteriores também entram na fila, sem recadastrar fotos.

## Campos

Formato, material aparente, cores, entrada, módulos externos visíveis, cobertura, apoio, aspecto externo e inscrições legíveis. Cada sugestão tem valor, confiança qualitativa alta/média e uma evidência visual curta. Material, inscrições e contagem de módulos só são apresentados com confiança alta. Módulos exigem contagem numérica explícita; tampa, entrada e suporte não contam como módulos. Leituras parciais e marcadores como um ponto ou “sem inscrições” ficam desconhecidos. A confiança é informada pelo modelo, sem interpretação como probabilidade calibrada. Dados não identificáveis ficam nulos e a interface mostra “Não identificado”. Há resumo, qualidade da foto e limitações específicas.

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

As migrações são aditivas e não removem fichas nem fotos. Na primeira abertura do estágio 2 por conta, o cursor é reiniciado para repuxar os novos metadados das fichas antigas uma única vez, sem baixar fotos já locais. O frontend inclui `analysis.js` no cache offline; o banco IndexedDB v3 preserva as quatro fichas anteriores e armazena fotos como bytes para não reutilizar referências de Blob persistidas ao atualizar metadados.

## Verificação real

Passaram 18 testes do frontend e 23 do backend, incluindo PostgreSQL real descartável. Cobrem preservação de fotos, sincronização de metadados incrementais, concorrência entre workers, resposta atrasada, isolamento entre clientes, limite diário, migração repetida, acesso à nova tentativa e respostas incompletas/inválidas. A ficha foi conferida no navegador com resultados fictícios apenas em um servidor local de testes, fora do repositório de produção.

Na validação de 28/12/2026, a primeira chamada respondeu HTTP 429 com `credit_balance_exhausted`. A fila parou na primeira tentativa de cada ficha. Após o responsável recarregar os créditos, as quatro fotos reais foram reenviadas pelo botão do próprio aplicativo e receberam análises concluídas. As fichas e fotos continuaram com os mesmos números, de 001 a 004.

A revisão no navegador confirmou descrições de formato, cores, entrada, cobertura, apoio e aspecto externo. Também encontrou palpites de material, contagens de módulos confundidas com peças e leituras parciais. Foram acrescentados filtros conservadores no servidor e na interface, com testes de regressão; os campos ambíguos ficam “Não identificado”, sem novas chamadas para refazer os quatro resultados. O banco preserva o resultado originalmente gerado para rastreabilidade; a API e a interface aplicam esses filtros à apresentação das sugestões. Ainda são resultados de IA a conferir, sem garantia de precisão.

O modelo escolhido foi confirmado na lista de modelos disponível para a conta. Nenhuma compra, recarga ou alteração financeira foi efetuada pelo agente. A chave foi criada com autorização e guardada no arquivo local aprovado e no serviço backend Railway.

Referências: [visão](https://developers.openai.com/api/docs/guides/images-vision), [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs), [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini).


## Recuperação de fotos no Safari

Após a primeira publicação, foi observada no Safari a falha das fotos 001, 002 e 003 tanto na galeria como na ficha; as cópias do servidor continuavam disponíveis. O IndexedDB v3 preserva registros legados e grava o conteúdo das fotos como ArrayBuffer, reconstruindo um Blob novo para exibição. Leituras assíncronas dos bytes acontecem antes da transação de escrita. Atualizações da análise preservam os bytes locais.

Uma falha de carregamento dispara a recuperação autenticada da cópia do servidor. A operação substitui somente os bytes locais da foto; não cria ficha, não muda numeração, proprietário, análise ou cursor, e não faz nova chamada de IA. Requisições simultâneas da mesma foto são agrupadas, com no máximo duas tentativas por foto por abertura do app. A foto existente permanece intacta se a rede ou a validação da resposta falhar. A recuperação exige que a ficha já esteja sincronizada e pertença à conta atual. As primeiras oito miniaturas são carregadas sem lazy loading.

Os testes adicionais cobrem migração v2→v3, recuperação com preservação de metadados, atualizações repetidas, falha de rede, resposta inválida e isolamento de contas. A validação final deve incluir a galeria e a foto ampliada no Safari, inclusive após recarregar a página.


## Indicadores com escala — rubrica external-1

A ficha apresenta nove indicadores: integridade do corpo, encaixe dos módulos, condição da tampa, integridade visual do apoio, passagem da entrada, acesso imediato à entrada, cobertura de proteção, legibilidade da identificação e qualidade da fotografia. A escala é 3/Bom, 2/Regular e 1/Ruim. Estados não avaliável e não aplicável têm score nulo, com motivo; nunca são zero nem entram em média. Não há nota geral nem nota de saúde da colônia. O modelo recebe os critérios específicos de cada nível em `server/src/indicators.ts`.

Oito indicadores são avaliados pelo modelo. A nota auxiliar da fotografia é derivada da qualidade da imagem informada na análise (boa=3, limitada=2, insuficiente=1). Quando a caixa não é identificável ou a foto é insuficiente, os oito indicadores externos ficam não avaliáveis. Cada nota inclui evidência e eventual limitação; câmera, cadastro e sincronização não exigem formulário adicional.

O JSON mantém schemaVersion 1, com extensão rubricVersion 1 e indicadores, para compatibilidade com as fichas antigas. Na primeira sincronização da versão com indicadores, o cliente solicita a avaliação das fichas antigas da própria conta. O servidor usa uma marca persistente por ficha para impedir reavaliações automáticas repetidas, inclusive entre aparelhos. O endpoint autenticado `POST /api/boxes/analysis/upgrade` exige origem e proprietário e respeita os limites existentes. Fotos novas já recebem a rubrica.

A atualização da rubrica faz uma nova análise da foto e consome a API autorizada; não cria outra caixa nem refaz a fotografia. As observações anteriores permanecem disponíveis enquanto as notas são geradas e também se houver falha. A nova avaliação substitui o resultado corrente quando concluída. Uma falha não provoca uma nova solicitação automática da rubrica por outro aparelho; o botão de tentativa manual continua disponível. A fila mantém os limites diários e de tentativas.

Os testes cobrem estados nulos, rejeição de nota zero, foto insuficiente, preservação de foto/número/conta, compatibilidade com fichas antigas, atualização única no banco e preservação do resultado anterior em falha. A interface foi conferida em prévia local com dados fictícios. As quatro fotos reais receberam os nove indicadores. A revisão encontrou notas indevidas para corpo único, tampa confundida com abrigo e peças ambíguas da entrada. A API e a interface corrigem essas contradições de forma conservadora: não aplicável para encaixe de um único corpo, e não avaliável quando faltar evidência. Os resultados originais são preservados e esses ajustes não exigem novas chamadas de IA.
