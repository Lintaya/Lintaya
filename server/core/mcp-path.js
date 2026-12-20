// Ids placed in an API path by the MCP server can be chosen by the AI agent.
// Encoding keeps `/` and `?` inside the segment; `.` and `..` are refused
// because encodeURIComponent leaves dots alone and fetch() resolves them.
function apiPathSegment(value) {
  if (typeof value !== "string" || !value || value === "." || value === "..") {
    throw new Error("Invalid API path segment: expected a non-empty string other than '.' or '..'.");
  }
  try {
    return encodeURIComponent(value);
  } catch {
    throw new Error("Invalid API path segment: value cannot be URL-encoded.");
  }
}

module.exports = { apiPathSegment };
