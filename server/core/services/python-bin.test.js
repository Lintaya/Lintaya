const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { findPythonBin } = require("./python-bin");

test("Python resolution preserves launcher precedence and Doctor omits clone runtimes", () => {
  const config = { networkTools: { servicePython: "service-python", python: "default-python" } };
  const clone = "example-project";
  const candidates = ["service-python", path.join(clone, ".venv", "Scripts", "python.exe"),
    path.join(clone, "venv", "Scripts", "python.exe"), "default-python"];
  for (let i = 0; i < candidates.length; i++) {
    const available = candidates.slice(i);
    assert.equal(findPythonBin(config, clone, p => available.includes(p)), candidates[i]);
  }
  assert.equal(findPythonBin(config, null, p => p === candidates[1]), null);
  assert.equal(findPythonBin(config, null, p => p === "default-python"), "default-python");
});
