import assert from 'node:assert/strict';
import test from 'node:test';
import { canClassifyGoal, decisionsConnection, GoalDecisions } from './goal-decisions.js';

const leaf = goal => ({ goal, children: [] });
const before = { goal: 'Improve export', children: [leaf('Keep CSV support')] };
const reworded = { ...before, children: [leaf('Preserve CSV support')] };
const config = { decisions: true };
const env = {
  OPENAI_API_KEY: 'test',
  OPENAI_BASE_URL: 'https://gateway.example/v1/'
};
const connection = decisionsConnection(config, env);

test('Decisions requires opt-in and uses only the explicitly configured HTTPS destination', () => {
  assert.equal(connection.url.href, 'https://gateway.example/v1/decisions');
  assert.equal(connection.headers.authorization, 'Bearer test');
  assert.equal(decisionsConnection(undefined, env), undefined);
  assert.equal(decisionsConnection({ decisions: false }, env), undefined);
  assert.equal(decisionsConnection(config, { ...env, OPENAI_BASE_URL: undefined }), undefined);
  assert.equal(decisionsConnection(config, { ...env, OPENAI_BASE_URL: 'http://gateway.example/v1' }), undefined);
  assert.equal(decisionsConnection(config, {}), undefined);
});

test('checks added and removed notes but passes checkbox changes directly to Navigator', () => {
  assert.equal(canClassifyGoal({ before, after: reworded }), true);
  const withNote = { ...before, children: [...before.children, leaf('aaa')] };
  assert.equal(canClassifyGoal({ before, after: withNote }), true);
  assert.equal(canClassifyGoal({ before: withNote, after: before }), true);
  const completed = { ...before, children: [{ ...before.children[0], checked: true }] };
  assert.equal(canClassifyGoal({ before, after: completed }), false);
  const pending = { ...before, children: [{ ...before.children[0], checked: false }] };
  assert.equal(canClassifyGoal({ before: pending, after: completed }), false);
  assert.equal(canClassifyGoal({ after: before }), false);
});

test('sends only the changed lines in one classification request per edit', async () => {
  const inputs = [];
  const decisions = new GoalDecisions(connection, async (url, request) => {
    assert.equal(url.href, 'https://gateway.example/v1/decisions');
    assert.equal(request.redirect, 'error');
    const { model, input, questions } = JSON.parse(request.body);
    assert.equal(model, 'gpt-6-luna');
    inputs.push(input);
    return Response.json({
      answers: [{ type: 'predicate', name: questions[0].name, probability: 0.99 }]
    });
  });
  assert.deepEqual(await decisions.unchanged('--- /tmp/before\n+++ /tmp/after\n context\n- first\n+ next'),
    { probability: 0.99 });
  assert.deepEqual(await decisions.unchanged('+ another'), { probability: 0.99 });
  assert.deepEqual(inputs, ['- first\n+ next', '+ another']);
});

test('reports an unavailable endpoint and pauses requests after a failed classification', async () => {
  for (const [failure, reason] of [
    [new Response(null, { status: 401 }), 'HTTP 401'],
    [new Response(null, { status: 404 }), 'HTTP 404'],
    [Response.json({ answers: [] }), 'request failed or returned no decision'],
    [new Error('timeout'), 'request failed or returned no decision']
  ]) {
    const inputs = [];
    const decisions = new GoalDecisions(connection, async (_, request) => {
      inputs.push(JSON.parse(request.body).input);
      if (failure instanceof Error) throw failure;
      return failure;
    });
    const beforeFailure = Date.now();
    const failureResult = await decisions.unchanged('+ first edit');
    assert.equal(failureResult.reason, reason);
    assert.ok(failureResult.retryAt >= beforeFailure + 60_000);
    assert.deepEqual(await decisions.unchanged('+ next edit'), failureResult);
    assert.deepEqual(inputs, ['+ first edit']);
  }
});
