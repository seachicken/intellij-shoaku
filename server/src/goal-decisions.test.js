import assert from 'node:assert/strict';
import test from 'node:test';
import { canClassifyGoal, decisionsConnection, GoalDecisions } from './goal-decisions.js';

const leaf = goal => ({ goal, children: [] });
const before = { goal: 'Improve export', children: [leaf('Keep CSV support')] };
const reworded = { ...before, children: [leaf('Preserve CSV support')] };
const withNote = { ...before, children: [...before.children, leaf('aaa')] };
const withNewFormat = { ...before, children: [...before.children, leaf('Add PDF export')] };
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
  assert.equal(canClassifyGoal({ before, after: withNote }), true);
  assert.equal(canClassifyGoal({ before: withNote, after: before }), true);
  const completed = { ...before, children: [{ ...before.children[0], checked: true }] };
  assert.equal(canClassifyGoal({ before, after: completed }), false);
  const pending = { ...before, children: [{ ...before.children[0], checked: false }] };
  assert.equal(canClassifyGoal({ before: pending, after: completed }), false);
  assert.equal(canClassifyGoal({ after: before }), false);
});

test('classifies goal edits in context and keeps the plan at or above the threshold', async () => {
  const inputs = [];
  const probabilities = [0.98, 0.97, 0.05];
  const decisions = new GoalDecisions(connection, async (url, request) => {
    assert.equal(url.href, 'https://gateway.example/v1/decisions');
    assert.equal(request.redirect, 'error');
    const { model, input, questions } = JSON.parse(request.body);
    assert.equal(model, 'gpt-6-luna');
    inputs.push(JSON.parse(input));
    return Response.json({
      answers: [{ type: 'predicate', name: questions[0].name, probability: probabilities.shift() }]
    });
  });
  const edits = [withNote, reworded, withNewFormat].map(after => ({ before, after }));
  assert.deepEqual(await decisions.unchanged(edits[0]), { probability: 0.98, unchanged: true });
  assert.deepEqual(await decisions.unchanged(edits[1]), { probability: 0.97, unchanged: false });
  assert.deepEqual(await decisions.unchanged(edits[2]), { probability: 0.05, unchanged: false });
  assert.deepEqual(inputs, edits);
});

test('reports an unavailable endpoint and pauses requests after a failed classification', async () => {
  for (const [failure, reason] of [
    [new Response(null, { status: 401 }), 'HTTP 401'],
    [new Response(null, { status: 404 }), 'HTTP 404'],
    [Response.json({ answers: [] }), 'request failed or returned no decision'],
    [new Error('timeout'), 'request failed or returned no decision']
  ]) {
    let requests = 0;
    const decisions = new GoalDecisions(connection, async () => {
      requests++;
      if (failure instanceof Error) throw failure;
      return failure;
    });
    const beforeFailure = Date.now();
    const failureResult = await decisions.unchanged({ before, after: reworded });
    assert.equal(failureResult.reason, reason);
    assert.ok(failureResult.retryAt >= beforeFailure + 60_000);
    assert.deepEqual(await decisions.unchanged({ before, after: withNote }), failureResult);
    assert.equal(requests, 1);
  }
});
