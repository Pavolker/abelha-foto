# Caixa — protótipo de cadastro por foto

Uma foto cria a ficha, com número e data automáticos. A câmera continua aberta para a próxima caixa. Nenhum formulário é exigido para cadastrar a caixa; o acesso à conta serve para sincronizar os aparelhos.

Nesta branch, o acesso opcional com Google e a sincronização estão implementados em Node.js/TypeScript + PostgreSQL + bucket privado no Railway. A infraestrutura e as credenciais Google já estão configuradas; a interface com sincronização está publicada e o login real e a sincronização de quatro fotos entre celular e computador foram conferidos. Veja [a arquitetura, a configuração e o que foi testado](docs/SINCRONIZACAO.md).

O estágio 2 acrescenta preenchimento visual da ficha em segundo plano, com campos desconhecidos preservados e confiança indicada. As quatro fotos reais já foram analisadas. A ficha agora inclui indicadores externos com notas 3/Bom, 2/Regular, 1/Ruim e estados não avaliável/não aplicável. Veja [os campos, limites e validação da análise real](docs/ANALISE-FOTOS.md).

Repositório: https://github.com/Pavolker/abelha-foto

Versão para testes no celular: https://abelha-foto.netlify.app/

## Publicação

O projeto está preparado para o Netlify: Node.js 22, comando `npm run build` e pasta de publicação `dist/`. A pasta `.netlify/` contém apenas vínculos locais e não faz parte do repositório. A instalação do TypeScript é necessária no ambiente de build, incluindo as dependências de desenvolvimento.

A primeira publicação foi realizada por upload com build no Netlify. Publicação automática por push no GitHub ainda não está vinculada; um push isolado não atualiza o site até essa integração ser configurada.

As fotos e fichas dos usuários permanecem no dispositivo. Publicar uma nova versão não envia esses dados ao GitHub ou ao Netlify.

## Abrir no computador

Com Node.js 22 ou superior instalado, abra um terminal nesta pasta. Ao baixar o código pelo GitHub, compile primeiro:

```sh
npm ci
npm run build
npm start
```

Acesse http://localhost:4173 e permita a câmera. Também é possível testar com o botão **Usar foto**, que seleciona uma imagem existente. Se estiver usando um pacote que já inclui `dist/`, basta executar `npm start`.

Não abra `index.html` por duplo clique: a câmera e o funcionamento da PWA precisam de um servidor local ou HTTPS.

## Testar no celular

Hospede o conteúdo de `dist/` em um endereço HTTPS. A configuração `netlify.toml` está incluída para um futuro deploy no Netlify; nenhum site existente é alterado por estes arquivos. Um endereço HTTP de rede local não é suficiente para habilitar a câmera na maioria dos navegadores.

Abra no Safari do iPhone ou no Chrome do Android, permita a câmera e fotografe duas caixas em sequência. Verifique se a câmera permanece pronta, se os números avançam e se as fichas continuam na galeria ao reabrir. Teste também virar a orientação da tela, sair e voltar ao app, recusar a câmera e usar pouca luz.

Para instalar, use “Adicionar à tela de início” ou “Instalar aplicativo” no navegador. É necessário abrir uma vez com conexão e aguardar “Pronto para abrir offline”. A instalação e a câmera precisam ser verificadas em aparelhos reais antes de uso definitivo.

## O que funciona

- Câmera com preferência pela lente traseira, sem microfone e sem GPS.
- Cada fotografia salva automaticamente uma ficha em IndexedDB.
- Identificadores sequenciais: Caixa 001, Caixa 002… Data significa data do cadastro, não data da instalação da colônia.
- A confirmação ocorre após a gravação terminar. Falhas de gravação mantêm a foto pendente na sessão para nova tentativa. Fechar ou recarregar a página descarta uma foto ainda não salva.
- Seleção de uma foto do dispositivo como alternativa à câmera.
- Galeria, abertura da ficha e download da foto.
- Fotos convertidas em JPEG, com lado maior de até 1.600 pixels, para reduzir espaço. Os metadados originais não são copiados.
- Exportação de backup JSON com fotos e restauração transacional. Fichas já conhecidas são ignoradas. Números livres do backup são preservados; em caso de colisão, a ficha importada recebe novo número.
- Arquivos do aplicativo disponíveis offline após preparação inicial por service worker.

## Dados e limites

Sem conta conectada, fotos e fichas ficam no navegador e dispositivo usados. Com o backend configurado e uma conta Google conectada, o app envia as novas fichas e fotos e recebe as dos outros aparelhos. As fichas anteriores à conexão são vinculadas pelo botão “Enviar fichas deste aparelho”. Limpar os dados do navegador pode apagar cópias ainda não enviadas. O app solicita armazenamento persistente após salvar, mas o navegador decide se concede. O backup exportável continua disponível.

Cada domínio, porta ou perfil do navegador tem seu próprio cache. `localhost` e `127.0.0.1`, por exemplo, são espaços distintos. Fichas já sincronizadas são recuperadas da conta ao entrar. Fichas ainda locais precisam ser vinculadas e enviadas no endereço onde foram cadastradas, ou transferidas por backup.

Limites deste protótipo: imagem de entrada até 30 MB, backup até 100 MB e 2.000 fichas por importação. Fotos não suportadas pelo navegador, como alguns arquivos HEIC, devem ser convertidas para JPG, PNG ou WebP. Não há edição, exclusão, reconhecimento visual de uma caixa já cadastrada ou prevenção de fotografar a mesma caixa duas vezes.

## Desenvolvimento

Frontend em TypeScript estrito, HTML e CSS, sem framework ou dependência de execução. O backend em `server/` usa Express, Better Auth, PostgreSQL e SDK S3. O service worker, manifesto e ícones são locais. Os testes de IndexedDB usam fake-indexeddb; os testes de API exigem um PostgreSQL de testes isolado.

```sh
npm ci
npm run check
npm run build
node --test tests/store.test.mjs
npm start
```

`src/app.ts`: câmera, fichas, galeria e backup. `src/store.ts`: gravação atômica das fotos e numeração, inclusive com mais de uma aba aberta. `public/`: interface e PWA. `scripts/`: compilação e servidor. `dist/`: versão pronta para hospedar.

## Verificação desta entrega

Compilação TypeScript concluída. Foram verificados no navegador: criação de duas fichas por seleção de imagens de teste, avanço da numeração, persistência após recarregamento, galeria, ficha individual, exportação e reimportação sem duplicatas. Com o servidor local desligado, o aplicativo foi reaberto e uma terceira ficha foi salva com sucesso. Layout revisado em 390 × 844 pixels e em janela de computador. Os testes automatizados de armazenamento passaram, incluindo gravações simultâneas e colisão de números na restauração. A captura pela câmera física e a instalação no Android/iPhone permanecem como testes de campo.

Os arquivos de distribuição começam sem dados de exemplo. As imagens sintéticas usadas na verificação não integram o aplicativo.
