const fs = require("node:fs");
const path = require("node:path");

// Shared by the repository launcher and machine Doctor (no clone for Doctor).
function findPythonBin(config, clonePath, exists = fs.existsSync) {
  return [config.networkTools.servicePython,
    clonePath ? path.join(clonePath, ".venv", "Scripts", "python.exe") : null,
    clonePath ? path.join(clonePath, "venv", "Scripts", "python.exe") : null,
    config.networkTools.python,
  ].find(candidate => candidate && exists(candidate)) || null;
}
module.exports = { findPythonBin };
