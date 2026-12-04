import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db, databaseInfo } from "./database.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

export function createApp({ serveFrontend = false } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_request, response) => {
    try {
      db.prepare("SELECT 1").get();
      response.json({
        status: "ok",
        service: "shan-retail-pos",
        database: "connected",
        databaseEngine: "SQLite",
        schemaVersion: databaseInfo.schemaVersion,
        journalMode: databaseInfo.journalMode
      });
    } catch (error) {
      response.status(503).json({
        status: "error",
        service: "shan-retail-pos",
        database: "unavailable",
        message: error instanceof Error ? error.message : "Unknown database error"
      });
    }
  });

  if (serveFrontend) {
    const frontendDirectory = path.resolve(currentDir, "../dist");
    app.use(express.static(frontendDirectory));
    app.use((request, response, next) => {
      if (request.method === "GET" && request.accepts("html")) {
        response.sendFile(path.join(frontendDirectory, "index.html"), (error) => {
          if (error) next(error);
        });
        return;
      }
      next();
    });
  }

  return app;
}
