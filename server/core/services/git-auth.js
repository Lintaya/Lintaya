// Provider credentials for one git invocation, limited to the origin of the
// clone URL the provider's API returned. A bare `http.extraheader` applies to
// every URL, so git would also send the token to submodule hosts and to any
// other remote. Without an http(s) clone URL there is no header at all.
function gitAuthArgs(cloneUrl, authHeader) {
  if (typeof cloneUrl !== "string" || !cloneUrl || typeof authHeader !== "string" || !authHeader) return [];

  let url;
  try {
    url = new URL(cloneUrl);
  } catch {
    return [];
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return [];

  return ["-c", `http.${url.origin}/.extraheader=Authorization: ${authHeader}`];
}

module.exports = { gitAuthArgs };
