import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { db, databaseInfo, readPosData, writePosData, completeSaleAtomically, readAppSettings, writeAppSettings, posDatasetKeys, migrateLegacyPosData, restoreDatabaseFromBackup } from "./database.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

export function createApp({ serveFrontend = false } = {}) {
  const app = express();
  app.disable("x-powered-by");

  // Restoring a backup uses a binary SQLite file, not a JSON payload.
  app.post("/api/restore", express.raw({ type: "application/octet-stream", limit: "200mb" }), async (request, response) => {
    let stagingPath;
    try {
      if (!Buffer.isBuffer(request.body) || request.body.length < 100) {
        response.status(400).json({ error: "Select a valid SQLite backup file." });
        return;
      }
      const stagingDirectory = path.join(path.dirname(databaseInfo.path), "RestoreStaging");
      fs.mkdirSync(stagingDirectory, { recursive: true });
      stagingPath = path.join(stagingDirectory, "restore-upload-" + Date.now() + ".sqlite");
      fs.writeFileSync(stagingPath, request.body, { flag: "wx" });
      const result = await restoreDatabaseFromBackup(stagingPath);
      response.json({ status: "restored", ...result });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : "Database restore failed." });
    } finally {
      if (stagingPath && fs.existsSync(stagingPath)) fs.rmSync(stagingPath, { force: true });
    }
  });

  app.use(express.json({ limit: "1mb" }));


  app.get("/api/settings", (_request,response)=>{response.json({settings:readAppSettings()});});
  app.put("/api/settings",(request,response)=>{try{response.json({settings:writeAppSettings(request.body?.settings)});}catch(error){response.status(400).json({error:error instanceof Error?error.message:"Could not save settings."});}});

  app.get("/api/data", (_request, response) => {
    try {
      const datasets = readPosData();
      const rowCount = db.prepare("SELECT COUNT(*) AS count FROM pos_datasets").get().count;
      const storedKeys = new Set(db.prepare("SELECT dataset_key FROM pos_datasets").all().map((row) => row.dataset_key));
      const missingDatasets = posDatasetKeys.filter((key) => !storedKeys.has(key));
      response.json({
        datasets,
        initialized: rowCount > 0,
        complete: rowCount === posDatasetKeys.length && missingDatasets.length === 0,
        missingDatasets,
        counts: Object.fromEntries(posDatasetKeys.map((key) => [key, datasets[key].length]))
      });
    } catch (error) {
      response.status(500).json({ error: error instanceof Error ? error.message : "Could not read POS data." });
    }
  });

  app.post("/api/migrate", async (request, response) => {
    try {
      const result = await migrateLegacyPosData(request.body?.datasets);
      response.json({ status: "migrated", ...result });
    } catch (error) {
      response.status(409).json({ error: error instanceof Error ? error.message : "Legacy data migration failed." });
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
      const backupPath = path.join(backupDirectory, "SHAN-RETAIL-POS-" + new Date().toISOString().replace(/[:.]/g, "-") + ".sqlite");
      await db.backup(backupPath);
      response.download(backupPath, "SHAN-RETAIL-POS-SQLITE-BACKUP.sqlite", (error) => {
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
