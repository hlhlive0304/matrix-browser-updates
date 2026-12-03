"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const electron = require("electron");
const matrixApi = {
  // Platforms
  listPlatforms: () => electron.ipcRenderer.invoke("platforms:list"),
  // Profiles
  listProfiles: () => electron.ipcRenderer.invoke("profiles:list"),
  createProfile: (input) => electron.ipcRenderer.invoke("profiles:create", input),
  updateProfile: (input) => electron.ipcRenderer.invoke("profiles:update", input),
  regenerateSeed: () => electron.ipcRenderer.invoke("profiles:regenerateSeed"),
  deleteProfile: (profileId, deleteFiles = true) => electron.ipcRenderer.invoke("profiles:delete", profileId, deleteFiles),
  launchManual: (profileId) => electron.ipcRenderer.invoke("profiles:launchManual", profileId),
  stopProfile: (profileId) => electron.ipcRenderer.invoke("profiles:stop", profileId),
  launchBatchManual: (profileIds) => electron.ipcRenderer.invoke("profiles:launchBatch", profileIds),
  stopBatchProfiles: (profileIds) => electron.ipcRenderer.invoke("profiles:stopBatch", profileIds),
  tileWindows: () => electron.ipcRenderer.invoke("profiles:tileWindows"),
  openProfileFolder: (profileId) => electron.ipcRenderer.invoke("profiles:openFolder", profileId),
  importCookies: (profileId, rawJson) => electron.ipcRenderer.invoke("profiles:importCookies", profileId, rawJson),
  exportCookies: (profileId) => electron.ipcRenderer.invoke("profiles:exportCookies", profileId),
  // Proxies
  listProxies: () => electron.ipcRenderer.invoke("proxies:list"),
  createProxy: (input) => electron.ipcRenderer.invoke("proxies:create", input),
  batchImportProxies: (rawText, defaultProtocol) => electron.ipcRenderer.invoke("proxies:batchImport", rawText, defaultProtocol),
  checkSavedProxy: (proxyId) => electron.ipcRenderer.invoke("proxies:checkSaved", proxyId),
  checkInlineProxy: (upstream) => electron.ipcRenderer.invoke("proxies:checkInline", upstream),
  deleteProxy: (proxyId) => electron.ipcRenderer.invoke("proxies:delete", proxyId),
  // Publish Tasks
  listTasks: () => electron.ipcRenderer.invoke("tasks:list"),
  createTasksBatch: (input) => electron.ipcRenderer.invoke("tasks:createBatch", input),
  resumeTask: (taskId) => electron.ipcRenderer.invoke("tasks:resume", taskId),
  cancelTask: (taskId) => electron.ipcRenderer.invoke("tasks:cancel", taskId),
  retryTask: (taskId) => electron.ipcRenderer.invoke("tasks:retry", taskId),
  deleteTask: (taskId) => electron.ipcRenderer.invoke("tasks:delete", taskId),
  // Online Updater (GitHub Releases OTA)
  getUpdateState: () => electron.ipcRenderer.invoke("updater:getState"),
  checkForUpdates: (silent = false) => electron.ipcRenderer.invoke("updater:check", silent),
  applyUpdate: () => electron.ipcRenderer.invoke("updater:apply"),
  // Kernel & Settings
  getSettings: () => electron.ipcRenderer.invoke("settings:get"),
  updateSettings: (partial) => electron.ipcRenderer.invoke("settings:update", partial),
  getKernelInfo: () => electron.ipcRenderer.invoke("kernel:info"),
  downloadFingerprintChromium: () => electron.ipcRenderer.invoke("kernel:downloadFingerprintChromium"),
  importKernelZip: () => electron.ipcRenderer.invoke("kernel:importZip"),
  // Google Drive
  driveGetStatus: () => electron.ipcRenderer.invoke("drive:getStatus"),
  driveSaveClient: (clientId, clientSecret) => electron.ipcRenderer.invoke("drive:saveClient", clientId, clientSecret),
  driveConnect: () => electron.ipcRenderer.invoke("drive:connect"),
  driveDisconnect: () => electron.ipcRenderer.invoke("drive:disconnect"),
  driveSetAutoClean: (on) => electron.ipcRenderer.invoke("drive:setAutoClean", on),
  driveClearCache: () => electron.ipcRenderer.invoke("drive:clearCache"),
  driveList: (opts) => electron.ipcRenderer.invoke("drive:list", opts),
  driveDownload: (items) => electron.ipcRenderer.invoke("drive:download", items),
  onDriveProgress: (cb) => {
    const handler = (_e, p) => cb(p);
    electron.ipcRenderer.on("event:driveProgress", handler);
    return () => electron.ipcRenderer.removeListener("event:driveProgress", handler);
  },
  // Dialogs & Shell
  pickFiles: (opts) => electron.ipcRenderer.invoke("dialog:pickFiles", opts),
  openExternal: (url) => electron.ipcRenderer.invoke("shell:openExternal", url),
  openDataDir: () => electron.ipcRenderer.invoke("shell:openDataDir"),
  // Real-time event subscriptions
  onProfilesChanged: (cb) => {
    const handler = () => cb();
    electron.ipcRenderer.on("event:profilesChanged", handler);
    return () => electron.ipcRenderer.removeListener("event:profilesChanged", handler);
  },
  onTasksChanged: (cb) => {
    const handler = () => cb();
    electron.ipcRenderer.on("event:tasksChanged", handler);
    return () => electron.ipcRenderer.removeListener("event:tasksChanged", handler);
  },
  onKernelChanged: (cb) => {
    const handler = (_e, info) => cb(info);
    electron.ipcRenderer.on("event:kernelChanged", handler);
    return () => electron.ipcRenderer.removeListener("event:kernelChanged", handler);
  },
  onUpdaterChanged: (cb) => {
    const handler = (_e, state) => cb(state);
    electron.ipcRenderer.on("event:updaterChanged", handler);
    return () => electron.ipcRenderer.removeListener("event:updaterChanged", handler);
  }
};
electron.contextBridge.exposeInMainWorld("matrixApi", matrixApi);
exports.matrixApi = matrixApi;
