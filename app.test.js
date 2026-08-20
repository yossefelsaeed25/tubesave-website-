const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('server entry point should exist before implementation', () => {
  assert.ok(fs.existsSync('server.js'), 'server.js is missing');
});
