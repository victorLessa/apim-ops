# Publicação APIOps para Azure APIM

## Premissas

- `apim-artifacts/` é a fonte da verdade. A extração manual atualiza essa pasta.
- A configuração é publicada primeiro em DES e, em push para `main`, depois em PRD. O Environment `prd` deve exigir aprovação.
- O fluxo usa OIDC com `azure/login` e a release oficial fixa APIOps Publisher v7.0.4.
- As configurações por ambiente sobrescrevem propriedades de APIM; os nomes de recursos permanecem alinhados aos artefatos.

## Pré-requisitos

1. Criar os GitHub Environments `des` e `prd`. Configurar required reviewers em `prd`.
2. Em cada Environment, cadastrar como **Variables**: `AZURE_SUBSCRIPTION_ID`, `AZURE_RESOURCE_GROUP_NAME`, `API_MANAGEMENT_SERVICE_NAME`, `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `BACKEND_AF_APIM_APP_NAME`, `BACKEND_AF_APIM_URL`, `BACKEND_AZURE_FOUNDRY_URL`, `BACKEND_GOOGLE_OPENAI_URL` e `APPLICATION_INSIGHTS_COMPONENT_NAME`.
3. Configurar a federação OIDC do GitHub no Microsoft Entra ID e conceder à identidade permissões de publicação nos APIMs DES e PRD. O fluxo usa Azure CLI authentication do `azure/login` por meio do `DefaultAzureCredential` do Publisher.
4. Preencher as Variables separadamente em `des` e `prd`. `API_MANAGEMENT_GATEWAY_BASE_URL` é derivada de `API_MANAGEMENT_SERVICE_NAME` durante o workflow.

## Propriedades por ambiente

As configurações `configuration/configuration.des.yaml` e `configuration/configuration.prd.yaml` usam placeholders renderizados no runner:

| Propriedade extraída | Variable |
| --- | --- |
| `apimServiceName` | `API_MANAGEMENT_SERVICE_NAME` |
| `backends.af-apim-des.properties.resourceId` | `AZURE_SUBSCRIPTION_ID`, `AZURE_RESOURCE_GROUP_NAME`, `BACKEND_AF_APIM_APP_NAME` |
| `backends.af-apim-des.properties.url` | `BACKEND_AF_APIM_URL` |
| `backends.azure-foundry.properties.url` | `BACKEND_AZURE_FOUNDRY_URL` |
| `backends.google-openai.properties.url` | `BACKEND_GOOGLE_OPENAI_URL` |
| `loggers.af-apim.properties.resourceId` | `AZURE_SUBSCRIPTION_ID`, `AZURE_RESOURCE_GROUP_NAME`, `APPLICATION_INSIGHTS_COMPONENT_NAME` |
| `apis.*.specification.servers[0].url` | Derivada de `API_MANAGEMENT_SERVICE_NAME` |

As named values `af-apim-des-key`, `foundry-token`, `gemini-api-key` e `Logger-Credentials--6a087c10d000db219815bffb` estão marcadas como secret, mas a extração contém somente metadados, sem os valores. Por isso, não são renderizadas como GitHub Variables; mantenha os valores no APIM ou use uma fonte de segredos (preferencialmente Azure Key Vault) antes de publicar em um APIM vazio.

## Uso

- Merge/push em `main` com mudanças em `apim-artifacts/**` ou `configuration/**` publica em DES e, após sucesso e aprovação do Environment, em PRD.
- Em **Actions > Publicar APIM > Run workflow**, escolher `des` ou `prd` e o modo. `full` (padrão) publica tudo; `incremental` publica o commit selecionado. Se apenas variáveis de ambiente mudaram, executar manualmente com `full`.
- Valores sensíveis de Named Values devem preferencialmente ser referências a Azure Key Vault; não os armazene nas variáveis do GitHub.

## Teste local do Publisher

O arquivo `.env` local contém somente valores de configuração DES e é ignorado pelo Git. Em Git Bash ou WSL, carregue-o com `set -a; source .env; set +a`, autentique com `az login --tenant "$AZURE_TENANT_ID"` e selecione a assinatura com `az account set --subscription "$AZURE_SUBSCRIPTION_ID"`. Renderize a configuração e os OpenAPI specs usando os mesmos passos do workflow antes de executar o Publisher v7.0.4. Esse teste publica de verdade no APIM DES; não o execute se a intenção for apenas validar YAML.

O comando npm `apiops publish` (CLI 1.x) é diferente do executável Publisher v7.0.4 usado no workflow: ele não carrega `.env` nem expande `${VAR}` automaticamente. Para esse CLI, carregue as variáveis no processo, renderize um arquivo de overrides e informe-o com `--overrides`; use apenas as seções `backends` e `loggers` da configuração DES, pois o nome do serviço já é passado por `--service-name`.

## Smoke test pós-deploy

Ao final de cada publicação, o Publisher roda `scripts/smoke-test.mjs`, que chama o gateway do ambiente publicado (`GET /af-apim-des/MinhaHttpFunction`, com retries para aguardar a propagação) e falha o workflow se o status retornado não for o esperado. Também é possível rodar só o teste, sem publicar, em **Actions > Run APIM Smoke Test > Run workflow**.

- Sem configuração extra, o status esperado é **401**: prova que o gateway está no ar, a rota existe e a subscription key está sendo exigida, mas não exercita o backend.
- Para exercitar o backend, cadastre a secret `SMOKE_TEST_SUBSCRIPTION_KEY` no GitHub Environment (`des`/`prod`) com uma subscription key válida do ambiente; o status esperado passa a ser **200**.
- Ajustes opcionais via Variables do Environment: `APIM_GATEWAY_URL` (se o gateway não for `https://<serviço>.azure-api.net`), `SMOKE_TEST_PATH` e `SMOKE_TEST_EXPECTED_STATUSES` (ex.: `200,401`).
- Localmente: `APIM_SERVICE_NAME=<serviço> npm run smoke-test`. Os testes unitários do script rodam com `npm test` e no workflow de CI.

## Atenção a exclusões

Com `COMMIT_ID`, o Publisher remove do APIM os artefatos excluídos no commit. Revise cuidadosamente exclusões antes da aprovação de PRD. Para excluir uma API, remova sua pasta completa em `apim-artifacts/`: apagar apenas o arquivo de especificação não remove a API, enquanto apagar o arquivo de informações pode removê-la.

## Ajustes pendentes

- TODO: preencher e validar as Variables de cada Environment com os endpoints, resource IDs e nomes reais de DES e PRD.
- TODO: verificar se o nome de backend `af-apim-des` deve continuar igual em PRD; policies referenciam esse nome.
- TODO: decidir como fornecer os valores das Named Values secret em um APIM novo, sem gravá-los no repositório.
- TODO: revisar a versão fixada do Publisher (v7.0.4) antes de atualizações futuras.
