import { app, BrowserWindow, dialog } from "electron";
import path from "node:path";
import { once } from "node:events";

app.setName("ShanRetailPOS");

let apiServer;
let apiUrl;

async function startLocalApi() {
  // Set this before importing the database module so the database is stored
  // outside the installed application directory and survives app updates.
  process.env.POS_DATA_DIR = path.join(app.getPath("documents"), "CHIC BY TOTO POS Data");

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
