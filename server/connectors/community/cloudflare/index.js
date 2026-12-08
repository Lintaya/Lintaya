const client = require("./client");
const routes = require("./routes");

module.exports = {
  ...client,
  ...routes,
  // El loader llama register(context) para la instancia base y
  // register(context, instanceId) por cada instancia extra (manifest
  // "instantiable" — ver connectors/loader.js).
  register: (context, instanceId) => routes.registerCloudflareRoutes({ ...context, id: instanceId }),
};
