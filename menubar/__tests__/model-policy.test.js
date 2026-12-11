const assert = require('assert');
const { DEFAULT_MODEL, MODEL_MIGRATIONS, KNOWN_MODEL_IDS, providerForModel, migrateModel, newestInTier } = require('../model-policy');

assert.strictEqual(DEFAULT_MODEL, 'claude-sonnet-5-5');
assert.ok(KNOWN_MODEL_IDS.has('claude-sonnet-5-5'));
assert.strictEqual(providerForModel('gemini/gemini-3.5-flash'), 'gemini');
assert.strictEqual(providerForModel('claude-sonnet-5'), 'anthropic');
assert.strictEqual(providerForModel('gpt-5.6-terra'), 'openai');
assert.strictEqual(providerForModel('o3'), 'openai');
assert.strictEqual(providerForModel('chatgpt-4o-latest'), 'openai');
assert.strictEqual(providerForModel('mystery'), null);
for (const [oldId, newId] of Object.entries(MODEL_MIGRATIONS)) {
  assert.strictEqual(migrateModel(oldId), newId, `migrate ${oldId}`);
  assert.ok(KNOWN_MODEL_IDS.has(newId), `target ${newId} in KNOWN_MODEL_IDS`);
}
assert.strictEqual(migrateModel('claude-sonnet-5-5'), 'claude-sonnet-5-5');

const { MODEL_SUGGESTIONS, suggestUpgrade } = require('../model-policy');
assert.strictEqual(suggestUpgrade('gemini/gemini-2.5-flash'), 'gemini/gemini-3.8-flash');
assert.strictEqual(suggestUpgrade('claude-sonnet-5'), 'claude-sonnet-5-5');
assert.strictEqual(suggestUpgrade('claude-sonnet-5-5'), null, 'newest-in-tier has no suggestion');
assert.strictEqual(suggestUpgrade('claude-opus-5-5'), null, 'newest-in-tier has no suggestion');
assert.ok(KNOWN_MODEL_IDS.has('gpt-6.2-sol'), 'the explicit Settings choice is supported');
assert.strictEqual(providerForModel('gpt-6.2-sol'), 'openai');
assert.strictEqual(migrateModel('gpt-6.2-sol'), 'gpt-6.2-sol');
assert.strictEqual(suggestUpgrade('gpt-6.2-sol'), null);
assert.ok(!Object.values(MODEL_SUGGESTIONS).includes('gpt-6.2-sol'));
assert.ok(!Object.values(MODEL_MIGRATIONS).includes('gpt-6.2-sol'));
assert.strictEqual(newestInTier('openai-sol'), 'gpt-6.1-sol');
assert.strictEqual(migrateModel('o1'), 'gpt-6.1-sol');
assert.strictEqual(suggestUpgrade('gpt-5.1'), 'gpt-6.1-sol');
assert.strictEqual(suggestUpgrade('gpt-6.1-sol'), null);
// No suggestion target may itself have a suggestion — otherwise a user is walked forward one
// notice per launch instead of landing on the current best in tier in a single step.
for (const to of Object.values(MODEL_SUGGESTIONS)) {
  assert.strictEqual(suggestUpgrade(to), null, `suggestion target is not terminal: ${to}`);
}
assert.strictEqual(suggestUpgrade(null), null);

console.log('model-policy OK:', Object.keys(MODEL_MIGRATIONS).length, 'migrations');
