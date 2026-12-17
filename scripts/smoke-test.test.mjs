import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseExpectedStatuses, resolveConfig, runSmokeTest } from './smoke-test.mjs';

const silent = () => {};
const noSleep = async () => {};

function fakeFetch(statuses, seenHeaders = []) {
  let call = 0;
  return async (_url, options) => {
    seenHeaders.push(options.headers);
    const status = statuses[Math.min(call, statuses.length - 1)];
    call += 1;
    if (status instanceof Error) throw status;
    return { status, arrayBuffer: async () => new ArrayBuffer(0) };
  };
}

test('resolveConfig deriva a URL do gateway a partir do nome do serviço', () => {
  const config = resolveConfig({ APIM_SERVICE_NAME: 'apim-exemplo-des' });
  assert.equal(config.url, 'https://apim-exemplo-des.azure-api.net/af-apim-des/MinhaHttpFunction');
  assert.deepEqual(config.expectedStatuses, [401]);
});

test('resolveConfig prefere APIM_GATEWAY_URL e aceita path customizado', () => {
  const config = resolveConfig({
    APIM_GATEWAY_URL: 'https://gateway.exemplo.com',
    APIM_SERVICE_NAME: 'ignorado',
    SMOKE_TEST_PATH: 'clone/chat/completions',
  });
  assert.equal(config.url, 'https://gateway.exemplo.com/clone/chat/completions');
});

test('resolveConfig falha sem gateway nem nome do serviço', () => {
  assert.throws(() => resolveConfig({}), /APIM_GATEWAY_URL ou APIM_SERVICE_NAME/);
});

test('status esperado padrão é 200 com subscription key e 401 sem', () => {
  assert.deepEqual(parseExpectedStatuses(undefined, true), [200]);
  assert.deepEqual(parseExpectedStatuses(undefined, false), [401]);
  assert.deepEqual(parseExpectedStatuses('200, 401', false), [200, 401]);
  assert.throws(() => parseExpectedStatuses('ok', false), /inválido/);
});

test('smoke test passa quando o gateway responde o status esperado', async () => {
  const config = resolveConfig({ APIM_SERVICE_NAME: 'apim-exemplo-des', SMOKE_TEST_ATTEMPTS: '3' });
  const result = await runSmokeTest(config, {
    fetchImpl: fakeFetch([401]),
    sleepImpl: noSleep,
    log: silent,
  });
  assert.equal(result.ok, true);
  assert.equal(result.attempts, 1);
});

test('smoke test envia a subscription key e repete até o APIM propagar', async () => {
  const seenHeaders = [];
  const config = resolveConfig({
    APIM_SERVICE_NAME: 'apim-exemplo-des',
    SMOKE_TEST_SUBSCRIPTION_KEY: 'chave-de-teste',
    SMOKE_TEST_ATTEMPTS: '5',
  });
  const result = await runSmokeTest(config, {
    fetchImpl: fakeFetch([503, new Error('timeout'), 200], seenHeaders),
    sleepImpl: noSleep,
    log: silent,
  });
  assert.equal(result.ok, true);
  assert.equal(result.attempts, 3);
  assert.equal(seenHeaders[0]['Ocp-Apim-Subscription-Key'], 'chave-de-teste');
});

test('smoke test falha após esgotar as tentativas', async () => {
  const config = resolveConfig({ APIM_SERVICE_NAME: 'apim-exemplo-des', SMOKE_TEST_ATTEMPTS: '2' });
  const result = await runSmokeTest(config, {
    fetchImpl: fakeFetch([404]),
    sleepImpl: noSleep,
    log: silent,
  });
  assert.equal(result.ok, false);
  assert.equal(result.attempts, 2);
});
