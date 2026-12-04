import { createApp } from "./app.js";
import { db, databaseInfo } from "./database.js";

const port = Number(process.env.POS_API_PORT || 3001);
const server = createApp().listen(port, "127.0.0.1", () => {
  console.log(`Retail POS local API listening at http://127.0.0.1:${port}`);
  console.log(`SQLite schema version: ${databaseInfo.schemaVersion}`);
});

function shutdown() {
  server.close(() => {
    if (db.open) db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
