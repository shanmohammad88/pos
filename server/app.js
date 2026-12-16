import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { db, databaseInfo, readPosData, writePosData, completeSaleAtomically, readAppSettings, writeAppSettings } from "./database.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

export function createApp({ serveFrontend = false } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));


  app.get("/api/settings", (_request,response)=>{response.json({settings:readAppSettings()});});
  app.put("/api/settings",(request,response)=>{try{response.json({settings:writeAppSettings(request.body?.settings)});}catch(error){response.status(400).json({error:error instanceof Error?error.message:"Could not save settings."});}});

  app.get("/api/data", (_request, response) => {
    try {
      response.json({ datasets: readPosData(), initialized: db.prepare("SELECT COUNT(*) AS count FROM pos_datasets").get().count > 0 });
    } catch (error) {
      response.status(500).json({ error: error instanceof Error ? error.message : "Could not read POS data." });
    }
  });

  app.post("/api/checkout", (request, response) => {
    try {
      const datasets = completeSaleAtomically(request.body?.sale);
      response.json({ status: "completed", datasets });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not complete sale.";
      response.status(409).json({ error: message });
    }
  });

  app.put("/api/data", (request, response) => {
    try {
      const datasets = writePosData(request.body?.datasets);
      response.json({ status: "saved", datasets });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : "Could not save POS data." });
    }
  });

  app.get("/api/backup", async (_request, response) => {
    try {
      const backupDirectory = path.join(path.dirname(databaseInfo.path), "Backups");
      fs.mkdirSync(backupDirectory, { recursive: true });
      const backupPath = path.join(backupDirectory, "CHIC-BY-TOTO-POS-" + new Date().toISOString().replace(/[:.]/g, "-") + ".sqlite");
      await db.backup(backupPath);
      response.download(backupPath, "CHIC-BY-TOTO-POS-SQLITE-BACKUP.sqlite", (error) => {
        if (error) console.error("POS backup download failed:", error);
      });
    } catch (error) {
      response.status(500).json({ error: error instanceof Error ? error.message : "Could not create database backup." });
    }
  });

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
