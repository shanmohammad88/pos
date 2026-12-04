import express from "express";
import { db, databaseInfo } from "./database.js";

const app = express();
const port = Number(process.env.POS_API_PORT || 3001);

// The API is deliberately bound to localhost: it is for this shop computer only.
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_request, response) => {
  try {
    db.prepare("SELECT 1").get();
    response.json({
      status: "ok",
      service: "retail-pos-local-api",
      database: "connected",
      databaseEngine: "SQLite",
      schemaVersion: databaseInfo.schemaVersion,
      journalMode: databaseInfo.journalMode
    });
  } catch (error) {
    response.status(503).json({
      status: "error",
      service: "retail-pos-local-api",
      database: "unavailable",
      message: error instanceof Error ? error.message : "Unknown database error"
    });
  }
});

app.listen(port, "127.0.0.1", () => {
  console.log(`Retail POS local API listening at http://127.0.0.1:${port}`);
  console.log(`SQLite database: ${databaseInfo.path}`);
});

function closeDatabase() {
  if (db.open) db.close();
}
process.on("SIGINT", () => { closeDatabase(); process.exit(0); });
process.on("SIGTERM", () => { closeDatabase(); process.exit(0); });
