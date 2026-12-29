# Sincronização entre celular e computador

## Arquitetura escolhida

O app continua em TypeScript/PWA no Netlify, no endereço https://abelha-foto.netlify.app. O backend é Node.js + TypeScript + Express no Railway, com autenticação Google implementada pela biblioteca Better Auth.

Um PostgreSQL compartilhado guarda contas, sessões e fichas. Cada cliente tem sua chave `client_id`; todas as consultas e operações de fotos exigem a sessão correspondente. Um bucket privado compatível com S3 guarda as imagens. Não é necessário criar um banco nem um bucket por cliente. Podemos considerar infraestrutura dedicada futuramente se um contrato ou volume de uso justificar.

O PostgreSQL é acessado pelo backend na rede privada do Railway. O navegador não recebe credenciais de banco ou bucket. As fotos são entregues por uma rota autenticada do backend; não são publicadas como arquivos abertos.

## Experiência

1. O usuário entra com Google uma vez em cada aparelho.
2. A foto é salva imediatamente em IndexedDB, como na primeira versão.
3. O app envia as fichas pendentes enquanto está aberto e conectado.
4. O computador recebe as novas fichas ao abrir, recuperar foco ou a cada 20 segundos enquanto a página estiver ativa.
5. Quando não há internet, o app continua fotografando. O envio é retomado quando o app estiver aberto com conexão.

O botão Conta informa se há envio pendente ou se as fichas estão sincronizadas. A confirmação de uma ficha na conta ocorre somente depois de o backend salvar a imagem e confirmar a transação no banco. As quatro fichas anteriores são migradas localmente sem trocar suas fotos ou identificadores UUID. Após entrar, o usuário pode tocar em “Enviar fichas deste aparelho” para vinculá-las à conta.

Cada conta tem seu próprio espaço no cache local. Sair da conta esconde suas fichas da galeria e preserva as cópias. Entrar em outra conta não envia as fotos da anterior. O servidor também compara a conta esperada pelo aparelho à conta da sessão para interromper envios de abas antigas quando a sessão muda.

Os números exibidos antes da sincronização são provisórios: duas pessoas ou aparelhos podem produzir “Caixa 005” ao mesmo tempo. O backend resolve a colisão sem perder fotos, usando UUID como identidade da ficha. Uma repetição do mesmo envio não cria outra ficha.

## Estado desta implementação

Código e testes estão na branch `feat/sincronizacao-google`. A interface com sincronização foi publicada no Netlify; o login real e a recepção de quatro fichas do celular no computador foram conferidos. O backend, o PostgreSQL e o bucket privado já foram provisionados no [projeto Railway abelha-foto](https://railway.com/project/841d30ea-6253-4806-b161-39f1b7740287). A API está online em https://abelha-foto-api-production.up.railway.app, ligada à branch da sincronização no GitHub. O projeto Google Cloud `abelha-foto` e o cliente OAuth web já foram criados, com origem e callback do domínio Netlify. As credenciais foram configuradas diretamente nas variáveis do serviço Railway. O aplicativo Google permanece no modo de teste, com a conta do responsável incluída na lista de usuários de teste.

Verificação da infraestrutura em 28/12/2026: `/api/health` retornou 200 com `ok: true`, confirmando acesso ao PostgreSQL. `/api/boxes` sem sessão retornou 401. O bucket passou em gravação e leitura reais com uma imagem sintética de 1 pixel, removida depois do teste. As credenciais do banco e do bucket chegam à API por referências Railway; o segredo de sessão foi gerado diretamente no serviço. `/api/config` passou a informar `syncAvailable: true` após configurar as credenciais Google.

O PostgreSQL usa volume persistente de 5 GB. O workspace atual é Hobby; a tentativa de habilitar backup diário foi recusada pelo Railway, que exige Pro para backups e agendamentos nativos. O backup automático do banco permanece pendente; não foi feita alteração de plano. O bucket também precisa de uma política de cópia independente antes do uso definitivo.

Validados localmente: compilação de frontend/backend, migração das quatro fichas v1, envio idempotente após resposta perdida, repetição de página após falha de download, colisão de números, isolamento entre clientes e falha do bucket. O backend foi testado contra um PostgreSQL 15 local descartável. No navegador, uma imagem enviada por um ambiente apareceu em outro com armazenamento local separado; sair da conta ocultou as fichas. Esse teste usou uma identidade fictícia injetada apenas no servidor de testes, fora do repositório. O código de produção usa Better Auth e exige uma sessão real.

O início do fluxo Google foi testado com credenciais fictícias: retorno correto, cookie HttpOnly e apenas `openid`, `email`, `profile`. O armazenamento S3 real já foi verificado no bucket provisionado. O retorno real do Google foi validado: a conta do responsável recebeu no computador as quatro fotos cadastradas no celular, com estado “Suas fichas estão sincronizadas”.

## Criar os serviços no Railway

1. Conectar a integração Railway ou renovar a sessão do CLI.
2. Criar um projeto `abelha-foto` e adicionar PostgreSQL pelo template oficial do Railway.
3. Criar um bucket privado no mesmo projeto.
4. Criar o serviço da API a partir de `Pavolker/abelha-foto`, inicialmente na branch de sincronização. Manter a raiz do repositório como contexto de build. `.railway/railway.ts` configura `server/Dockerfile` e o healthcheck; aplicar com `railway config plan` e `railway config apply`. O formato legado `railway.json` foi substituído pelo IaC atual do Railway.
5. No serviço da API, referenciar `DATABASE_URL` do PostgreSQL, mantendo o banco privado. Adicionar as variáveis de `server/.env.example`, usando referências às credenciais do bucket. Não colocar segredos no GitHub ou no frontend.
6. Definir `APP_ORIGIN=https://abelha-foto.netlify.app`, gerar `BETTER_AUTH_SECRET` com pelo menos 32 caracteres aleatórios e configurar as credenciais Google abaixo.
7. Publicar a API e gerar um domínio HTTPS. O healthcheck `/api/health` verifica a conexão com o banco. As migrações são aplicadas no início com trava de PostgreSQL para serializar inicializações.
8. Ativar e verificar backups do PostgreSQL conforme o plano. O backup do volume do banco não inclui as imagens do bucket; planejar uma cópia independente delas e testar a recuperação.

## Configurar o login Google

No [Google Cloud Console](https://console.cloud.google.com/), criar um projeto para o Abelha Foto. Na área de autenticação Google, configurar o nome **Abelha Foto**, o contato do responsável e o público externo. Se o app ficar em teste, cadastrar as contas que participarão do piloto como usuários de teste.

Criar um cliente OAuth do tipo **Aplicativo da Web** com:

| Campo | Valor |
|---|---|
| Nome sugerido | Abelha Foto Web |
| Origem JavaScript | `https://abelha-foto.netlify.app` |
| URI de redirecionamento | `https://abelha-foto.netlify.app/api/auth/callback/google` |
| Dados de acesso | Somente `openid`, `email` e `profile` |

Guardar o Client ID e o Client Secret nas variáveis `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` do serviço da API no Railway. Não enviar o Client Secret pelo chat nem incluí-lo em arquivos versionados. O provedor pode pedir informações adicionais de identidade ou publicação do app; completar a configuração na conta do proprietário.

Referências: [Google — OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect), [Better Auth — Google](https://better-auth.com/docs/authentication/google).

## Ligar o frontend à API

O build sempre gera `dist/_redirects` com o encaminhamento de `/api/*` para a API Railway provisionada. Isso mantém a rota nas publicações por upload que não processam os redirecionamentos do `netlify.toml`. Para usar outro backend em um ambiente separado, definir `API_ORIGIN` no build, somente a origem, sem caminho. O arquivo gerado contém:

```text
/api/* https://DOMINIO-DA-API.up.railway.app/api/:splat 200!
```

Essa configuração mantém o login, as sessões e as fotos sob a mesma origem do app, evitando depender de cookies de terceiros no celular. A API usa `Cache-Control: private, no-store`, e o service worker não intercepta `/api/`.

Só promover a nova versão depois de verificar o Google e o proxy no endereço definitivo. Manter esse endereço também preserva o acesso ao banco IndexedDB onde estão as quatro fotos do celular. Uma URL de preview possui outro armazenamento local.

## Validação final antes da publicação

- Entrar com a mesma conta Google no celular e no computador e concluir o retorno real.
- Vincular as quatro fichas existentes e conferir as quatro fotos no computador.
- Fotografar uma caixa nova e confirmar o recebimento no outro aparelho.
- Capturar sem conexão, reabrir conectado e verificar o envio.
- Entrar com outra conta e verificar que não vê as fichas anteriores.
- Confirmar que acesso à foto sem sessão é recusado.
- Repetir um envio após interromper a rede e verificar que a ficha não foi duplicada.

## Comandos de desenvolvimento

```sh
npm ci
npm test
npm ci --prefix server
npm --prefix server run check
npm --prefix server run build
# Usar somente um banco de testes isolado: os testes criam e removem seu schema.
TEST_DATABASE_URL=postgresql://USUARIO@localhost:5432/BANCO_DE_TESTES node --test server/tests/api.test.mjs
```

As credenciais do backend são carregadas do ambiente. O `npm start` na raiz serve apenas a PWA compilada; não cria serviços cloud nem ativa o login sem o proxy configurado.

Referências Railway: [PostgreSQL](https://docs.railway.com/databases/postgresql), [buckets privados](https://docs.railway.com/storage-buckets), [backups](https://docs.railway.com/volumes/backups).
