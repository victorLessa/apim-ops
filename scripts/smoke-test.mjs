#!/usr/bin/env node
/**
 * Smoke test pós-deploy do Azure APIM.
 *
 * Faz uma requisição ao gateway publicado e considera sucesso quando o
 * status HTTP retornado está na lista esperada. Como as APIs publicadas
 * exigem subscription key, o comportamento padrão é:
 *
 *   - sem SMOKE_TEST_SUBSCRIPTION_KEY: espera 401 (prova que o gateway
 *     está no ar, a rota existe e a exigência de subscription está ativa,
 *     mas NÃO exercita o backend);
 *   - com SMOKE_TEST_SUBSCRIPTION_KEY: espera 200 (exercita o backend).
 *
 * Variáveis de ambiente:
 *   APIM_GATEWAY_URL               URL base do gateway. Se ausente, é
 *                                  derivada de APIM_SERVICE_NAME como
 *                                  https://<serviço>.azure-api.net
 *   APIM_SERVICE_NAME              Nome do serviço APIM do ambiente.
 *   SMOKE_TEST_PATH                Rota testada
 *                                  (padrão: /af-apim-des/MinhaHttpFunction).
 *   SMOKE_TEST_METHOD              Método HTTP (padrão: GET).
 *   SMOKE_TEST_SUBSCRIPTION_KEY    Subscription key opcional, enviada no
 *                                  header Ocp-Apim-Subscription-Key.
 *   SMOKE_TEST_EXPECTED_STATUSES   Status aceitos, separados por vírgula
 *                                  (ex.: "200" ou "200,401"). Sobrescreve
 *                                  o padrão descrito acima.
 *   SMOKE_TEST_ATTEMPTS            Tentativas antes de falhar (padrão: 10).
 *                                  O APIM pode levar um tempo para propagar
 *                                  a publicação.
 *   SMOKE_TEST_INTERVAL_MS         Espera entre tentativas (padrão: 15000).
 *   SMOKE_TEST_TIMEOUT_MS          Timeout por tentativa (padrão: 10000).
 */

const DEFAULT_PATH = '/af-apim-des/MinhaHttpFunction';

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function parsePositiveInt(value, fallback, name) {
  if (nonEmpty(value) === undefined) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} deve ser um inteiro positivo, recebido: "${value}"`);
  }
  return parsed;
}

export function parseExpectedStatuses(value, hasSubscriptionKey) {
  if (nonEmpty(value) === undefined) {
    return [hasSubscriptionKey ? 200 : 401];
  }
  const statuses = value
    .split(',')
    .map((part) => Number.parseInt(part.trim(), 10));
  if (statuses.length === 0 || statuses.some((s) => !Number.isInteger(s) || s < 100 || s > 599)) {
    throw new Error(
      `SMOKE_TEST_EXPECTED_STATUSES inválido: "${value}". Use status HTTP separados por vírgula, ex.: "200,401".`,
    );
  }
  return statuses;
}

export function resolveConfig(env = process.env) {
  const gatewayUrl = nonEmpty(env.APIM_GATEWAY_URL);
  const serviceName = nonEmpty(env.APIM_SERVICE_NAME);
  const baseUrl = gatewayUrl ?? (serviceName ? `https://${serviceName}.azure-api.net` : undefined);
  if (!baseUrl) {
    throw new Error(
      'Defina APIM_GATEWAY_URL ou APIM_SERVICE_NAME para o smoke test saber qual gateway chamar.',
    );
  }

  const path = nonEmpty(env.SMOKE_TEST_PATH) ?? DEFAULT_PATH;
  const url = new URL(path.startsWith('/') ? path : `/${path}`, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  const subscriptionKey = nonEmpty(env.SMOKE_TEST_SUBSCRIPTION_KEY);

  return {
    url: url.toString(),
    method: (nonEmpty(env.SMOKE_TEST_METHOD) ?? 'GET').toUpperCase(),
    subscriptionKey,
    expectedStatuses: parseExpectedStatuses(env.SMOKE_TEST_EXPECTED_STATUSES, Boolean(subscriptionKey)),
    attempts: parsePositiveInt(env.SMOKE_TEST_ATTEMPTS, 10, 'SMOKE_TEST_ATTEMPTS'),
    intervalMs: parsePositiveInt(env.SMOKE_TEST_INTERVAL_MS, 15_000, 'SMOKE_TEST_INTERVAL_MS'),
    timeoutMs: parsePositiveInt(env.SMOKE_TEST_TIMEOUT_MS, 10_000, 'SMOKE_TEST_TIMEOUT_MS'),
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runSmokeTest(config, { fetchImpl = fetch, sleepImpl = sleep, log = console.log } = {}) {
  const headers = {};
  if (config.subscriptionKey) {
    headers['Ocp-Apim-Subscription-Key'] = config.subscriptionKey;
  }

  log(
    `Smoke test: ${config.method} ${config.url} ` +
      `(esperado: ${config.expectedStatuses.join(' ou ')}, ` +
      `subscription key: ${config.subscriptionKey ? 'sim' : 'não'}, ` +
      `tentativas: ${config.attempts})`,
  );

  let lastResult = 'nenhuma tentativa executada';
  for (let attempt = 1; attempt <= config.attempts; attempt += 1) {
    const startedAt = Date.now();
    try {
      const response = await fetchImpl(config.url, {
        method: config.method,
        headers,
        signal: AbortSignal.timeout(config.timeoutMs),
        redirect: 'manual',
      });
      // Consome o corpo para liberar a conexão; o conteúdo não é logado
      // para não vazar payload de backend nos logs do Actions.
      await response.arrayBuffer().catch(() => {});
      const elapsedMs = Date.now() - startedAt;
      lastResult = `HTTP ${response.status}`;
      log(`  tentativa ${attempt}/${config.attempts}: ${lastResult} em ${elapsedMs}ms`);
      if (config.expectedStatuses.includes(response.status)) {
        log('Smoke test OK.');
        return { ok: true, status: response.status, attempts: attempt };
      }
    } catch (error) {
      lastResult = `erro de rede/timeout: ${error.cause?.message ?? error.message}`;
      log(`  tentativa ${attempt}/${config.attempts}: ${lastResult}`);
    }

    if (attempt < config.attempts) {
      await sleepImpl(config.intervalMs);
    }
  }

  log(
    `Smoke test FALHOU: último resultado foi ${lastResult}, ` +
      `esperado ${config.expectedStatuses.join(' ou ')}.`,
  );
  return { ok: false, status: undefined, attempts: config.attempts, lastResult };
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  try {
    const result = await runSmokeTest(resolveConfig());
    process.exit(result.ok ? 0 : 1);
  } catch (error) {
    console.error(`Smoke test não executado: ${error.message}`);
    process.exit(1);
  }
}
