# Configuração do backend Railway

`railway.ts` usa o formato atual de Infrastructure as Code do Railway. A configuração é aplicada pelo CLI, não durante o build da aplicação.

```sh
railway config plan
railway config apply
```

A partial `abelha-foto-api` controla somente o build, o healthcheck e a região da API. PostgreSQL, seu volume e o bucket são recursos provisionados no Railway e ficam fora dessa partial. O plano não deve remover nem recriar esses recursos.

As variáveis são gerenciadas no Railway (`managed: false`). Banco e bucket são conectados por referências; os segredos não devem ser colocados neste arquivo. O código-fonte GitHub é conectado separadamente na configuração do serviço.

O arquivo legado `railway.json` foi substituído antes do primeiro deploy desta API. Não há caminho legado de Config as Code definido no serviço.
