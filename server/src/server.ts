import { createServer } from "node:http";
import app from "./app.js";
import { env } from "./config/env.js";

const server = createServer(app);

server.listen(env.PORT, () => {
  console.log(`Krikbuzz Live API listening on port ${env.PORT}`);
});

let isShuttingDown = false;

const shutdown = (signal: NodeJS.Signals) => {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  console.log(`${signal} received; closing HTTP server`);

  server.close((error) => {
    if (error) {
      console.error("Failed to close HTTP server cleanly", error);
      process.exitCode = 1;
      return;
    }

    console.log("HTTP server closed");
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
