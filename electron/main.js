import { app, BrowserWindow, dialog, ipcMain } from "electron";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { once } from "node:events";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.setName("ShanRetailPOS");

let apiServer;
let apiUrl;

async function startLocalApi() {
  // Keep the original CHIC BY TOTO database in place for existing installations.
  // New installations use a generic folder that is not tied to a shop name.
  const documentsDirectory = app.getPath("documents");
  const legacyDirectory = path.join(documentsDirectory, "CHIC BY TOTO POS Data");
  const genericDirectory = path.join(documentsDirectory, "Shan Retail POS Data");
  const legacyDatabaseExists = fs.existsSync(path.join(legacyDirectory, "retail-pos.sqlite"));
  const genericDatabaseExists = fs.existsSync(path.join(genericDirectory, "retail-pos.sqlite"));

  if (legacyDatabaseExists) {
    process.env.POS_DATA_DIR = legacyDirectory;
    if (genericDatabaseExists) {
      console.warn("Both legacy and generic POS databases exist. Continuing with the established CHIC BY TOTO database to avoid switching or merging live records.");
    }
  } else {
    process.env.POS_DATA_DIR = genericDirectory;
  }
  fs.mkdirSync(process.env.POS_DATA_DIR, { recursive: true });
  console.log("POS data directory:", process.env.POS_DATA_DIR);

  const { createApp } = await import("../server/app.js");
  const apiPort = app.isPackaged ? 0 : Number(process.env.POS_API_PORT || 3001);
  apiServer = createApp({ serveFrontend: app.isPackaged }).listen(apiPort, "127.0.0.1");
  await once(apiServer, "listening");

  const address = apiServer.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not determine the local POS service address.");
  }
  apiUrl = `http://127.0.0.1:${address.port}`;
}


ipcMain.handle("pos:get-printers", async (event) => {
  const hostWindow = BrowserWindow.fromWebContents(event.sender);
  if (!hostWindow) throw new Error("The POS window is unavailable.");
  const printers = await hostWindow.webContents.getPrintersAsync();
  return printers.map(item => item.name || item.displayName).filter(Boolean);
});

ipcMain.handle("pos:print", async (event, request) => {
  const { html, printerType, pageSize, printerName, copies = 1 } = request ?? {};
  if (typeof html !== "string" || html.length > 5_000_000) {
    throw new Error("Invalid or oversized print document.");
  }
  if (printerType !== "receipt" && printerType !== "label") {
    throw new Error("Unknown printer type.");
  }

  const hostWindow = BrowserWindow.fromWebContents(event.sender);
  if (!hostWindow) throw new Error("The POS window is unavailable.");

  const printers = await hostWindow.webContents.getPrintersAsync();
  const expectedName = typeof printerName === "string" ? printerName.trim() : "";
  const printer = expectedName
    ? printers.find(item => item.name === expectedName || item.displayName === expectedName)
    : printers.find(item => item.isDefault) || printers[0];
  if (!printer) throw new Error("No Windows printer is installed or available. Check Windows printer settings.");
  const copyCount = Math.max(1, Math.min(5, Number.isInteger(copies) ? copies : 1));

  const printWindow = new BrowserWindow({
    show: false,
    width: 500,
    height: 700,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });

  try {
    await printWindow.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
    await new Promise((resolve, reject) => {
      printWindow.webContents.print({
        silent: true,
        printBackground: true,
        deviceName: printer.name,
        copies: copyCount,
        margins: { marginType: "none" },
        pageSize
      }, (success, failureReason) => {
        if (success) resolve();
        else reject(new Error(failureReason || "Windows could not print the document."));
      });
    });
    return { success: true, printer: printer.displayName || printer.name };
  } finally {
    if (!printWindow.isDestroyed()) printWindow.close();
  }
});

function createWindow() {
  const window = new BrowserWindow({
    width: 1366,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#f7f8fa",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  window.maximize();
  window.once("ready-to-show", () => window.show());

  const developmentUrl = process.env.VITE_DEV_SERVER_URL;
  void window.loadURL(developmentUrl || apiUrl);

  return window;
}

app.whenReady().then(async () => {
  try {
    await startLocalApi();
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  } catch (error) {
    console.error("Unable to start Shan Retail POS:", error);
    dialog.showErrorBox(
      "Shan Retail POS could not start",
      "The local POS service or database could not be started. Please restart the application. If the problem continues, contact your POS administrator.\n\n" + (error instanceof Error ? error.message : String(error))
    );
    app.quit();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  if (apiServer?.listening) apiServer.close();
});
