const assert = require("node:assert/strict");
const test = require("node:test");

const { apiPathSegment } = require("./mcp-path");

test("apiPathSegment encodes ordinary segments without changing legitimate ids", () => {
  assert.equal(apiPathSegment("gitlab2"), "gitlab2");
  assert.equal(apiPathSegment("action.with-dots"), "action.with-dots");
  assert.equal(apiPathSegment("owner/repo"), "owner%2Frepo");
});

test("apiPathSegment rejects empty, non-string, and traversal segments", () => {
  for (const value of ["", ".", "..", null, undefined, 42]) {
    assert.throws(() => apiPathSegment(value), /Invalid API path segment/);
  }
});
