const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("posPrint", {
  print: (request) => ipcRenderer.invoke("pos:print", request),
  getPrinters: () => ipcRenderer.invoke("pos:get-printers")
});
