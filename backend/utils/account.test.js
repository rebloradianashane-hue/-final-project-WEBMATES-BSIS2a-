const test = require('node:test');
const assert = require('node:assert/strict');
const { capitalizeFirstLetter } = require('./account');

test('capitalizes the first letter without changing the rest of the name', () => {
  assert.equal(capitalizeFirstLetter('juan dela Cruz'), 'Juan dela Cruz');
});

test('trims whitespace and supports accented first letters', () => {
  assert.equal(capitalizeFirstLetter('  érica Santos '), 'Érica Santos');
});
