"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
const electron = require("electron");
const path = require("path");
const node_sqlite = require("node:sqlite");
const fs = require("fs");
const crypto = require("crypto");
const https = require("https");
const child_process = require("child_process");
const util = require("util");
const http = require("http");
const net = require("net");
const tls = require("tls");
const url = require("url");
const os = require("os");
const DEFAULT_STARTUP_URLS = {
  youtube: ["https://www.google.com"],
  tiktok: ["https://www.google.com"],
  facebook: ["https://www.google.com"],
  multi: ["https://www.google.com"]
};
function generateRandomSeed() {
  return Math.floor(1e8 + Math.random() * 2e9);
}
function buildDefaultFingerprint(platform = "multi", overrides) {
  const osVersions = ["10.0.22631", "10.0.22621", "10.0.19045"];
  const pickedOsVersion = osVersions[Math.floor(Math.random() * osVersions.length)];
  return {
    seed: generateRandomSeed(),
    osPlatform: "windows",
    osVersion: pickedOsVersion,
    brand: "Chrome",
    autoMatchIpLocale: true,
    timezone: "America/New_York",
    language: "en-US",
    acceptLanguage: "en-US,en;q=0.9",
    webrtcPolicy: "proxy_only",
    startupUrls: DEFAULT_STARTUP_URLS[platform] || ["https://www.google.com"],
    ...overrides
  };
}
class LocalDatabase {
  db;
  dataDir;
  constructor(dataDir) {
    this.dataDir = dataDir;
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(path.join(dataDir, "profiles"), { recursive: true });
    fs.mkdirSync(path.join(dataDir, "kernels"), { recursive: true });
    const dbPath = path.join(dataDir, "matrix-browser.sqlite");
    this.db = new node_sqlite.DatabaseSync(dbPath);
    this.initSchema();
  }
  initSchema() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS proxies (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        protocol TEXT NOT NULL,
        host TEXT NOT NULL,
        port INTEGER NOT NULL,
        username TEXT,
        password TEXT,
        last_exit_ip TEXT,
        last_country TEXT,
        last_country_code TEXT,
        last_timezone TEXT,
        last_lang TEXT,
        last_accept_lang TEXT,
        last_latency_ms INTEGER,
        last_checked_at TEXT,
        status TEXT NOT NULL DEFAULT 'untested',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        serial_number INTEGER NOT NULL,
        name TEXT NOT NULL,
        group_name TEXT NOT NULL DEFAULT '默认分组',
        platform TEXT NOT NULL DEFAULT 'youtube',
        account_username TEXT,
        notes TEXT,
        proxy_mode TEXT NOT NULL DEFAULT 'none',
        proxy_id TEXT,
        custom_proxy_json TEXT,
        fingerprint_json TEXT NOT NULL,
        platform_extra_json TEXT NOT NULL DEFAULT '{}',
        last_exit_ip TEXT,
        last_country TEXT,
        last_opened_at TEXT,
        auth_status TEXT NOT NULL DEFAULT 'unknown',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        content_type TEXT NOT NULL,
        media_paths_json TEXT NOT NULL DEFAULT '[]',
        cover_path TEXT,
        platform TEXT NOT NULL,
        profile_id TEXT NOT NULL,
        visibility TEXT NOT NULL DEFAULT 'public',
        scheduled_at TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        waiting_reason TEXT,
        published_url TEXT,
        error_message TEXT,
        logs_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    const cols = this.db.prepare("PRAGMA table_info(profiles)").all();
    const colNames = new Set(cols.map((c) => c.name));
    if (!colNames.has("detected_platforms_json")) {
      this.db.exec("ALTER TABLE profiles ADD COLUMN detected_platforms_json TEXT NOT NULL DEFAULT '[]'");
    }
    if (!colNames.has("detected_accounts_json")) {
      this.db.exec("ALTER TABLE profiles ADD COLUMN detected_accounts_json TEXT NOT NULL DEFAULT '{}'");
    }
  }
  // ==================== Settings ====================
  getSettings() {
    const defaults = {
      maxConcurrentTasks: 2,
      preferredKernel: "system-chrome",
      customKernelPath: "",
      defaultCheckIpBeforeLaunch: true,
      keepBrowserOpenOnFail: true,
      autoCheckUpdate: true,
      updateManifestUrl: "hlhlive0304/matrix-browser-updates",
      cloudDriveDir: "",
      dataDir: this.dataDir
    };
    const stmt = this.db.prepare("SELECT value FROM settings WHERE key = ?");
    const row = stmt.get("app_settings");
    if (!row) return defaults;
    try {
      return { ...defaults, ...JSON.parse(row.value), dataDir: this.dataDir };
    } catch {
      return defaults;
    }
  }
  updateSettings(partial) {
    const merged = { ...this.getSettings(), ...partial, dataDir: this.dataDir };
    const stmt = this.db.prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    );
    stmt.run("app_settings", JSON.stringify(merged));
    return merged;
  }
  // ==================== Proxies ====================
  listProxies() {
    const rows = this.db.prepare("SELECT * FROM proxies ORDER BY created_at DESC").all();
    return rows.map((r) => this.mapProxyRow(r));
  }
  getProxy(id) {
    const row = this.db.prepare("SELECT * FROM proxies WHERE id = ?").get(id);
    return row ? this.mapProxyRow(row) : void 0;
  }
  createProxy(input) {
    const id = crypto.randomUUID();
    const createdAt = (/* @__PURE__ */ new Date()).toISOString();
    this.db.prepare(
      `INSERT INTO proxies (id, name, protocol, host, port, username, password, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'untested', ?)`
    ).run(
      id,
      input.name,
      input.protocol,
      input.host.trim(),
      Number(input.port),
      input.username || null,
      input.password || null,
      createdAt
    );
    return this.getProxy(id);
  }
  updateProxyCheck(id, update) {
    const existing = this.getProxy(id);
    if (!existing) return void 0;
    const merged = { ...existing, ...update };
    this.db.prepare(
      `UPDATE proxies SET
          name = ?, protocol = ?, host = ?, port = ?, username = ?, password = ?,
          last_exit_ip = ?, last_country = ?, last_country_code = ?,
          last_timezone = ?, last_lang = ?, last_accept_lang = ?,
          last_latency_ms = ?, last_checked_at = ?, status = ?
         WHERE id = ?`
    ).run(
      merged.name,
      merged.protocol,
      merged.host,
      merged.port,
      merged.username || null,
      merged.password || null,
      merged.lastExitIp || null,
      merged.lastCountry || null,
      merged.lastCountryCode || null,
      merged.lastTimezone || null,
      merged.lastLang || null,
      merged.lastAcceptLang || null,
      merged.lastLatencyMs ?? null,
      merged.lastCheckedAt || null,
      merged.status,
      id
    );
    return this.getProxy(id);
  }
  deleteProxy(id) {
    this.db.prepare("UPDATE profiles SET proxy_mode = 'none', proxy_id = NULL WHERE proxy_id = ?").run(id);
    this.db.prepare("DELETE FROM proxies WHERE id = ?").run(id);
  }
  mapProxyRow(r) {
    return {
      id: String(r.id),
      name: String(r.name),
      protocol: r.protocol,
      host: String(r.host),
      port: Number(r.port),
      username: r.username ? String(r.username) : void 0,
      password: r.password ? String(r.password) : void 0,
      lastExitIp: r.last_exit_ip ? String(r.last_exit_ip) : void 0,
      lastCountry: r.last_country ? String(r.last_country) : void 0,
      lastCountryCode: r.last_country_code ? String(r.last_country_code) : void 0,
      lastTimezone: r.last_timezone ? String(r.last_timezone) : void 0,
      lastLang: r.last_lang ? String(r.last_lang) : void 0,
      lastAcceptLang: r.last_accept_lang ? String(r.last_accept_lang) : void 0,
      lastLatencyMs: r.last_latency_ms !== null && r.last_latency_ms !== void 0 ? Number(r.last_latency_ms) : void 0,
      lastCheckedAt: r.last_checked_at ? String(r.last_checked_at) : void 0,
      status: r.status || "untested",
      createdAt: String(r.created_at)
    };
  }
  // ==================== Profiles ====================
  listProfiles() {
    const rows = this.db.prepare("SELECT * FROM profiles ORDER BY serial_number DESC").all();
    return rows.map((r) => this.mapProfileRow(r));
  }
  getProfile(id) {
    const row = this.db.prepare("SELECT * FROM profiles WHERE id = ?").get(id);
    return row ? this.mapProfileRow(row) : void 0;
  }
  getProfileUserDataDir(profileId) {
    const dir = path.join(this.dataDir, "profiles", profileId);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  createProfile(input) {
    const id = crypto.randomUUID();
    const maxRow = this.db.prepare("SELECT COALESCE(MAX(serial_number), 0) AS max_sn FROM profiles").get();
    const serialNumber = (maxRow?.max_sn || 0) + 1;
    const platform = input.platform || "multi";
    const fingerprint = buildDefaultFingerprint(platform, input.fingerprint);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    this.db.prepare(
      `INSERT INTO profiles (
          id, serial_number, name, group_name, platform, account_username, notes,
          proxy_mode, proxy_id, custom_proxy_json, fingerprint_json, platform_extra_json,
          auth_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?, ?)`
    ).run(
      id,
      serialNumber,
      input.name.trim() || `环境 #${serialNumber}`,
      input.groupName?.trim() || "默认分组",
      platform,
      input.accountUsername?.trim() || null,
      input.notes?.trim() || null,
      input.proxyMode || "none",
      input.proxyId || null,
      input.customProxy ? JSON.stringify(input.customProxy) : null,
      JSON.stringify(fingerprint),
      JSON.stringify(input.platformExtra || {}),
      now,
      now
    );
    this.getProfileUserDataDir(id);
    return this.getProfile(id);
  }
  updateProfile(input) {
    const existing = this.getProfile(input.id);
    if (!existing) return void 0;
    const mergedFp = input.fingerprint ? { ...existing.fingerprint, ...input.fingerprint } : existing.fingerprint;
    const mergedExtra = input.platformExtra ? { ...existing.platformExtra, ...input.platformExtra } : existing.platformExtra;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    this.db.prepare(
      `UPDATE profiles SET
          name = ?, group_name = ?, platform = ?, account_username = ?, notes = ?,
          proxy_mode = ?, proxy_id = ?, custom_proxy_json = ?,
          fingerprint_json = ?, platform_extra_json = ?, auth_status = ?, updated_at = ?
         WHERE id = ?`
    ).run(
      input.name !== void 0 ? input.name.trim() : existing.name,
      input.groupName !== void 0 ? input.groupName.trim() : existing.groupName,
      input.platform !== void 0 ? input.platform : existing.platform,
      input.accountUsername !== void 0 ? input.accountUsername || null : existing.accountUsername || null,
      input.notes !== void 0 ? input.notes || null : existing.notes || null,
      input.proxyMode !== void 0 ? input.proxyMode : existing.proxyMode,
      input.proxyId !== void 0 ? input.proxyId || null : existing.proxyId || null,
      input.customProxy !== void 0 ? input.customProxy ? JSON.stringify(input.customProxy) : null : existing.customProxy ? JSON.stringify(existing.customProxy) : null,
      JSON.stringify(mergedFp),
      JSON.stringify(mergedExtra),
      input.authStatus !== void 0 ? input.authStatus : existing.authStatus,
      now,
      input.id
    );
    return this.getProfile(input.id);
  }
  recordProfileLaunchMeta(id, meta) {
    const existing = this.getProfile(id);
    if (!existing) return;
    const fp = { ...existing.fingerprint };
    if (fp.autoMatchIpLocale) {
      if (meta.timezone) fp.timezone = meta.timezone;
      if (meta.lang) fp.language = meta.lang;
      if (meta.acceptLang) fp.acceptLanguage = meta.acceptLang;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    this.db.prepare(
      `UPDATE profiles SET
          last_exit_ip = COALESCE(?, last_exit_ip),
          last_country = COALESCE(?, last_country),
          fingerprint_json = ?,
          last_opened_at = ?,
          updated_at = ?
         WHERE id = ?`
    ).run(meta.exitIp || null, meta.country || null, JSON.stringify(fp), now, now, id);
  }
  /**
   * Automatically persist newly discovered logged-in platform & account handle/name when the user signs in
   * inside the manual environment browser window.
   */
  recordDetectedPlatformAuth(profileId, platform, accountLabel, extraPatch) {
    const existing = this.getProfile(profileId);
    if (!existing) return false;
    const platformsSet = new Set(existing.detectedPlatforms || []);
    const prevSize = platformsSet.size;
    platformsSet.add(platform);
    const nextAccounts = { ...existing.detectedAccounts || {} };
    let accountChanged = false;
    if (accountLabel && accountLabel.trim() && nextAccounts[platform] !== accountLabel.trim()) {
      nextAccounts[platform] = accountLabel.trim();
      accountChanged = true;
    }
    const nextExtra = { ...existing.platformExtra || {} };
    let extraChanged = false;
    if (extraPatch) {
      for (const [k, v] of Object.entries(extraPatch)) {
        if (v && nextExtra[k] !== v) {
          nextExtra[k] = v;
          extraChanged = true;
        }
      }
    }
    if (platformsSet.size === prevSize && !accountChanged && !extraChanged && existing.authStatus === "logged_in") {
      return false;
    }
    const summaryNotes = Object.entries(nextAccounts).map(([p, acc]) => `${p === "youtube" ? "YT" : p === "tiktok" ? "TK" : "FB"}:${acc}`).join(" | ");
    const now = (/* @__PURE__ */ new Date()).toISOString();
    this.db.prepare(
      `UPDATE profiles SET
          detected_platforms_json = ?,
          detected_accounts_json = ?,
          platform_extra_json = ?,
          account_username = COALESCE(?, account_username),
          auth_status = 'logged_in',
          updated_at = ?
         WHERE id = ?`
    ).run(
      JSON.stringify(Array.from(platformsSet)),
      JSON.stringify(nextAccounts),
      JSON.stringify(nextExtra),
      summaryNotes || null,
      now,
      profileId
    );
    return true;
  }
  deleteProfile(id) {
    this.db.prepare("DELETE FROM tasks WHERE profile_id = ?").run(id);
    this.db.prepare("DELETE FROM profiles WHERE id = ?").run(id);
  }
  mapProfileRow(r) {
    let customProxy;
    if (r.custom_proxy_json) {
      try {
        customProxy = JSON.parse(String(r.custom_proxy_json));
      } catch {
        customProxy = void 0;
      }
    }
    let fingerprint;
    try {
      fingerprint = JSON.parse(String(r.fingerprint_json));
    } catch {
      fingerprint = buildDefaultFingerprint(String(r.platform || "youtube"));
    }
    let platformExtra = {};
    if (r.platform_extra_json) {
      try {
        platformExtra = JSON.parse(String(r.platform_extra_json));
      } catch {
        platformExtra = {};
      }
    }
    let detectedPlatforms = [];
    if (r.detected_platforms_json) {
      try {
        const arr = JSON.parse(String(r.detected_platforms_json));
        if (Array.isArray(arr)) detectedPlatforms = arr.map(String);
      } catch {
        detectedPlatforms = [];
      }
    }
    let detectedAccounts = {};
    if (r.detected_accounts_json) {
      try {
        detectedAccounts = JSON.parse(String(r.detected_accounts_json)) || {};
      } catch {
        detectedAccounts = {};
      }
    }
    return {
      id: String(r.id),
      serialNumber: Number(r.serial_number),
      name: String(r.name),
      groupName: String(r.group_name),
      platform: String(r.platform),
      accountUsername: r.account_username ? String(r.account_username) : void 0,
      notes: r.notes ? String(r.notes) : void 0,
      proxyMode: r.proxy_mode || "none",
      proxyId: r.proxy_id ? String(r.proxy_id) : void 0,
      customProxy,
      fingerprint,
      platformExtra,
      detectedPlatforms,
      detectedAccounts,
      lastExitIp: r.last_exit_ip ? String(r.last_exit_ip) : void 0,
      lastCountry: r.last_country ? String(r.last_country) : void 0,
      lastOpenedAt: r.last_opened_at ? String(r.last_opened_at) : void 0,
      authStatus: r.auth_status || "unknown",
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    };
  }
  // ==================== Publish Tasks ====================
  listTasks() {
    const rows = this.db.prepare(
      `SELECT t.*, p.name AS profile_name
         FROM tasks t
         LEFT JOIN profiles p ON p.id = t.profile_id
         ORDER BY t.created_at DESC`
    ).all();
    return rows.map((r) => this.mapTaskRow(r));
  }
  getTask(id) {
    const row = this.db.prepare(
      `SELECT t.*, p.name AS profile_name
         FROM tasks t
         LEFT JOIN profiles p ON p.id = t.profile_id
         WHERE t.id = ?`
    ).get(id);
    return row ? this.mapTaskRow(row) : void 0;
  }
  createTask(input) {
    const id = crypto.randomUUID();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const isFutureSchedule = input.scheduledAt && new Date(input.scheduledAt).getTime() > Date.now() + 5e3;
    const initialStatus = isFutureSchedule ? "scheduled" : "pending";
    const initialLog = [
      {
        time: now,
        level: "info",
        message: isFutureSchedule ? `任务已创建，计划于 ${new Date(input.scheduledAt).toLocaleString("zh-CN")} 自动执行` : "任务已加入待执行发布队列"
      }
    ];
    this.db.prepare(
      `INSERT INTO tasks (
          id, title, description, tags_json, content_type, media_paths_json, cover_path,
          platform, profile_id, visibility, scheduled_at, status, logs_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.title,
      input.description,
      JSON.stringify(input.tags || []),
      input.contentType,
      JSON.stringify(input.mediaPaths || []),
      input.coverPath || null,
      input.platform,
      input.profileId,
      input.visibility || "public",
      input.scheduledAt || null,
      initialStatus,
      JSON.stringify(initialLog),
      now,
      now
    );
    return this.getTask(id);
  }
  updateTaskStatus(id, patch) {
    const existing = this.getTask(id);
    if (!existing) return void 0;
    const logs = [...existing.logs];
    if (patch.appendLog) {
      logs.push({
        time: (/* @__PURE__ */ new Date()).toISOString(),
        level: patch.appendLog.level,
        message: patch.appendLog.message
      });
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    this.db.prepare(
      `UPDATE tasks SET
          status = ?,
          waiting_reason = ?,
          published_url = ?,
          error_message = ?,
          logs_json = ?,
          updated_at = ?
         WHERE id = ?`
    ).run(
      patch.status ?? existing.status,
      patch.waitingReason !== void 0 ? patch.waitingReason : existing.waitingReason || null,
      patch.publishedUrl !== void 0 ? patch.publishedUrl : existing.publishedUrl || null,
      patch.errorMessage !== void 0 ? patch.errorMessage : existing.errorMessage || null,
      JSON.stringify(logs),
      now,
      id
    );
    return this.getTask(id);
  }
  deleteTask(id) {
    this.db.prepare("DELETE FROM tasks WHERE id = ?").run(id);
  }
  mapTaskRow(r) {
    const safeParse = (raw, fallback) => {
      if (!raw) return fallback;
      try {
        return JSON.parse(String(raw));
      } catch {
        return fallback;
      }
    };
    return {
      id: String(r.id),
      title: String(r.title),
      description: String(r.description || ""),
      tags: safeParse(r.tags_json, []),
      contentType: r.content_type,
      mediaPaths: safeParse(r.media_paths_json, []),
      coverPath: r.cover_path ? String(r.cover_path) : void 0,
      platform: String(r.platform),
      profileId: String(r.profile_id),
      profileName: r.profile_name ? String(r.profile_name) : void 0,
      visibility: r.visibility || "public",
      scheduledAt: r.scheduled_at ? String(r.scheduled_at) : void 0,
      status: r.status || "pending",
      waitingReason: r.waiting_reason ? String(r.waiting_reason) : void 0,
      publishedUrl: r.published_url ? String(r.published_url) : void 0,
      errorMessage: r.error_message ? String(r.error_message) : void 0,
      logs: safeParse(r.logs_json, []),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    };
  }
}
const execFileAsync$4 = util.promisify(child_process.execFile);
const SYSTEM_CHROME_CANDIDATES = [
  process.env["PROGRAMFILES"] ? path.join(process.env["PROGRAMFILES"], "Google", "Chrome", "Application", "chrome.exe") : "",
  process.env["PROGRAMFILES(X86)"] ? path.join(process.env["PROGRAMFILES(X86)"], "Google", "Chrome", "Application", "chrome.exe") : "",
  process.env["LOCALAPPDATA"] ? path.join(process.env["LOCALAPPDATA"], "Google", "Chrome", "Application", "chrome.exe") : ""
].filter(Boolean);
function findChromeExecutableRecursively(rootDir, maxDepth = 4) {
  if (!fs.existsSync(rootDir) || maxDepth < 0) return void 0;
  const direct = path.join(rootDir, "chrome.exe");
  if (fs.existsSync(direct)) return direct;
  try {
    const entries = fs.readdirSync(rootDir);
    for (const entry of entries) {
      const full = path.join(rootDir, entry);
      try {
        if (fs.statSync(full).isDirectory()) {
          const found = findChromeExecutableRecursively(full, maxDepth - 1);
          if (found) return found;
        }
      } catch {
      }
    }
  } catch {
  }
  return void 0;
}
class KernelManager {
  kernelsDir;
  fpKernelDir;
  downloadState = {
    downloading: false,
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    statusText: "未开始"
  };
  onStateChange;
  constructor(dataDir, onStateChange) {
    this.kernelsDir = path.join(dataDir, "kernels");
    this.fpKernelDir = path.join(this.kernelsDir, "fingerprint-chromium");
    fs.mkdirSync(this.fpKernelDir, { recursive: true });
    this.onStateChange = onStateChange;
  }
  getKernelInfo(settings) {
    const fpExe = findChromeExecutableRecursively(this.fpKernelDir);
    let fpVersion;
    const verFile = path.join(this.fpKernelDir, "version.txt");
    if (fs.existsSync(verFile)) {
      try {
        fpVersion = fs.readFileSync(verFile, "utf8").trim();
      } catch {
        fpVersion = void 0;
      }
    }
    const customExe = settings.customKernelPath && fs.existsSync(settings.customKernelPath) ? settings.customKernelPath : void 0;
    const sysChrome = SYSTEM_CHROME_CANDIDATES.find((p) => fs.existsSync(p));
    let activeEngine = "none";
    let activeExecutablePath;
    if (settings.preferredKernel === "fingerprint-chromium" && fpExe) {
      activeEngine = "fingerprint-chromium";
      activeExecutablePath = fpExe;
    } else if (settings.preferredKernel === "custom" && customExe) {
      activeEngine = "custom-binary";
      activeExecutablePath = customExe;
    } else if (settings.preferredKernel === "system-chrome" && sysChrome) {
      activeEngine = "system-chrome";
      activeExecutablePath = sysChrome;
    } else {
      if (fpExe) {
        activeEngine = "fingerprint-chromium";
        activeExecutablePath = fpExe;
      } else if (customExe) {
        activeEngine = "custom-binary";
        activeExecutablePath = customExe;
      } else if (sysChrome) {
        activeEngine = "system-chrome";
        activeExecutablePath = sysChrome;
      }
    }
    return {
      activeEngine,
      activeExecutablePath,
      fingerprintChromiumInstalled: Boolean(fpExe),
      fingerprintChromiumPath: fpExe,
      fingerprintChromiumVersion: fpVersion,
      customBinaryPath: customExe,
      systemChromePath: sysChrome,
      downloadState: { ...this.downloadState }
    };
  }
  /**
   * Import a locally downloaded fingerprint-chromium .zip archive and extract it into kernels/fingerprint-chromium
   */
  async importLocalZipArchive(zipPath, settings) {
    if (!fs.existsSync(zipPath)) {
      throw new Error("所选压缩包文件不存在");
    }
    this.updateDownloadState(
      {
        downloading: true,
        percent: 50,
        downloadedBytes: 0,
        totalBytes: 0,
        statusText: "正在解压本地反指纹内核压缩包...",
        error: void 0
      },
      settings
    );
    try {
      await this.extractArchive(zipPath, this.fpKernelDir);
      const exe = findChromeExecutableRecursively(this.fpKernelDir);
      if (!exe) {
        throw new Error("解压完成但未在压缩包内找到 chrome.exe，请确认压缩包是否为 Windows 版 Chromium 内核");
      }
      fs.writeFileSync(path.join(this.fpKernelDir, "version.txt"), "local-import", "utf8");
      this.updateDownloadState(
        {
          downloading: false,
          percent: 100,
          downloadedBytes: 0,
          totalBytes: 0,
          statusText: "本地反指纹内核导入成功"
        },
        settings
      );
      return this.getKernelInfo(settings);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.updateDownloadState(
        {
          downloading: false,
          percent: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          statusText: "导入失败",
          error: msg
        },
        settings
      );
      throw err;
    }
  }
  /**
   * Automatically query latest release of `adryfish/fingerprint-chromium` on GitHub and download Windows x64 archive.
   */
  async downloadFingerprintChromium(settings) {
    if (this.downloadState.downloading) {
      throw new Error("内核正在下载中，请勿重复点击");
    }
    this.updateDownloadState(
      {
        downloading: true,
        percent: 2,
        downloadedBytes: 0,
        totalBytes: 0,
        statusText: "正在查询 GitHub 最新版 fingerprint-chromium Windows 内核...",
        error: void 0
      },
      settings
    );
    const archiveTempPath = path.join(this.kernelsDir, "fp-chromium-temp.zip");
    try {
      const release = await this.fetchJson(
        "https://api.github.com/repos/adryfish/fingerprint-chromium/releases/latest"
      );
      const tagName = String(release.tag_name || "latest");
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const zipAsset = assets.find((a) => {
        const name = String(a.name || "").toLowerCase();
        return name.endsWith(".zip") && (name.includes("win") || name.includes("x64"));
      });
      if (!zipAsset || !zipAsset.browser_download_url) {
        throw new Error(
          "当前 GitHub Release 未包含可直接免安装解压的 .zip 包（部分版本仅提供 .7z 或安装器），请前往 GitHub 下载解压后点击「选择本地内核 chrome.exe」直接挂载"
        );
      }
      const downloadUrl = String(zipAsset.browser_download_url);
      await this.downloadFileWithProgress(downloadUrl, archiveTempPath, settings);
      this.updateDownloadState(
        {
          ...this.downloadState,
          downloading: true,
          percent: 96,
          statusText: "下载完成，正在使用系统 tar 高速解压内核..."
        },
        settings
      );
      await this.extractArchive(archiveTempPath, this.fpKernelDir);
      try {
        fs.unlinkSync(archiveTempPath);
      } catch {
      }
      const exe = findChromeExecutableRecursively(this.fpKernelDir);
      if (!exe) {
        throw new Error("解压后未找到 chrome.exe");
      }
      fs.writeFileSync(path.join(this.fpKernelDir, "version.txt"), tagName, "utf8");
      this.updateDownloadState(
        {
          downloading: false,
          percent: 100,
          downloadedBytes: this.downloadState.totalBytes,
          totalBytes: this.downloadState.totalBytes,
          statusText: `fingerprint-chromium (${tagName}) 安装就绪`
        },
        settings
      );
      return this.getKernelInfo(settings);
    } catch (err) {
      try {
        if (fs.existsSync(archiveTempPath)) fs.unlinkSync(archiveTempPath);
      } catch {
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.updateDownloadState(
        {
          downloading: false,
          percent: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          statusText: "下载失败",
          error: msg
        },
        settings
      );
      throw err;
    }
  }
  async extractArchive(zipPath, destDir) {
    fs.mkdirSync(destDir, { recursive: true });
    try {
      await execFileAsync$4("tar.exe", ["-xf", zipPath, "-C", destDir]);
    } catch {
      await execFileAsync$4("powershell.exe", [
        "-NoProfile",
        "-Command",
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`
      ]);
    }
  }
  updateDownloadState(next, settings) {
    this.downloadState = next;
    this.onStateChange?.(this.getKernelInfo(settings));
  }
  fetchJson(url2) {
    return new Promise((resolve, reject) => {
      const req = https.get(
        url2,
        {
          headers: {
            "User-Agent": "MatrixBrowser-KernelManager/1.0",
            Accept: "application/vnd.github+json"
          }
        },
        (res) => {
          if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            this.fetchJson(res.headers.location).then(resolve).catch(reject);
            return;
          }
          if (res.statusCode !== 200) {
            reject(new Error(`GitHub API 请求失败 (HTTP ${res.statusCode})`));
            return;
          }
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            } catch (e) {
              reject(e);
            }
          });
        }
      );
      req.setTimeout(15e3, () => req.destroy(new Error("连接 GitHub 超时")));
      req.on("error", reject);
    });
  }
  downloadFileWithProgress(url2, destPath, settings) {
    return new Promise((resolve, reject) => {
      const doGet = (currentUrl) => {
        const req = https.get(
          currentUrl,
          { headers: { "User-Agent": "MatrixBrowser-KernelManager/1.0" } },
          (res) => {
            if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
              doGet(res.headers.location);
              return;
            }
            if (res.statusCode !== 200) {
              reject(new Error(`下载返回 HTTP ${res.statusCode}`));
              return;
            }
            const total = Number(res.headers["content-length"] || 0);
            let downloaded = 0;
            let lastEmit = 0;
            const file = fs.createWriteStream(destPath);
            res.on("data", (chunk) => {
              downloaded += chunk.length;
              const now = Date.now();
              if (now - lastEmit > 300) {
                lastEmit = now;
                const pct = total > 0 ? Math.min(95, Math.round(downloaded / total * 95)) : 50;
                const mb = (downloaded / 1048576).toFixed(1);
                const totalMb = total > 0 ? (total / 1048576).toFixed(1) : "?";
                this.updateDownloadState(
                  {
                    downloading: true,
                    percent: pct,
                    downloadedBytes: downloaded,
                    totalBytes: total,
                    statusText: `正在下载反指纹内核: ${mb} MB / ${totalMb} MB`
                  },
                  settings
                );
              }
            });
            res.pipe(file);
            file.on("finish", () => {
              file.close(() => resolve());
            });
            file.on("error", reject);
          }
        );
        req.on("error", reject);
      };
      doGet(url2);
    });
  }
}
const COUNTRY_LOCALE_MAP = {
  US: { lang: "en-US", acceptLang: "en-US,en;q=0.9" },
  GB: { lang: "en-GB", acceptLang: "en-GB,en-US;q=0.9,en;q=0.8" },
  CA: { lang: "en-CA", acceptLang: "en-CA,en-US;q=0.9,en;q=0.8" },
  AU: { lang: "en-AU", acceptLang: "en-AU,en-US;q=0.9,en;q=0.8" },
  NZ: { lang: "en-NZ", acceptLang: "en-NZ,en;q=0.9" },
  SG: { lang: "en-SG", acceptLang: "en-SG,en;q=0.9,zh-SG;q=0.8" },
  PH: { lang: "en-PH", acceptLang: "en-PH,en-US;q=0.9,en;q=0.8" },
  IN: { lang: "en-IN", acceptLang: "en-IN,en-GB;q=0.9,en;q=0.8" },
  MY: { lang: "ms-MY", acceptLang: "en-MY,en;q=0.9,ms-MY;q=0.8" },
  JP: { lang: "ja-JP", acceptLang: "ja-JP,ja;q=0.9,en-US;q=0.8,en;q=0.7" },
  KR: { lang: "ko-KR", acceptLang: "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7" },
  TW: { lang: "zh-TW", acceptLang: "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7" },
  HK: { lang: "zh-HK", acceptLang: "zh-HK,zh-TW;q=0.9,en-US;q=0.8,en;q=0.7" },
  TH: { lang: "th-TH", acceptLang: "th-TH,th;q=0.9,en-US;q=0.8,en;q=0.7" },
  VN: { lang: "vi-VN", acceptLang: "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7" },
  ID: { lang: "id-ID", acceptLang: "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7" },
  DE: { lang: "de-DE", acceptLang: "de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7" },
  FR: { lang: "fr-FR", acceptLang: "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7" },
  ES: { lang: "es-ES", acceptLang: "es-ES,es;q=0.9,en-US;q=0.8,en;q=0.7" },
  MX: { lang: "es-MX", acceptLang: "es-MX,es;q=0.9,en-US;q=0.8,en;q=0.7" },
  AR: { lang: "es-AR", acceptLang: "es-AR,es;q=0.9,en;q=0.8" },
  CO: { lang: "es-CO", acceptLang: "es-CO,es;q=0.9,en;q=0.8" },
  BR: { lang: "pt-BR", acceptLang: "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7" },
  PT: { lang: "pt-PT", acceptLang: "pt-PT,pt;q=0.9,en;q=0.8" },
  IT: { lang: "it-IT", acceptLang: "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7" },
  NL: { lang: "nl-NL", acceptLang: "nl-NL,nl;q=0.9,en-US;q=0.8,en;q=0.7" },
  PL: { lang: "pl-PL", acceptLang: "pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7" },
  RU: { lang: "ru-RU", acceptLang: "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7" },
  TR: { lang: "tr-TR", acceptLang: "tr-TR,tr;q=0.9,en-US;q=0.8" },
  AE: { lang: "ar-AE", acceptLang: "en-AE,en;q=0.9,ar-AE;q=0.8" }
};
function deriveLocaleFromCountry(countryCode) {
  if (!countryCode) return { lang: "en-US", acceptLang: "en-US,en;q=0.9" };
  const upper = countryCode.toUpperCase();
  return COUNTRY_LOCALE_MAP[upper] || { lang: "en-US", acceptLang: "en-US,en;q=0.9" };
}
function connectSocks5Tunnel(upstream, targetHost, targetPort, timeoutMs = 15e3) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: upstream.host, port: upstream.port });
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err);
    };
    socket.setTimeout(timeoutMs, () => fail(new Error("SOCKS5 代理连接超时")));
    socket.once("error", fail);
    const readBytes = (minLen) => new Promise((res, rej) => {
      const onData = () => {
        if (socket.readableLength >= minLen) {
          cleanup();
          const chunk = socket.read(minLen);
          res(chunk);
        }
      };
      const onClose = () => {
        cleanup();
        rej(new Error("SOCKS5 握手期间连接意外断开"));
      };
      const cleanup = () => {
        socket.off("readable", onData);
        socket.off("close", onClose);
      };
      socket.on("readable", onData);
      socket.once("close", onClose);
      onData();
    });
    socket.once("connect", async () => {
      try {
        const hasAuth = Boolean(upstream.username || upstream.password);
        socket.write(hasAuth ? Buffer.from([5, 2, 0, 2]) : Buffer.from([5, 1, 0]));
        const methodReply = await readBytes(2);
        if (methodReply[0] !== 5) {
          throw new Error("无效的 SOCKS5 协议响应");
        }
        if (methodReply[1] === 2) {
          const uBuf = Buffer.from(upstream.username || "", "utf8");
          const pBuf = Buffer.from(upstream.password || "", "utf8");
          const authPacket = Buffer.concat([
            Buffer.from([1, uBuf.length]),
            uBuf,
            Buffer.from([pBuf.length]),
            pBuf
          ]);
          socket.write(authPacket);
          const authReply = await readBytes(2);
          if (authReply[1] !== 0) {
            throw new Error("SOCKS5 代理账号或密码认证失败");
          }
        } else if (methodReply[1] !== 0) {
          throw new Error("SOCKS5 代理服务器拒绝了认证方式");
        }
        const portBuf = Buffer.alloc(2);
        portBuf.writeUInt16BE(targetPort, 0);
        let addrPayload;
        if (net.isIPv4(targetHost)) {
          const octets = targetHost.split(".").map((n) => Number(n));
          addrPayload = Buffer.from([1, ...octets]);
        } else {
          const hostBuf = Buffer.from(targetHost, "utf8");
          addrPayload = Buffer.concat([Buffer.from([3, hostBuf.length]), hostBuf]);
        }
        socket.write(Buffer.concat([Buffer.from([5, 1, 0]), addrPayload, portBuf]));
        const respHead = await readBytes(4);
        if (respHead[1] !== 0) {
          throw new Error(`SOCKS5 目标连接失败 (状态码: 0x${respHead[1].toString(16)})`);
        }
        const atyp = respHead[3];
        if (atyp === 1) {
          await readBytes(4 + 2);
        } else if (atyp === 3) {
          const lenBuf = await readBytes(1);
          await readBytes(lenBuf[0] + 2);
        } else if (atyp === 4) {
          await readBytes(16 + 2);
        }
        socket.setTimeout(0);
        settled = true;
        resolve(socket);
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)));
      }
    });
  });
}
function connectHttpProxyTunnel(upstream, targetHost, targetPort, timeoutMs = 15e3) {
  return new Promise((resolve, reject) => {
    const socket = upstream.protocol === "https" ? tls.connect({ host: upstream.host, port: upstream.port, rejectUnauthorized: false }) : net.connect({ host: upstream.host, port: upstream.port });
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err);
    };
    socket.setTimeout(timeoutMs, () => fail(new Error("HTTP 代理连接超时")));
    socket.once("error", fail);
    const connectEvent = upstream.protocol === "https" ? "secureConnect" : "connect";
    socket.once(connectEvent, () => {
      const headers = [
        `CONNECT ${targetHost}:${targetPort} HTTP/1.1`,
        `Host: ${targetHost}:${targetPort}`,
        "Proxy-Connection: keep-alive"
      ];
      if (upstream.username || upstream.password) {
        const token = Buffer.from(
          `${upstream.username || ""}:${upstream.password || ""}`,
          "utf8"
        ).toString("base64");
        headers.push(`Proxy-Authorization: Basic ${token}`);
      }
      socket.write(headers.join("\r\n") + "\r\n\r\n");
      let rawHeader = Buffer.alloc(0);
      const onData = (chunk) => {
        rawHeader = Buffer.concat([rawHeader, chunk]);
        const headerEnd = rawHeader.indexOf("\r\n\r\n");
        if (headerEnd !== -1) {
          socket.off("data", onData);
          const statusLine = rawHeader.subarray(0, rawHeader.indexOf("\r\n")).toString("utf8");
          const match = statusLine.match(/^HTTP\/\d\.\d\s+(\d+)/i);
          const statusCode = match ? Number(match[1]) : 0;
          if (statusCode !== 200) {
            fail(
              new Error(
                statusCode === 407 ? "HTTP 代理账号密码认证失败 (407)" : `HTTP 代理握手失败: ${statusLine}`
              )
            );
            return;
          }
          const leftover = rawHeader.subarray(headerEnd + 4);
          if (leftover.length > 0) {
            socket.unshift(leftover);
          }
          socket.setTimeout(0);
          settled = true;
          resolve(socket);
        }
      };
      socket.on("data", onData);
    });
  });
}
function openUpstreamTunnel(upstream, targetHost, targetPort, timeoutMs = 15e3) {
  if (upstream.protocol === "socks5") {
    return connectSocks5Tunnel(upstream, targetHost, targetPort, timeoutMs);
  }
  return connectHttpProxyTunnel(upstream, targetHost, targetPort, timeoutMs);
}
class ProxyBridgeManager {
  bridges = /* @__PURE__ */ new Map();
  /**
   * Spin up a local loopback HTTP/CONNECT proxy on 127.0.0.1:<randomPort>
   * that transparently bridges traffic to an authenticated SOCKS5/HTTP/HTTPS upstream.
   */
  async ensureBridge(key, upstream) {
    await this.stopBridge(key);
    const sockets = /* @__PURE__ */ new Set();
    const server = http.createServer(async (req, res) => {
      try {
        const parsed = new url.URL(req.url || "/");
        const targetHost = parsed.hostname;
        const targetPort = Number(parsed.port) || 80;
        const upstreamSocket = await openUpstreamTunnel(upstream, targetHost, targetPort);
        sockets.add(upstreamSocket);
        upstreamSocket.once("close", () => sockets.delete(upstreamSocket));
        const pathAndQuery = (parsed.pathname || "/") + (parsed.search || "");
        const headerLines = [`${req.method} ${pathAndQuery} HTTP/1.1`];
        for (const [k, v] of Object.entries(req.headers)) {
          if (k.toLowerCase().startsWith("proxy-")) continue;
          if (Array.isArray(v)) {
            for (const item of v) headerLines.push(`${k}: ${item}`);
          } else if (v !== void 0) {
            headerLines.push(`${k}: ${v}`);
          }
        }
        upstreamSocket.write(headerLines.join("\r\n") + "\r\n\r\n");
        req.pipe(upstreamSocket);
        upstreamSocket.pipe(res.socket);
      } catch (err) {
        res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(`Proxy Bridge Error: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
    server.on("connect", async (req, clientSocket, head) => {
      const rawUrl = req.url || "";
      const idx = rawUrl.lastIndexOf(":");
      const targetHost = idx > 0 ? rawUrl.slice(0, idx) : rawUrl;
      const targetPort = idx > 0 ? Number(rawUrl.slice(idx + 1)) || 443 : 443;
      try {
        const upstreamSocket = await openUpstreamTunnel(upstream, targetHost, targetPort);
        sockets.add(upstreamSocket);
        upstreamSocket.once("close", () => sockets.delete(upstreamSocket));
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head && head.length > 0) {
          upstreamSocket.write(head);
        }
        upstreamSocket.pipe(clientSocket);
        clientSocket.pipe(upstreamSocket);
        clientSocket.on("error", () => upstreamSocket.destroy());
        upstreamSocket.on("error", () => clientSocket.destroy());
      } catch {
        clientSocket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n");
        clientSocket.destroy();
      }
    });
    server.on("connection", (sock) => {
      sockets.add(sock);
      sock.once("close", () => sockets.delete(sock));
    });
    const localPort = await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          resolve(addr.port);
        } else {
          reject(new Error("无法绑定本地代理桥接端口"));
        }
      });
    });
    this.bridges.set(key, { server, localPort, sockets });
    return localPort;
  }
  async stopBridge(key) {
    const existing = this.bridges.get(key);
    if (!existing) return;
    this.bridges.delete(key);
    for (const s of existing.sockets) {
      s.destroy();
    }
    await new Promise((resolve) => existing.server.close(() => resolve()));
  }
  async stopAll() {
    const keys = Array.from(this.bridges.keys());
    await Promise.all(keys.map((k) => this.stopBridge(k)));
  }
  /**
   * Verify upstream proxy connectivity and detect exit IP, country, IANA timezone, and matching locales.
   */
  async checkProxy(upstream) {
    const startTime = Date.now();
    try {
      const data = await this.fetchJsonViaUpstream(upstream, "https://ipwho.is/", 12e3);
      if (data && data.success !== false && data.ip) {
        const latencyMs = Date.now() - startTime;
        const countryCode = String(data.country_code || "US");
        const timezone = (data.timezone && typeof data.timezone === "object" ? String(data.timezone.id || "") : "") || "America/New_York";
        const { lang, acceptLang } = deriveLocaleFromCountry(countryCode);
        return {
          ok: true,
          exitIp: String(data.ip),
          country: String(data.country || countryCode),
          countryCode,
          city: data.city ? String(data.city) : void 0,
          isp: data.connection && typeof data.connection === "object" ? String(data.connection.isp || "") : void 0,
          timezone,
          lang,
          acceptLang,
          latencyMs
        };
      }
      throw new Error("主探测节点未返回有效 IP 数据，尝试备用节点");
    } catch (primaryErr) {
      try {
        const fallbackStart = Date.now();
        const fb = await this.fetchJsonViaUpstream(upstream, "https://ipinfo.io/json", 12e3);
        if (fb && fb.ip) {
          const latencyMs = Date.now() - fallbackStart;
          const countryCode = String(fb.country || "US");
          const timezone = String(fb.timezone || "America/New_York");
          const { lang, acceptLang } = deriveLocaleFromCountry(countryCode);
          return {
            ok: true,
            exitIp: String(fb.ip),
            country: countryCode,
            countryCode,
            city: fb.city ? String(fb.city) : void 0,
            isp: fb.org ? String(fb.org) : void 0,
            timezone,
            lang,
            acceptLang,
            latencyMs
          };
        }
      } catch {
      }
      return {
        ok: false,
        error: primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
      };
    }
  }
  fetchJsonViaUpstream(upstream, targetUrl, timeoutMs) {
    return new Promise((resolve, reject) => {
      const parsed = new url.URL(targetUrl);
      const isHttps = parsed.protocol === "https:";
      const port = Number(parsed.port) || (isHttps ? 443 : 80);
      openUpstreamTunnel(upstream, parsed.hostname, port, timeoutMs).then((rawSocket) => {
        const reqOptions = {
          hostname: parsed.hostname,
          port,
          path: parsed.pathname + parsed.search,
          method: "GET",
          headers: {
            Accept: "application/json",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"
          },
          createConnection: () => isHttps ? tls.connect({
            socket: rawSocket,
            servername: parsed.hostname
          }) : rawSocket
        };
        const client = isHttps ? https : http;
        const req = client.request(reqOptions, (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            try {
              const text = Buffer.concat(chunks).toString("utf8");
              resolve(JSON.parse(text));
            } catch (e) {
              reject(new Error(`解析出口 IP 响应失败: ${e instanceof Error ? e.message : String(e)}`));
            }
          });
        });
        req.setTimeout(timeoutMs, () => {
          req.destroy(new Error("请求出口 IP 检测接口超时"));
        });
        req.on("error", reject);
        req.end();
      }).catch(reject);
    });
  }
}
function parseProxyString(raw) {
  const line = raw.trim();
  if (!line) return null;
  if (/^(socks5|https?):\/\//i.test(line)) {
    try {
      const u = new url.URL(line);
      const proto = u.protocol.replace(":", "").toLowerCase();
      return {
        protocol: proto,
        host: u.hostname,
        port: Number(u.port),
        username: u.username ? decodeURIComponent(u.username) : void 0,
        password: u.password ? decodeURIComponent(u.password) : void 0
      };
    } catch {
      return null;
    }
  }
  const parts = line.split(":");
  if (parts.length >= 2) {
    const host = parts[0].trim();
    const port = Number(parts[1].trim());
    if (!host || !Number.isFinite(port)) return null;
    const username = parts[2]?.trim() || void 0;
    const password = parts.slice(3).join(":").trim() || void 0;
    return {
      protocol: "socks5",
      host,
      port,
      username,
      password
    };
  }
  return null;
}
function buildBrowserLaunchArgs(opts) {
  const { fingerprint: fp, isFingerprintChromium, localProxyPort, userDataDir } = opts;
  const args = [
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-infobars",
    "--password-store=basic"
  ];
  if (userDataDir) {
    args.push(`--user-data-dir=${userDataDir}`);
  }
  if (isFingerprintChromium) {
    args.push(`--fingerprint=${fp.seed}`);
    args.push(`--fingerprint-platform=${fp.osPlatform}`);
    if (fp.osVersion) {
      args.push(`--fingerprint-platform-version=${fp.osVersion}`);
    }
    if (fp.brand) {
      args.push(`--fingerprint-brand=${fp.brand}`);
    }
    if (fp.brandVersion) {
      args.push(`--fingerprint-brand-version=${fp.brandVersion}`);
    }
    if (fp.gpuVendor) {
      args.push(`--fingerprint-gpu-vendor=${fp.gpuVendor}`);
    }
    if (fp.gpuRenderer) {
      args.push(`--fingerprint-gpu-renderer=${fp.gpuRenderer}`);
    }
    if (fp.timezone) {
      args.push(`--timezone=${fp.timezone}`);
    }
    if (fp.acceptLanguage) {
      args.push(`--accept-lang=${fp.acceptLanguage}`);
    }
  }
  if (fp.uiLanguageMode === "zh") {
    args.push("--lang=zh-CN");
  } else if (fp.language) {
    args.push(`--lang=${fp.language}`);
  }
  if (fp.webrtcPolicy === "disabled") {
    args.push("--disable-non-proxied-udp");
    args.push("--force-webrtc-ip-handling-policy=disable_non_proxied_udp");
    args.push("--enforce-webrtc-ip-permission-check");
  } else {
    args.push("--disable-non-proxied-udp");
    args.push("--force-webrtc-ip-handling-policy=default_public_interface_only");
  }
  if (localProxyPort) {
    args.push(`--proxy-server=http://127.0.0.1:${localProxyPort}`);
    args.push("--proxy-bypass-list=<-loopback>");
  }
  return args;
}
const execFileAsync$3 = util.promisify(child_process.execFile);
async function tileProfileBrowserWindows(profilesRootDir) {
  if (process.platform !== "win32") {
    return 0;
  }
  const escapedProfilesDir = profilesRootDir.replace(/'/g, "''");
  const psScript = `
$ErrorActionPreference = 'Stop'
$profilesRoot = '${escapedProfilesDir}'

$procs = Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" | Where-Object {
  $_.CommandLine -and $_.CommandLine.IndexOf($profilesRoot, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
}

if (-not $procs) {
  Write-Output "TILED:0"
  exit 0
}

$pidSet = New-Object 'System.Collections.Generic.HashSet[int]'
foreach ($p in $procs) {
  [void]$pidSet.Add([int]$p.ProcessId)
}

Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public class MatrixWinTiler {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);

  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  [DllImport("user32.dll")]
  public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, ref RECT pvParam, uint fWinIni);

  public static int TileForPids(HashSet<int> targetPids) {
    List<IntPtr> windows = new List<IntPtr>();
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      if (!targetPids.Contains((int)pid)) return true;

      StringBuilder cls = new StringBuilder(128);
      GetClassName(hWnd, cls, cls.Capacity);
      if (!cls.ToString().StartsWith("Chrome_WidgetWin_")) return true;

      StringBuilder title = new StringBuilder(256);
      GetWindowText(hWnd, title, title.Capacity);
      if (string.IsNullOrWhiteSpace(title.ToString())) return true;

      windows.Add(hWnd);
      return true;
    }, IntPtr.Zero);

    int count = windows.Count;
    if (count == 0) return 0;

    RECT work = new RECT();
    SystemParametersInfo(0x0030, 0, ref work, 0); // SPI_GETWORKAREA
    int workW = Math.Max(800, work.Right - work.Left);
    int workH = Math.Max(600, work.Bottom - work.Top);

    int cols = count == 1 ? 1 : (int)Math.Ceiling(Math.Sqrt(count));
    int rows = (int)Math.Ceiling((double)count / cols);

    int cellW = workW / cols;
    int cellH = workH / rows;

    for (int i = 0; i < count; i++) {
      int r = i / cols;
      int c = i % cols;
      int x = work.Left + c * cellW;
      int y = work.Top + r * cellH;
      IntPtr h = windows[i];
      ShowWindow(h, 9); // SW_RESTORE
      MoveWindow(h, x, y, cellW, cellH, true);
      SetForegroundWindow(h);
    }
    return count;
  }
}
"@

$tiled = [MatrixWinTiler]::TileForPids($pidSet)
Write-Output "TILED:$tiled"
`;
  const { stdout } = await execFileAsync$3(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript],
    { timeout: 15e3 }
  );
  const match = stdout.match(/TILED:(\d+)/);
  return match ? Number(match[1]) : 0;
}
const execFileAsync$2 = util.promisify(child_process.execFile);
const GLYPHS_5X7 = {
  "#": [
    "01010",
    "11111",
    "01010",
    "01010",
    "11111",
    "01010",
    "00000"
  ],
  "0": [
    "01110",
    "10001",
    "10011",
    "10101",
    "11001",
    "10001",
    "01110"
  ],
  "1": [
    "00100",
    "01100",
    "00100",
    "00100",
    "00100",
    "00100",
    "01110"
  ],
  "2": [
    "01110",
    "10001",
    "00001",
    "00110",
    "01000",
    "10000",
    "11111"
  ],
  "3": [
    "11110",
    "00001",
    "00001",
    "01110",
    "00001",
    "00001",
    "11110"
  ],
  "4": [
    "00010",
    "00110",
    "01010",
    "10010",
    "11111",
    "00010",
    "00010"
  ],
  "5": [
    "11111",
    "10000",
    "11110",
    "00001",
    "00001",
    "10001",
    "01110"
  ],
  "6": [
    "01110",
    "10000",
    "11110",
    "10001",
    "10001",
    "10001",
    "01110"
  ],
  "7": [
    "11111",
    "00001",
    "00010",
    "00100",
    "01000",
    "01000",
    "01000"
  ],
  "8": [
    "01110",
    "10001",
    "10001",
    "01110",
    "10001",
    "10001",
    "01110"
  ],
  "9": [
    "01110",
    "10001",
    "10001",
    "01111",
    "00001",
    "00001",
    "01110"
  ]
};
function insideRoundedBox(x, y, pad, size, radius) {
  const x0 = pad;
  const y0 = pad;
  const x1 = size - pad - 1;
  const y1 = size - pad - 1;
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.max(x0 + radius, Math.min(x, x1 - radius));
  const cy = Math.max(y0 + radius, Math.min(y, y1 - radius));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}
function renderBmpIconFrame(size, label) {
  const xorSize = size * size * 4;
  const maskRowBytes = Math.ceil(size / 32) * 4;
  const andSize = maskRowBytes * size;
  const headerSize = 40;
  const buf = Buffer.alloc(headerSize + xorSize + andSize, 0);
  buf.writeUInt32LE(headerSize, 0);
  buf.writeInt32LE(size, 4);
  buf.writeInt32LE(size * 2, 8);
  buf.writeUInt16LE(1, 12);
  buf.writeUInt16LE(32, 14);
  buf.writeUInt32LE(0, 16);
  buf.writeUInt32LE(xorSize + andSize, 20);
  const chars = label.slice(0, 3).split("");
  const glyphW = 5;
  const glyphH = 7;
  const spacing = 1;
  const totalUnitsW = chars.length * glyphW + (chars.length - 1) * spacing;
  const scale = Math.max(1, Math.floor(size * 0.62 / Math.max(totalUnitsW, glyphH)));
  const textPixelW = totalUnitsW * scale;
  const textPixelH = glyphH * scale;
  const startX = Math.floor((size - textPixelW) / 2);
  const startY = Math.floor((size - textPixelH) / 2);
  const pad = Math.max(1, Math.round(size * 0.05));
  const radius = Math.max(3, Math.round(size * 0.24));
  const isTextPixel = (x, y) => {
    if (x < startX || x >= startX + textPixelW || y < startY || y >= startY + textPixelH) {
      return false;
    }
    const ux = Math.floor((x - startX) / scale);
    const uy = Math.floor((y - startY) / scale);
    const charSlotW = glyphW + spacing;
    const charIdx = Math.floor(ux / charSlotW);
    const inCharX = ux % charSlotW;
    if (inCharX >= glyphW || charIdx >= chars.length) return false;
    const glyph = GLYPHS_5X7[chars[charIdx]];
    if (!glyph) return false;
    return glyph[uy]?.[inCharX] === "1";
  };
  for (let y = 0; y < size; y++) {
    const bmpRow = size - 1 - y;
    for (let x = 0; x < size; x++) {
      const pixelOffset = headerSize + (bmpRow * size + x) * 4;
      if (!insideRoundedBox(x, y, pad, size, radius)) {
        const maskByteIndex = headerSize + xorSize + bmpRow * maskRowBytes + (x >> 3);
        buf[maskByteIndex] |= 128 >> (x & 7);
        continue;
      }
      const t = (x + y) / (size * 2);
      let r = Math.round(16 + (6 - 16) * t);
      let g = Math.round(185 + (148 - 185) * t);
      let b = Math.round(129 + (162 - 129) * t);
      if (y <= pad + 1 || x <= pad + 1) {
        r = Math.min(255, r + 40);
        g = Math.min(255, g + 35);
        b = Math.min(255, b + 35);
      }
      if (isTextPixel(x, y)) {
        r = 255;
        g = 255;
        b = 255;
      } else if (size >= 32 && isTextPixel(x, y - 1)) {
        r = Math.round(r * 0.55);
        g = Math.round(g * 0.55);
        b = Math.round(b * 0.55);
      }
      buf[pixelOffset] = b;
      buf[pixelOffset + 1] = g;
      buf[pixelOffset + 2] = r;
      buf[pixelOffset + 3] = 255;
    }
  }
  return buf;
}
function ensureProfileBadgeIcon(userDataDir, serialNumber) {
  fs.mkdirSync(userDataDir, { recursive: true });
  const label = serialNumber < 10 ? `#${serialNumber}` : String(serialNumber);
  const iconPath = path.join(userDataDir, `matrix-env-${serialNumber}.ico`);
  if (!fs.existsSync(iconPath)) {
    const sizes = [48, 32, 16];
    const frames = sizes.map((s) => renderBmpIconFrame(s, label));
    const header = Buffer.alloc(6 + sizes.length * 16);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(sizes.length, 4);
    let dataOffset = header.length;
    for (let i = 0; i < sizes.length; i++) {
      const entryOffset = 6 + i * 16;
      header[entryOffset] = sizes[i];
      header[entryOffset + 1] = sizes[i];
      header[entryOffset + 2] = 0;
      header[entryOffset + 3] = 0;
      header.writeUInt16LE(1, entryOffset + 4);
      header.writeUInt16LE(32, entryOffset + 6);
      header.writeUInt32LE(frames[i].length, entryOffset + 8);
      header.writeUInt32LE(dataOffset, entryOffset + 12);
      dataOffset += frames[i].length;
    }
    const icoBuffer = Buffer.concat([header, ...frames]);
    fs.writeFileSync(iconPath, icoBuffer);
    const defaultDir = path.join(userDataDir, "Default");
    fs.mkdirSync(defaultDir, { recursive: true });
    try {
      fs.writeFileSync(path.join(defaultDir, "Google Profile.ico"), icoBuffer);
    } catch {
    }
  }
  return iconPath;
}
async function applyCustomIconToProfileWindow(opts) {
  if (process.platform !== "win32") return false;
  const escapedDir = opts.userDataDir.replace(/'/g, "''");
  const escapedIcon = opts.iconPath.replace(/'/g, "''");
  const escapedAppId = `MatrixBrowser.Env.${opts.serialNumber}`.replace(/'/g, "''");
  const escapedDisplay = `#${opts.serialNumber} ${opts.profileName}`.replace(/'/g, "''");
  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$targetDir = '${escapedDir}'
$iconPath = '${escapedIcon}'
$appId = '${escapedAppId}'
$displayName = '${escapedDisplay}'

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public class MatrixTaskbarIconSetter {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [StructLayout(LayoutKind.Sequential, Pack = 4)]
  public struct PROPERTYKEY {
    public Guid fmtid;
    public uint pid;
    public PROPERTYKEY(Guid guid, uint id) { fmtid = guid; pid = id; }
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct PROPVARIANT {
    [FieldOffset(0)] public ushort vt;
    [FieldOffset(8)] public IntPtr pszVal;
    public static PROPVARIANT FromString(string val) {
      PROPVARIANT pv = new PROPVARIANT();
      pv.vt = 31;
      pv.pszVal = Marshal.StringToCoTaskMemUni(val);
      return pv;
    }
  }

  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IPropertyStore {
    int GetCount(out uint cProps);
    int GetAt(uint iProp, out PROPERTYKEY pkey);
    int GetValue([In] ref PROPERTYKEY key, out PROPVARIANT pv);
    int SetValue([In] ref PROPERTYKEY key, [In] ref PROPVARIANT pv);
    int Commit();
  }

  [DllImport("shell32.dll")]
  public static extern int SHGetPropertyStoreForWindow(IntPtr hwnd, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore ppv);

  [DllImport("ole32.dll")]
  public static extern int PropVariantClear(ref PROPVARIANT pvar);

  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern IntPtr LoadImage(IntPtr hInst, string lpszName, uint uType, int cxDesired, int cyDesired, uint fuLoad);

  [DllImport("user32.dll")]
  public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

  [DllImport("user32.dll", EntryPoint = "SetClassLongPtrW")]
  public static extern IntPtr SetClassLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

  public static int ApplyToPids(HashSet<int> pids, string appId, string iconFile, string titleLabel) {
    IntPtr hIconBig = LoadImage(IntPtr.Zero, iconFile, 1, 48, 48, 0x0010);
    IntPtr hIconSmall = LoadImage(IntPtr.Zero, iconFile, 1, 16, 16, 0x0010);
    int count = 0;

    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      if (!pids.Contains((int)pid)) return true;

      StringBuilder cls = new StringBuilder(128);
      GetClassName(hWnd, cls, cls.Capacity);
      if (!cls.ToString().StartsWith("Chrome_WidgetWin_")) return true;

      StringBuilder title = new StringBuilder(256);
      GetWindowText(hWnd, title, title.Capacity);
      if (string.IsNullOrWhiteSpace(title.ToString())) return true;

      Guid iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
      IPropertyStore store;
      if (SHGetPropertyStoreForWindow(hWnd, ref iid, out store) == 0 && store != null) {
        Guid g = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");
        PROPERTYKEY pkIcon = new PROPERTYKEY(g, 3);
        PROPERTYKEY pkName = new PROPERTYKEY(g, 4);
        PROPERTYKEY pkId = new PROPERTYKEY(g, 5);

        PROPVARIANT vIcon = PROPVARIANT.FromString(iconFile + ",0");
        PROPVARIANT vName = PROPVARIANT.FromString(titleLabel);
        PROPVARIANT vId = PROPVARIANT.FromString(appId);

        store.SetValue(ref pkIcon, ref vIcon);
        store.SetValue(ref pkName, ref vName);
        store.SetValue(ref pkId, ref vId);
        store.Commit();

        PropVariantClear(ref vIcon);
        PropVariantClear(ref vName);
        PropVariantClear(ref vId);
      }

      if (hIconBig != IntPtr.Zero) {
        SendMessage(hWnd, 0x0080, (IntPtr)1, hIconBig);
        SetClassLongPtr64(hWnd, -14, hIconBig);
      }
      if (hIconSmall != IntPtr.Zero) {
        SendMessage(hWnd, 0x0080, (IntPtr)0, hIconSmall);
        SetClassLongPtr64(hWnd, -34, hIconSmall);
      }
      count++;
      return true;
    }, IntPtr.Zero);

    return count;
  }
}
"@

# Poll up to 8 times (~5s total) to catch newly spawned browser window as soon as it becomes visible
for ($attempt = 0; $attempt -lt 8; $attempt++) {
  $procs = Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" | Where-Object {
    $_.CommandLine -and $_.CommandLine.IndexOf($targetDir, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
  }
  if ($procs) {
    $set = New-Object 'System.Collections.Generic.HashSet[int]'
    foreach ($p in $procs) { [void]$set.Add([int]$p.ProcessId) }
    $applied = [MatrixTaskbarIconSetter]::ApplyToPids($set, $appId, $iconPath, $displayName)
    if ($applied -gt 0) {
      Write-Output "ICON_APPLIED:$applied"
      exit 0
    }
  }
  Start-Sleep -Milliseconds 650
}
Write-Output "ICON_APPLIED:0"
`;
  try {
    const { stdout } = await execFileAsync$2(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript],
      { timeout: 15e3 }
    );
    return /ICON_APPLIED:[1-9]/.test(stdout);
  } catch {
    return false;
  }
}
const TRANSLATE_SIGNAL_TOKEN = "[MX_ZH]";
const translationCache = /* @__PURE__ */ new Map();
const MAX_CACHE_SIZE = 4e3;
function setCachedTranslation(src, dst) {
  if (translationCache.size >= MAX_CACHE_SIZE) {
    const firstKey = translationCache.keys().next().value;
    if (firstKey !== void 0) translationCache.delete(firstKey);
  }
  translationCache.set(src, dst);
}
function postTranslateChunk(chunk) {
  return new Promise((resolve, reject) => {
    const body = chunk.map((t) => `q=${encodeURIComponent(t)}`).join("&");
    const req = https.request(
      "https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=zh-CN",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "Content-Length": Buffer.byteLength(body),
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"
        }
      },
      (res) => {
        if (res.statusCode !== 200) {
          reject(new Error(`Translate HTTP ${res.statusCode}`));
          return;
        }
        const bufs = [];
        res.on("data", (c) => bufs.push(c));
        res.on("end", () => {
          try {
            const parsed = JSON.parse(Buffer.concat(bufs).toString("utf8"));
            if (!Array.isArray(parsed)) {
              reject(new Error("Unexpected translate response structure"));
              return;
            }
            const out = parsed.map((entry, idx) => {
              if (Array.isArray(entry) && typeof entry[0] === "string") {
                return entry[0];
              }
              if (typeof entry === "string") {
                return entry;
              }
              return chunk[idx];
            });
            resolve(out);
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.setTimeout(12e3, () => req.destroy(new Error("Translate request timeout")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}
async function translateBatchToChinese(texts) {
  const result = {};
  const uncached = [];
  for (const raw of texts) {
    const t = raw.trim();
    if (!t) continue;
    const hit = translationCache.get(t);
    if (hit !== void 0) {
      result[t] = hit;
    } else {
      uncached.push(t);
    }
  }
  const uniqueUncached = Array.from(new Set(uncached));
  if (uniqueUncached.length === 0) return result;
  const chunks = [];
  let current = [];
  let currentLen = 0;
  for (const item of uniqueUncached) {
    if (current.length >= 30 || current.length > 0 && currentLen + item.length > 3800) {
      chunks.push(current);
      current = [];
      currentLen = 0;
    }
    current.push(item);
    currentLen += item.length;
  }
  if (current.length > 0) chunks.push(current);
  const concurrency = 3;
  for (let i = 0; i < chunks.length; i += concurrency) {
    const slice = chunks.slice(i, i + concurrency);
    await Promise.all(
      slice.map(async (ch) => {
        try {
          const translated = await postTranslateChunk(ch);
          for (let k = 0; k < ch.length; k++) {
            const dst = translated[k] || ch[k];
            result[ch[k]] = dst;
            setCachedTranslation(ch[k], dst);
          }
        } catch {
        }
      })
    );
  }
  return result;
}
function clearStaleDevToolsPortFile(userDataDir) {
  const portFile = path.join(userDataDir, "DevToolsActivePort");
  try {
    if (fs.existsSync(portFile)) fs.unlinkSync(portFile);
  } catch {
  }
}
function fetchLocalJson(url2) {
  return new Promise((resolve, reject) => {
    const req = http.get(url2, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.setTimeout(2500, () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}
function evalInPageWs(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let settled = false;
    const finish = (err, val = "") => {
      if (settled) return;
      settled = true;
      try {
        ws.close();
      } catch {
      }
      if (err) reject(err);
      else resolve(val);
    };
    const timer = setTimeout(() => finish(new Error("CDP eval timeout")), 12e3);
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          id: 1,
          method: "Runtime.evaluate",
          params: { expression, returnByValue: true }
        })
      );
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.id === 1) {
          clearTimeout(timer);
          const resObj = msg.result?.result;
          finish(void 0, resObj?.value !== void 0 ? String(resObj.value) : "");
        }
      } catch (e) {
        clearTimeout(timer);
        finish(e instanceof Error ? e : new Error(String(e)));
      }
    };
    ws.onerror = () => {
      clearTimeout(timer);
      finish(new Error("WebSocket error"));
    };
  });
}
const AUTH_PROBE_SCRIPT = `(function() {
  try {
    var host = location.hostname.toLowerCase();
    var path = location.pathname;
    if (host.includes('youtube.com')) {
      if (document.querySelector('a[href*="accounts.google.com/ServiceLogin"]')) return '';
      var hasAvatar = document.querySelector('#avatar-btn, button#avatar-btn, ytcp-entity-selector');
      if (!hasAvatar && !host.startsWith('studio.')) return '';
      var handleLink = document.querySelector('a[href^="/@"]');
      var handle = handleLink ? handleLink.getAttribute('href').split('/')[1] : '';
      return JSON.stringify({ platform: 'youtube', accountLabel: handle || '已登录', extraPatch: handle ? { ytChannelHandle: handle } : {} });
    }
    if (host.includes('tiktok.com')) {
      if (path.includes('/login')) return '';
      if (path.includes('tiktokstudio')) {
        var nameEl = document.querySelector('div[class*="name"], span[class*="name"]');
        return JSON.stringify({ platform: 'tiktok', accountLabel: (nameEl && nameEl.textContent.trim().slice(0, 28)) || '已登录' });
      }
      var profIcon = document.querySelector('[data-e2e="profile-icon"], [data-e2e="nav-profile"]');
      if (!profIcon) return '';
      var profLink = document.querySelector('[data-e2e="nav-profile"][href^="/@"]');
      var tkHandle = profLink ? profLink.getAttribute('href').replace(/^\\//, '').split('?')[0] : '';
      return JSON.stringify({ platform: 'tiktok', accountLabel: tkHandle || '已登录' });
    }
    if (host.includes('facebook.com')) {
      if (path.includes('/login') || document.querySelector('input[name="email"]')) return '';
      var loggedNav = document.querySelector('[aria-label="账号"], [aria-label="Account"], [aria-label="你的个人主页"], [aria-label="Your profile"], [aria-label="发帖"], [aria-label="Create a post"], [role="button"][aria-label*="个人主页"]');
      if (!loggedNav) return '';
      return JSON.stringify({ platform: 'facebook', accountLabel: '已登录' });
    }
  } catch (e) {}
  return '';
})()`;
function startTranslatorWatcher(userDataDir, onAuthDetected) {
  let disposed = false;
  let pollTimer = null;
  let tickCounter = 0;
  const processingTargets = /* @__PURE__ */ new Set();
  const probedTargetUrls = /* @__PURE__ */ new Map();
  const translateTarget = async (targetId, pageWsUrl) => {
    if (processingTargets.has(targetId) || disposed) return;
    processingTargets.add(targetId);
    try {
      const rawJson = await evalInPageWs(
        pageWsUrl,
        'typeof window.__mxTakePendingTexts === "function" ? JSON.stringify(window.__mxTakePendingTexts()) : "[]"'
      );
      const texts = JSON.parse(rawJson || "[]");
      const map = Array.isArray(texts) && texts.length > 0 ? await translateBatchToChinese(texts) : {};
      const mapLiteral = JSON.stringify(map);
      await evalInPageWs(
        pageWsUrl,
        `if (typeof window.__mxApplyTranslatedMap === "function") { window.__mxApplyTranslatedMap(${mapLiteral}); }`
      );
    } catch {
    } finally {
      processingTargets.delete(targetId);
    }
  };
  void (async () => {
    const portFile = path.join(userDataDir, "DevToolsActivePort");
    for (let i = 0; i < 35; i++) {
      if (disposed) return;
      if (fs.existsSync(portFile)) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    if (disposed || !fs.existsSync(portFile)) return;
    let port = 0;
    try {
      const lines = fs.readFileSync(portFile, "utf8").trim().split(/\r?\n/);
      port = Number(lines[0]?.trim() || 0);
    } catch {
      return;
    }
    if (!port) return;
    const listUrl = `http://127.0.0.1:${port}/json`;
    pollTimer = setInterval(async () => {
      if (disposed) return;
      tickCounter++;
      const shouldProbeAuth = Boolean(onAuthDetected) && tickCounter % 8 === 0;
      try {
        const targets = await fetchLocalJson(listUrl);
        for (const t of targets) {
          if (t.type !== "page" || typeof t.webSocketDebuggerUrl !== "string") continue;
          const tid = String(t.id);
          const title = typeof t.title === "string" ? t.title : "";
          const url2 = typeof t.url === "string" ? t.url : "";
          if (title.includes(TRANSLATE_SIGNAL_TOKEN)) {
            void translateTarget(tid, t.webSocketDebuggerUrl);
            continue;
          }
          if (shouldProbeAuth && !processingTargets.has(tid) && /\b(youtube\.com|tiktok\.com|facebook\.com)\b/i.test(url2) && probedTargetUrls.get(tid) !== url2) {
            probedTargetUrls.set(tid, url2);
            void (async () => {
              try {
                const raw = await evalInPageWs(t.webSocketDebuggerUrl, AUTH_PROBE_SCRIPT);
                if (raw) {
                  const parsed = JSON.parse(raw);
                  if (parsed && parsed.platform) {
                    onAuthDetected?.(parsed);
                  }
                }
              } catch {
              }
            })();
          }
        }
      } catch {
      }
    }, 380);
  })();
  return () => {
    disposed = true;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };
}
function buildChineseTranslatorBookmarklet() {
  const quickDict = {
    "TikTok Studio": "TikTok 创作者中心",
    Upload: "上传作品",
    Home: "首页",
    Posts: "作品列表",
    Analytics: "数据分析",
    Comments: "评论管理",
    Inspiration: "创作灵感",
    Monetization: "创作者变现",
    Feedback: "意见反馈",
    Account: "账户主页",
    "Your info": "你的信息",
    Subscriptions: "订阅服务",
    Devices: "设备管理",
    Security: "安全中心",
    Privacy: "隐私设置",
    "Order history": "订单历史",
    "Payment options": "付款方式",
    "Address book": "地址簿",
    Settings: "设置",
    Dashboard: "控制面板",
    Content: "内容管理",
    Create: "创建",
    Next: "下一步",
    Back: "上一步",
    Save: "保存",
    Publish: "立即发布",
    Post: "发帖",
    Cancel: "取消",
    Confirm: "确认",
    Delete: "删除",
    Edit: "编辑",
    Close: "关闭",
    Done: "完成",
    "Sign in": "登录",
    "Sign out": "退出登录"
  };
  const dictJson = JSON.stringify(quickDict);
  const signalJson = JSON.stringify(TRANSLATE_SIGNAL_TOKEN);
  const jsCode = `(function(){
    var SIGNAL=${signalJson};
    var D=${dictJson};
    var lowerD={};
    Object.keys(D).forEach(function(k){lowerD[k.toLowerCase()]=D[k];});

    function restoreAll(){
      window.__mxZhActive=false;
      if(window.__mxZhObs){window.__mxZhObs.disconnect();window.__mxZhObs=null;}
      if(window.__mxZhTimer){clearTimeout(window.__mxZhTimer);window.__mxZhTimer=null;}
      if(Array.isArray(window.__mxTrackedList)){
        for(var i=0;i<window.__mxTrackedList.length;i++){
          var item=window.__mxTrackedList[i];
          try{item.node.nodeValue=item.orig;}catch(e){}
        }
      }
      window.__mxTrackedList=[];
      window.__mxDoneNodes=null;
      window.__mxPendingMap=null;
      document.title=document.title.split(SIGNAL).join('');
      var b=document.getElementById('__mx_zh_badge');
      if(b)b.remove();
    }

    if(window.__mxZhActive){
      restoreAll();
      return;
    }

    window.__mxZhActive=true;
    window.__mxTrackedList=[];
    window.__mxOrigMap=new WeakMap();
    window.__mxDoneNodes=new WeakSet();
    window.__mxPendingMap=new Map();
    window.__mxMemCache=window.__mxMemCache||new Map();

    var SKIP_TAGS={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEXTAREA:1,INPUT:1,CODE:1,PRE:1,SVG:1};
    var HAS_FOREIGN=/[A-Za-z\\u00C0-\\u024F\\u0400-\\u04FF\\u3040-\\u30FF\\uAC00-\\uD7AF]/;
    var IS_EMAIL=/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;
    var IS_URL=/^(https?:\\/\\/|www\\.)\\S+$/i;

    function isSkippedElement(el){
      var cur=el;
      while(cur){
        if(cur.id==='__mx_zh_badge')return true;
        if(cur.tagName&&SKIP_TAGS[cur.tagName])return true;
        if(cur.isContentEditable)return true;
        cur=cur.parentElement||cur.host||null;
      }
      return false;
    }

    function updateBadge(text,bg){
      var b=document.getElementById('__mx_zh_badge');
      if(!b){
        b=document.createElement('div');
        b.id='__mx_zh_badge';
        b.onclick=restoreAll;
        document.body.appendChild(b);
      }
      b.textContent=text;
      b.style.cssText='position:fixed;right:18px;bottom:18px;z-index:2147483647;background:'+(bg||'#059669')+';color:#fff;padding:8px 15px;border-radius:999px;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,0.35);font-family:system-ui,-apple-system,sans-serif;user-select:none;transition:all .2s;';
    }

    function replaceNodeText(node,raw,trimmed,translated){
      if(!translated||translated===trimmed)return;
      if(!window.__mxOrigMap.has(node)){
        window.__mxOrigMap.set(node,raw);
        window.__mxTrackedList.push({node:node,orig:raw});
      }
      var lead=(raw.match(/^\\s*/)||[''])[0];
      var trail=(raw.match(/\\s*$/)||[''])[0];
      window.__mxDoneNodes.add(node);
      node.nodeValue=lead+translated+trail;
    }

    function walkRoot(root){
      if(!root)return;
      var walker=document.createTreeWalker(root,NodeFilter.SHOW_ALL,null);
      var cur;
      while((cur=walker.nextNode())){
        if(cur.nodeType===1){
          if(cur.shadowRoot)walkRoot(cur.shadowRoot);
          continue;
        }
        if(cur.nodeType!==3)continue;
        if(window.__mxDoneNodes.has(cur))continue;
        var p=cur.parentElement;
        if(!p||isSkippedElement(p))continue;
        var raw=cur.nodeValue||'';
        var trimmed=raw.trim();
        if(!trimmed||trimmed.length<2||trimmed.length>2000)continue;
        if(!HAS_FOREIGN.test(trimmed))continue;
        if(IS_EMAIL.test(trimmed)||IS_URL.test(trimmed))continue;

        var quick=D[trimmed]||lowerD[trimmed.toLowerCase()]||window.__mxMemCache.get(trimmed);
        if(quick){
          replaceNodeText(cur,raw,trimmed,quick);
          continue;
        }

        var arr=window.__mxPendingMap.get(trimmed);
        if(!arr){
          arr=[];
          window.__mxPendingMap.set(trimmed,arr);
        }
        if(arr.indexOf(cur)===-1)arr.push(cur);
      }
    }

    function pulseMainTranslator(){
      if(!window.__mxPendingMap||window.__mxPendingMap.size===0){
        updateBadge('✓ 已转中文 · 点击还原英文','#059669');
        return;
      }
      updateBadge('正在全页智能转中文 ('+window.__mxPendingMap.size+' 处)…','#0284c7');
      if(document.title.indexOf(SIGNAL)===-1){
        document.title=SIGNAL+document.title;
        setTimeout(function(){
          document.title=document.title.split(SIGNAL).join('');
        },4500);
      }
    }

    window.__mxTakePendingTexts=function(){
      document.title=document.title.split(SIGNAL).join('');
      if(!window.__mxPendingMap)return[];
      return Array.from(window.__mxPendingMap.keys());
    };

    window.__mxApplyTranslatedMap=function(map){
      if(!window.__mxZhActive||!window.__mxPendingMap)return;
      if(map&&typeof map==='object'){
        Object.keys(map).forEach(function(src){
          var dst=map[src];
          if(!dst)return;
          window.__mxMemCache.set(src,dst);
          var nodes=window.__mxPendingMap.get(src);
          if(nodes){
            for(var i=0;i<nodes.length;i++){
              var nd=nodes[i];
              var curRaw=nd.nodeValue||'';
              replaceNodeText(nd,curRaw,src,dst);
            }
            window.__mxPendingMap.delete(src);
          }
        });
      }
      updateBadge('✓ 已全页转中文 · 点击还原英文','#059669');
    };

    walkRoot(document.body);
    pulseMainTranslator();

    window.__mxZhObs=new MutationObserver(function(){
      if(!window.__mxZhActive)return;
      if(window.__mxZhTimer)clearTimeout(window.__mxZhTimer);
      window.__mxZhTimer=setTimeout(function(){
        if(!window.__mxZhActive)return;
        var beforeSize=window.__mxPendingMap?window.__mxPendingMap.size:0;
        walkRoot(document.body);
        var afterSize=window.__mxPendingMap?window.__mxPendingMap.size:0;
        if(afterSize>beforeSize)pulseMainTranslator();
      },450);
    });
    window.__mxZhObs.observe(document.body,{childList:true,subtree:true});
  })();`;
  return `javascript:${encodeURIComponent(jsCode)}`;
}
function customizeProfileBeforeLaunch(userDataDir, profile) {
  const defaultDir = path.join(userDataDir, "Default");
  fs.mkdirSync(defaultDir, { recursive: true });
  const prefPath = path.join(defaultDir, "Preferences");
  let prefs = {};
  if (fs.existsSync(prefPath)) {
    try {
      prefs = JSON.parse(fs.readFileSync(prefPath, "utf8"));
    } catch {
      prefs = {};
    }
  }
  const bookmarkBar = prefs.bookmark_bar || {};
  bookmarkBar.show_on_all_tabs = true;
  prefs.bookmark_bar = bookmarkBar;
  const translateObj = prefs.translate || {};
  translateObj.enabled = true;
  prefs.translate = translateObj;
  prefs.translate_recent_target = "zh-CN";
  prefs.translate_blocked_languages = [];
  const autogenTheme = prefs.autogenerated_theme || {};
  if (autogenTheme.color === void 0) {
    autogenTheme.color = -15953784;
    prefs.autogenerated_theme = autogenTheme;
  }
  const profileExit = prefs.profile || {};
  profileExit.exit_type = "Normal";
  profileExit.exited_cleanly = true;
  profileExit.name = `#${profile.serialNumber} ${profile.name}`;
  prefs.profile = profileExit;
  try {
    fs.writeFileSync(prefPath, JSON.stringify(prefs), "utf8");
  } catch {
  }
  const bookmarksPath = path.join(defaultDir, "Bookmarks");
  let bmDoc = {
    roots: {
      bookmark_bar: { children: [], id: "1", name: "书签栏", type: "folder" },
      other: { children: [], id: "2", name: "其他书签", type: "folder" },
      synced: { children: [], id: "3", name: "移动设备书签", type: "folder" }
    },
    version: 1
  };
  if (fs.existsSync(bookmarksPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(bookmarksPath, "utf8"));
      if (parsed && parsed.roots && parsed.roots.bookmark_bar) {
        bmDoc = parsed;
      }
    } catch {
    }
  }
  const bar = bmDoc.roots.bookmark_bar;
  const existingChildren = Array.isArray(bar.children) ? bar.children : [];
  const userBookmarks = existingChildren.filter(
    (item) => !String(item.name || "").startsWith("🇨🇳") && !String(item.name || "").startsWith("🛡️") && !["YouTube 工作室", "TikTok 创作者中心", "Facebook 主页"].includes(String(item.name || ""))
  );
  const zhBookmarkletUrl = buildChineseTranslatorBookmarklet();
  const helperItems = [
    {
      date_added: "13370000000000000",
      id: "900001",
      name: "🇨🇳 点击转中文 / 还原",
      type: "url",
      url: zhBookmarkletUrl
    },
    {
      date_added: "13370000000000001",
      id: "900002",
      name: `🛡️ 环境 #${profile.serialNumber} · ${profile.name}`,
      type: "url",
      url: "https://ipwho.is/"
    },
    {
      date_added: "13370000000000002",
      id: "900003",
      name: "YouTube 工作室",
      type: "url",
      url: "https://studio.youtube.com"
    },
    {
      date_added: "13370000000000003",
      id: "900004",
      name: "TikTok 创作者中心",
      type: "url",
      url: "https://www.tiktok.com/tiktokstudio"
    },
    {
      date_added: "13370000000000004",
      id: "900005",
      name: "Facebook 主页",
      type: "url",
      url: "https://www.facebook.com"
    }
  ];
  bar.children = [...helperItems, ...userBookmarks];
  try {
    fs.writeFileSync(bookmarksPath, JSON.stringify(bmDoc, null, 2), "utf8");
  } catch {
  }
}
function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function safeJson(v) {
  return JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}
function writeStartPage(opts) {
  const { userDataDir, profile, proxyProtocol, ipInfo } = opts;
  fs.mkdirSync(userDataDir, { recursive: true });
  const token = String(Date.now());
  const data = {
    token,
    launchedAt: (/* @__PURE__ */ new Date()).toISOString(),
    serial: profile.serialNumber,
    id: profile.id,
    shortId: profile.id.slice(0, 8),
    name: profile.name,
    group: profile.groupName || "",
    platform: profile.platform || "",
    account: profile.accountUsername || "",
    notes: profile.notes || "",
    proxyType: proxyProtocol ? `${proxyProtocol.toUpperCase()} Proxy` : "本机直连（未使用代理）",
    expectedLang: profile.fingerprint.acceptLanguage || profile.fingerprint.language || "",
    expectedTimezone: profile.fingerprint.timezone || "",
    ip: {
      ip: ipInfo?.exitIp || profile.lastExitIp || "",
      country: ipInfo?.country || profile.lastCountry || "",
      city: ipInfo?.city || "",
      isp: ipInfo?.isp || ""
    }
  };
  const title = escapeHtml(`#${profile.serialNumber}`);
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${title}</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%230c9488'/%3E%3Ctext x='32' y='43' font-size='30' font-family='Arial' font-weight='bold' fill='white' text-anchor='middle'%3E${profile.serialNumber}%3C/text%3E%3C/svg%3E">
<style>
*{box-sizing:border-box}
body{margin:0;font-family:"Segoe UI","Microsoft YaHei",system-ui,sans-serif;background:#f4f7fb;color:#1f2937}
.banner{background:linear-gradient(90deg,#0b7a70,#0c9488);color:#fff;text-align:center;padding:34px 16px 28px}
.banner.warn{background:linear-gradient(90deg,#b45309,#d97706)}
.ipline{display:flex;align-items:center;justify-content:center;gap:12px}
.ip{font-size:34px;font-weight:700;letter-spacing:.5px}
.copy{background:rgba(255,255,255,.2);border:0;color:#fff;border-radius:8px;padding:7px 12px;cursor:pointer;font-size:13px}
.copy:hover{background:rgba(255,255,255,.35)}
.loc{margin-top:8px;font-size:15px;opacity:.95}
.tip{margin-top:6px;font-size:12px;opacity:.85;min-height:16px}
.card{max-width:880px;margin:-14px auto 40px;background:#fff;border-radius:14px;box-shadow:0 8px 30px rgba(15,23,42,.08);padding:22px 26px}
.links{text-align:center;font-size:13px;color:#6b7280;margin-bottom:14px}
.links a{color:#0b7a70;margin:0 8px;text-decoration:underline}
h3{margin:18px 0 8px;padding-left:10px;border-left:3px solid #0c9488;font-size:14px;color:#374151}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:0 22px}
.row{display:flex;padding:10px 12px;font-size:13px;border-radius:4px;word-break:break-all}
.row:nth-child(4n+1),.row:nth-child(4n+2){background:#f7f8fa}
.row.full{grid-column:1/-1}
.row b{flex:0 0 96px;color:#6b7280;font-weight:400}
.row span{flex:1;color:#111827}
.ok{color:#059669!important}.bad{color:#dc2626!important}
.stale{max-width:520px;margin:90px auto;text-align:center;color:#6b7280;font-size:14px}
@media(max-width:700px){.grid{grid-template-columns:1fr}}
</style>
</head>
<body>
<div id="stale" class="stale" style="display:none">此启动页已过期，浏览器已打开了最新的环境启动页，可直接关闭本标签页。</div>
<div id="app">
  <div class="banner" id="banner">
    <div class="ipline"><span class="ip" id="ip">检测中…</span><button class="copy" id="copy">复制</button></div>
    <div class="loc" id="loc">正在检测当前出口 IP…</div>
    <div class="tip" id="tip"></div>
  </div>
  <div class="card">
    <div class="links">查看浏览器评分：
      <a href="https://www.browserscan.net/zh" target="_blank" rel="noreferrer">BrowserScan</a>
      <a href="https://browserleaks.com/" target="_blank" rel="noreferrer">BrowserLeaks</a>
      <a href="https://www.ip2location.com/" target="_blank" rel="noreferrer">IP2Location</a>
    </div>
    <h3>账号信息</h3>
    <div class="grid" id="g1"></div>
    <h3>指纹信息（浏览器实际读取值）</h3>
    <div class="grid" id="g2"></div>
  </div>
</div>
<script>
(function(){
var D=${safeJson(data)};
var CURRENT=${safeJson(token)};
var q=new URLSearchParams(location.search);
var mine=q.get('t');
// Stale restored copy of an earlier start page: a newer one is opened on every launch
if(mine&&mine!==CURRENT){
  document.getElementById('app').style.display='none';
  document.getElementById('stale').style.display='block';
  document.title='已过期';
  try{window.close()}catch(e){}
  return;
}
function $(id){return document.getElementById(id)}
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function row(k,v,cls,full){return '<div class="row'+(full?' full':'')+'"><b>'+k+'</b><span'+(cls?' class="'+cls+'"':'')+'>'+(v===''||v==null?'--':esc(v))+'</span></div>'}
function fmt(d){var p=function(n){return String(n).padStart(2,'0')};return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+' '+p(d.getHours())+':'+p(d.getMinutes())+':'+p(d.getSeconds())}

var ua=navigator.userAgent;
var chromeVer=(ua.match(/Chrome\\/([\\d.]+)/)||[])[1]||'';
var osName=/Windows/.test(ua)?'Windows':/Mac OS/.test(ua)?'macOS':/Linux/.test(ua)?'Linux':'未知';
var tz='';try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone}catch(e){}
var langs=(navigator.languages||[navigator.language]).map(function(l,i){return i===0?l:l+';q='+(1-i*0.1).toFixed(1)}).join(',');

var state={ip:D.ip.ip,country:D.ip.country,city:D.ip.city,isp:D.ip.isp,tz:'',live:false};

function renderBanner(){
  $('ip').textContent=state.ip||'未能获取 IP';
  var parts=[state.country,state.city].filter(Boolean);
  $('loc').textContent=parts.length?parts.join(' / '):(state.ip?'':'无法连通 IP 查询服务');
  var tip='';
  if(state.live&&D.ip.ip&&state.ip&&D.ip.ip!==state.ip){tip='⚠ 实际出口 IP 与启动前检测的代理出口不一致，请确认代理是否稳定';$('banner').className='banner warn'}
  else if(state.live){tip=state.isp?('运营商：'+state.isp):''}
  else if(state.ip){tip='（启动前检测结果，正在校验实际出口…）'}
  $('tip').textContent=tip;
}
function renderTables(){
  var tzOk=!D.expectedTimezone||!tz||D.expectedTimezone===tz;
  $('g1').innerHTML=
    row('名称',D.name)+row('启动时间',fmt(new Date(D.launchedAt)))+
    row('分组',D.group||'未分组')+row('环境编号/ID',D.serial+'/'+D.shortId)+
    row('平台',D.platform)+row('账号',D.account)+
    row('代理类型',D.proxyType)+row('IP 查询渠道','ipwho.is / 代理出口检测')+
    row('备注',D.notes,'',true);
  $('g2').innerHTML=
    row('内核版本',chromeVer.split('.')[0])+row('操作系统',osName)+
    row('User Agent',ua,'',true)+
    row('语言',langs,'',true)+
    row('时区',tz+(D.expectedTimezone&&!tzOk?'（预期 '+D.expectedTimezone+'）':''),tzOk?'ok':'bad',true)+
    row('当前时间',fmt(new Date())+'（浏览器本地时区）','',true);
}
function fetchJson(url,ms){
  var c=new AbortController();var t=setTimeout(function(){c.abort()},ms);
  return fetch(url,{signal:c.signal,cache:'no-store'}).then(function(r){clearTimeout(t);return r.json()});
}
function live(){
  fetchJson('https://ipwho.is/',9000).then(function(j){
    if(!j||j.success===false)throw new Error('x');
    state.ip=j.ip;state.country=j.country||state.country;state.city=[j.region,j.city].filter(Boolean).join(' / ')||state.city;
    state.isp=(j.connection&&j.connection.isp)||'';state.live=true;renderBanner();
  }).catch(function(){
    return fetchJson('https://ipapi.co/json/',9000).then(function(j){
      if(!j||!j.ip)throw new Error('x');
      state.ip=j.ip;state.country=j.country_name||state.country;state.city=[j.region,j.city].filter(Boolean).join(' / ')||state.city;
      state.isp=j.org||'';state.live=true;renderBanner();
    });
  }).catch(function(){
    if(!state.ip){$('ip').textContent='检测失败';$('loc').textContent='无法连通 IP 查询服务，请检查代理';$('banner').className='banner warn'}
    else{$('tip').textContent='（实时校验失败，显示的是启动前检测结果）'}
  });
}
$('copy').onclick=function(){
  var v=state.ip;if(!v)return;
  var done=function(){$('copy').textContent='已复制';setTimeout(function(){$('copy').textContent='复制'},1200)};
  if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(v).then(done,function(){})}
};
renderBanner();renderTables();live();
setInterval(renderTables,1000);
})();
<\/script>
</body>
</html>
`;
  const filePath = path.join(userDataDir, "matrix-start.html");
  fs.writeFileSync(filePath, html, "utf8");
  return `${url.pathToFileURL(filePath).toString()}?t=${token}`;
}
class BrowserLauncher {
  constructor(db, kernelManager, proxyBridge, onStatusChange) {
    this.db = db;
    this.kernelManager = kernelManager;
    this.proxyBridge = proxyBridge;
    this.onStatusChange = onStatusChange;
  }
  sessions = /* @__PURE__ */ new Map();
  onStatusChange;
  getRuntimeStatus(profileId) {
    const s = this.sessions.get(profileId);
    return s ? s.mode : "stopped";
  }
  listProfilesWithRuntime() {
    return this.db.listProfiles().map((p) => ({
      ...p,
      runtimeStatus: this.getRuntimeStatus(p.id)
    }));
  }
  resolveUpstreamProxy(profile) {
    if (profile.proxyMode === "saved" && profile.proxyId) {
      const saved = this.db.getProxy(profile.proxyId);
      if (!saved) {
        throw new Error(`环境「${profile.name}」关联的代理已被删除，请重新配置代理`);
      }
      return {
        protocol: saved.protocol,
        host: saved.host,
        port: saved.port,
        username: saved.username,
        password: saved.password
      };
    }
    if (profile.proxyMode === "custom" && profile.customProxy) {
      return profile.customProxy;
    }
    return void 0;
  }
  async prepareEnvironment(profileId) {
    const profile = this.db.getProfile(profileId);
    if (!profile) {
      throw new Error("找不到指定的浏览器环境");
    }
    const settings = this.db.getSettings();
    const kernel = this.kernelManager.getKernelInfo(settings);
    if (!kernel.activeExecutablePath || kernel.activeEngine === "none") {
      throw new Error("未检测到可用的浏览器内核，请前往「内核与设置」页面下载反指纹内核或指定 Chrome 路径");
    }
    const upstream = this.resolveUpstreamProxy(profile);
    let localProxyPort;
    let ipInfo;
    if (upstream) {
      if (settings.defaultCheckIpBeforeLaunch || profile.fingerprint.autoMatchIpLocale) {
        const check = await this.proxyBridge.checkProxy(upstream);
        if (!check.ok) {
          throw new Error(
            `代理连通性保护拦截：无法连接代理 ${upstream.host}:${upstream.port}（${check.error || "连接失败"}），已阻止直连启动以防真实 IP 泄漏`
          );
        }
        ipInfo = check;
        this.db.recordProfileLaunchMeta(profile.id, {
          exitIp: check.exitIp,
          country: check.country,
          timezone: check.timezone,
          lang: check.lang,
          acceptLang: check.acceptLang
        });
        if (profile.proxyMode === "saved" && profile.proxyId) {
          this.db.updateProxyCheck(profile.proxyId, {
            status: "ok",
            lastExitIp: check.exitIp,
            lastCountry: check.country,
            lastCountryCode: check.countryCode,
            lastTimezone: check.timezone,
            lastLang: check.lang,
            lastAcceptLang: check.acceptLang,
            lastLatencyMs: check.latencyMs,
            lastCheckedAt: (/* @__PURE__ */ new Date()).toISOString()
          });
        }
      } else {
        this.db.recordProfileLaunchMeta(profile.id, {});
      }
      localProxyPort = await this.proxyBridge.ensureBridge(profile.id, upstream);
    } else {
      this.db.recordProfileLaunchMeta(profile.id, {});
    }
    const refreshedProfile = this.db.getProfile(profileId);
    const userDataDir = this.db.getProfileUserDataDir(profileId);
    return {
      profile: refreshedProfile,
      exePath: kernel.activeExecutablePath,
      isFingerprintChromium: kernel.activeEngine === "fingerprint-chromium",
      userDataDir,
      localProxyPort,
      proxyProtocol: upstream?.protocol,
      ipInfo
    };
  }
  /**
   * Mode A: Pure native process launch (ZERO WebDriver / ZERO CDP attachment).
   * Used for initial manual account login ("log in once, persist forever") and daily browsing.
   */
  async launchManual(profileId) {
    if (this.sessions.has(profileId)) {
      throw new Error("该环境窗口已在运行中，请勿重复打开");
    }
    const {
      profile,
      exePath,
      isFingerprintChromium,
      userDataDir,
      localProxyPort,
      proxyProtocol,
      ipInfo
    } = await this.prepareEnvironment(profileId);
    const iconPath = ensureProfileBadgeIcon(userDataDir, profile.serialNumber);
    customizeProfileBeforeLaunch(userDataDir, profile);
    clearStaleDevToolsPortFile(userDataDir);
    const args = buildBrowserLaunchArgs({
      fingerprint: profile.fingerprint,
      isFingerprintChromium,
      localProxyPort,
      userDataDir
    });
    const urls = profile.fingerprint.startupUrls && profile.fingerprint.startupUrls.length > 0 ? profile.fingerprint.startupUrls : ["https://www.google.com"];
    const startPageUrl = writeStartPage({ userDataDir, profile, proxyProtocol, ipInfo });
    const hasSavedSession = this.hasSavedSession(userDataDir);
    const extraUrls = hasSavedSession ? [] : !profile.lastOpenedAt ? urls : [urls[0]];
    const restoreArgs = hasSavedSession ? ["--restore-last-session"] : [];
    const proc = child_process.spawn(
      exePath,
      [...args, "--remote-debugging-port=0", ...restoreArgs, startPageUrl, ...extraUrls],
      {
        detached: false,
        stdio: "ignore"
      }
    );
    const stopTranslator = startTranslatorWatcher(userDataDir, (detected) => {
      const changed = this.db.recordDetectedPlatformAuth(
        profileId,
        detected.platform,
        detected.accountLabel,
        detected.extraPatch
      );
      if (changed) {
        this.onStatusChange?.();
      }
    });
    void applyCustomIconToProfileWindow({
      userDataDir,
      serialNumber: profile.serialNumber,
      profileName: profile.name,
      iconPath
    });
    this.sessions.set(profileId, { mode: "running_manual", proc });
    this.onStatusChange?.();
    const cleanup = async () => {
      stopTranslator();
      const cur = this.sessions.get(profileId);
      if (cur && cur.mode === "running_manual" && cur.proc === proc) {
        this.sessions.delete(profileId);
      }
      await this.proxyBridge.stopBridge(profileId);
      this.onStatusChange?.();
    };
    proc.once("exit", () => {
      void cleanup();
    });
    proc.once("error", () => {
      void cleanup();
    });
  }
  hasSavedSession(userDataDir) {
    try {
      const dir = path.join(userDataDir, "Default", "Sessions");
      if (!fs.existsSync(dir)) return false;
      return fs.readdirSync(dir).some((f) => /^(Session|Tabs)_/i.test(f));
    } catch {
      return false;
    }
  }
  /**
   * Mode B: Stealth automation persistent context via Patchright (no Runtime.enable leak).
   * Reuses the exact same userDataDir, C++ fingerprint seed, and proxy tunnel as Mode A.
   */
  async acquireAutomationContext(profileId) {
    const active = this.sessions.get(profileId);
    if (active) {
      if (active.mode === "running_manual") {
        throw new Error(
          "该环境当前处于手动打开状态，请先关闭该环境的手动浏览器窗口，以便自动化引擎安全接管其数据目录"
        );
      }
      throw new Error("该环境正在执行另一个自动化任务");
    }
    const { profile, exePath, isFingerprintChromium, userDataDir, localProxyPort } = await this.prepareEnvironment(profileId);
    const iconPath = ensureProfileBadgeIcon(userDataDir, profile.serialNumber);
    customizeProfileBeforeLaunch(userDataDir, profile);
    const args = buildBrowserLaunchArgs({
      fingerprint: profile.fingerprint,
      isFingerprintChromium,
      localProxyPort
      // userDataDir is passed directly as first arg to launchPersistentContext
    });
    const { chromium } = await import("patchright");
    const context = await chromium.launchPersistentContext(userDataDir, {
      executablePath: exePath,
      headless: false,
      // Never use headless on YouTube / TikTok / Facebook
      viewport: null,
      // Natural OS window geometry
      locale: profile.fingerprint.language || "en-US",
      timezoneId: profile.fingerprint.timezone || "America/New_York",
      args,
      ignoreDefaultArgs: ["--enable-automation"]
    });
    void applyCustomIconToProfileWindow({
      userDataDir,
      serialNumber: profile.serialNumber,
      profileName: profile.name,
      iconPath
    });
    this.sessions.set(profileId, { mode: "running_automation", context });
    this.onStatusChange?.();
    let released = false;
    const release = async (keepOpen = false) => {
      if (released) return;
      released = true;
      if (!keepOpen) {
        try {
          await context.close();
        } catch {
        }
        this.sessions.delete(profileId);
        await this.proxyBridge.stopBridge(profileId);
        this.onStatusChange?.();
      } else {
        context.once("close", () => {
          this.sessions.delete(profileId);
          void this.proxyBridge.stopBridge(profileId);
          this.onStatusChange?.();
        });
      }
    };
    context.once("close", () => {
      if (this.sessions.get(profileId)?.mode === "running_automation") {
        this.sessions.delete(profileId);
        void this.proxyBridge.stopBridge(profileId);
        this.onStatusChange?.();
      }
    });
    return { context, profile, release };
  }
  async stopProfile(profileId) {
    const active = this.sessions.get(profileId);
    if (!active) return;
    if (active.mode === "running_manual") {
      await this.closeManualGracefully(active.proc);
    } else {
      try {
        await active.context.close();
      } catch {
      }
    }
    this.sessions.delete(profileId);
    await this.proxyBridge.stopBridge(profileId);
    this.onStatusChange?.();
  }
  /**
   * Ask Chrome to close its windows normally first (so the open tabs are flushed to the session file and can be
   * restored next time); only force-kill if it has not exited within a few seconds.
   */
  async closeManualGracefully(proc) {
    if (proc.exitCode !== null || proc.killed) return;
    const exited = new Promise((resolve) => proc.once("exit", () => resolve()));
    try {
      if (process.platform === "win32" && proc.pid) {
        child_process.spawn("taskkill", ["/PID", String(proc.pid)], { stdio: "ignore", windowsHide: true });
      } else {
        proc.kill("SIGTERM");
      }
    } catch {
      proc.kill();
    }
    const timedOut = await Promise.race([
      exited.then(() => false),
      new Promise((r) => setTimeout(() => r(true), 5e3))
    ]);
    if (timedOut && proc.exitCode === null) {
      proc.kill();
    }
  }
  async stopAll() {
    const ids = Array.from(this.sessions.keys());
    await Promise.all(ids.map((id) => this.stopProfile(id)));
    await this.proxyBridge.stopAll();
  }
  async launchBatchManual(profileIds) {
    let launched = 0;
    let skipped = 0;
    const errors = [];
    for (const id of profileIds) {
      if (this.sessions.has(id)) {
        skipped++;
        continue;
      }
      const prof = this.db.getProfile(id);
      try {
        await this.launchManual(id);
        launched++;
        await new Promise((r) => setTimeout(r, 350));
      } catch (err) {
        errors.push({
          id,
          name: prof?.name || id.slice(0, 8),
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
    return { launched, skipped, errors };
  }
  async stopBatchProfiles(profileIds) {
    const targets = profileIds && profileIds.length > 0 ? profileIds.filter((id) => this.sessions.has(id)) : Array.from(this.sessions.keys());
    await Promise.all(targets.map((id) => this.stopProfile(id)));
    return targets.length;
  }
  async tileRunningWindows() {
    const profilesDir = path.join(this.db.dataDir, "profiles");
    return tileProfileBrowserWindows(profilesDir);
  }
  /**
   * Import standard JSON cookies directly into a profile's persistent storage.
   */
  async importCookies(profileId, rawJson) {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) {
      throw new Error("Cookie 格式须为 JSON 数组（兼容 Cookie-Editor / EditThisCookie 导出格式）");
    }
    const normalized = parsed.filter((c) => c && c.name && c.domain).map((c) => {
      const rawSameSite = String(c.sameSite || "").toLowerCase();
      let sameSite;
      if (rawSameSite === "strict") sameSite = "Strict";
      else if (rawSameSite === "lax") sameSite = "Lax";
      else if (rawSameSite === "no_restriction" || rawSameSite === "none") sameSite = "None";
      const exp = c.expires ?? c.expirationDate;
      return {
        name: String(c.name),
        value: String(c.value ?? ""),
        domain: String(c.domain),
        path: String(c.path || "/"),
        expires: typeof exp === "number" && exp > 0 ? Math.floor(exp) : -1,
        httpOnly: Boolean(c.httpOnly),
        secure: sameSite === "None" ? true : Boolean(c.secure),
        ...sameSite ? { sameSite } : {}
      };
    });
    if (normalized.length === 0) {
      throw new Error("未找到有效的 Cookie 条目");
    }
    const { context, release } = await this.acquireAutomationContext(profileId);
    try {
      await context.addCookies(normalized);
      this.db.updateProfile({ id: profileId, authStatus: "logged_in" });
      return normalized.length;
    } finally {
      await release(false);
    }
  }
  async exportCookies(profileId) {
    const { context, release } = await this.acquireAutomationContext(profileId);
    try {
      const cookies = await context.cookies();
      return JSON.stringify(cookies, null, 2);
    } finally {
      await release(false);
    }
  }
}
class PlatformRegistry {
  adapters = /* @__PURE__ */ new Map();
  register(adapter) {
    this.adapters.set(adapter.descriptor.id, adapter);
  }
  get(platformId) {
    return this.adapters.get(platformId);
  }
  listDescriptors() {
    return Array.from(this.adapters.values()).map((a) => a.descriptor);
  }
}
function randomInt(min, max) {
  return Math.floor(min + Math.random() * (max - min + 1));
}
async function humanSleep(minMs = 400, maxMs = 1100) {
  const ms = randomInt(minMs, maxMs);
  await new Promise((resolve) => setTimeout(resolve, ms));
}
async function humanClick(page, locator) {
  await locator.scrollIntoViewIfNeeded({ timeout: 8e3 }).catch(() => {
  });
  const box = await locator.boundingBox();
  if (box && box.width > 4 && box.height > 4) {
    const targetX = box.x + box.width * (0.35 + Math.random() * 0.3);
    const targetY = box.y + box.height * (0.35 + Math.random() * 0.3);
    await page.mouse.move(targetX, targetY, { steps: randomInt(8, 16) });
    await humanSleep(70, 190);
    await page.mouse.click(targetX, targetY, { delay: randomInt(35, 95) });
  } else {
    await locator.click({ delay: randomInt(40, 90) });
  }
}
async function humanType(page, locator, text, options = { clearExisting: true }) {
  await humanClick(page, locator);
  await humanSleep(150, 320);
  if (options.clearExisting) {
    await page.keyboard.press("Control+A");
    await humanSleep(60, 140);
    await page.keyboard.press("Backspace");
    await humanSleep(120, 250);
  }
  for (const ch of text) {
    if (ch === "\n") {
      await page.keyboard.press("Enter");
      await humanSleep(140, 280);
      continue;
    }
    await page.keyboard.type(ch, { delay: randomInt(25, 75) });
    if (ch === " " || ch === "," || ch === "." || ch === "。" || ch === "#") {
      await humanSleep(90, 220);
    } else {
      await humanSleep(20, 75);
    }
  }
}
async function findFirstVisible(page, selectors, timeoutMs = 1e4) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const sel of selectors) {
      try {
        const loc = page.locator(sel).first();
        if (await loc.isVisible()) {
          return loc;
        }
      } catch {
      }
    }
    await humanSleep(300, 500);
  }
  return null;
}
function formatCaptionWithTags(description, tags) {
  const cleanTags = tags.map((t) => t.trim().replace(/^#+/, "")).filter(Boolean).map((t) => `#${t}`);
  if (cleanTags.length === 0) return description.trim();
  if (!description.trim()) return cleanTags.join(" ");
  return `${description.trim()}

${cleanTags.join(" ")}`;
}
class YouTubeAdapter {
  descriptor = {
    id: "youtube",
    name: "YouTube",
    badgeColor: "#FF0000",
    loginUrl: "https://accounts.google.com/ServiceLogin?service=youtube",
    creatorUrl: "https://studio.youtube.com",
    supportedContentTypes: ["short_video", "long_video", "image_text"],
    extraAccountFields: [
      {
        key: "ytChannelHandle",
        label: "YouTube 频道 Handle (选填，用于快速发社区图文)",
        placeholder: "@yourchannel",
        description: "发社区图文帖子时可直接定位到 https://www.youtube.com/@yourchannel/posts"
      }
    ]
  };
  async publish(ctx) {
    const { task } = ctx;
    if (!task.mediaPaths || task.mediaPaths.length === 0) {
      throw new Error("未选择要上传的媒体文件");
    }
    for (const p of task.mediaPaths) {
      if (!fs.existsSync(p)) {
        throw new Error(`本地媒体文件不存在: ${p}`);
      }
    }
    if (task.contentType === "image_text") {
      return this.publishCommunityPost(ctx);
    }
    return this.publishVideo(ctx);
  }
  async ensureLoggedInStudio(ctx) {
    const { page, log, waitForUserIntervention } = ctx;
    log("info", "正在打开 YouTube Studio 检查登录状态...");
    await page.goto("https://studio.youtube.com", { waitUntil: "domcontentloaded", timeout: 45e3 });
    await humanSleep(2e3, 3200);
    if (page.url().includes("accounts.google.com")) {
      log("warn", "当前环境尚未登录 Google/YouTube 账号，已挂起等待手动登录");
      await waitForUserIntervention(
        "检测到该环境尚未登录 YouTube（Google 账号）。请在已打开的浏览器窗口完成登录（登录态将永久保存在当前环境中），完成后点击客户端「继续执行」。"
      );
      await page.goto("https://studio.youtube.com", { waitUntil: "domcontentloaded", timeout: 45e3 });
      await humanSleep(2500, 3500);
    }
    if (page.url().includes("accounts.google.com")) {
      throw new Error("仍未检测到有效的 YouTube Studio 登录态，任务终止");
    }
    log("success", "YouTube Studio 登录态有效");
  }
  async publishVideo(ctx) {
    const { page, task, log, waitForUserIntervention } = ctx;
    await this.ensureLoggedInStudio(ctx);
    const videoPath = task.mediaPaths[0];
    const isShorts = task.contentType === "short_video";
    log("info", `准备上传 ${isShorts ? "YouTube Shorts 短视频" : "YouTube 横屏长视频"}: ${videoPath}`);
    let fileInput = page.locator('ytcp-uploads-file-picker input[type="file"], input[type="file"][name="Filedata"]').first();
    if (await fileInput.count() === 0) {
      const createBtn = await findFirstVisible(
        page,
        [
          "#create-icon",
          "ytcp-button#create-icon",
          'button[aria-label*="Create"]',
          'button[aria-label*="创建"]',
          'ytcp-icon-button[aria-label*="Upload"]',
          "#upload-icon"
        ],
        15e3
      );
      if (createBtn) {
        await humanClick(page, createBtn);
        await humanSleep(700, 1300);
        const uploadMenuItem = await findFirstVisible(
          page,
          [
            "tp-yt-paper-item#text-item-0",
            'ytcp-ve:has-text("Upload videos")',
            'ytcp-ve:has-text("上传视频")',
            'tp-yt-paper-item:has-text("Upload")',
            'tp-yt-paper-item:has-text("上传")'
          ],
          6e3
        );
        if (uploadMenuItem) {
          await humanClick(page, uploadMenuItem);
          await humanSleep(800, 1500);
        }
      }
    }
    fileInput = page.locator('input[type="file"]').first();
    if (await fileInput.count() === 0) {
      await waitForUserIntervention(
        "未自动定位到 YouTube Studio 上传文件框（如首次进入频道需点击创建频道），请在窗口内点开「上传视频」弹窗后点击「继续执行」。"
      );
      fileInput = page.locator('input[type="file"]').first();
    }
    await fileInput.setInputFiles(videoPath);
    log("info", "视频文件已注入上传组件，等待详情编辑表单加载...");
    const titleBox = await findFirstVisible(
      page,
      [
        '#title-textarea #textbox[contenteditable="true"]',
        "ytcp-social-suggestions-textbox#title-textarea #textbox",
        '[aria-label*="Add a title"][contenteditable="true"]',
        '[aria-label*="添加标题"][contenteditable="true"]'
      ],
      3e4
    );
    if (!titleBox) {
      await waitForUserIntervention("未检测到视频标题输入框，请检查浏览器窗口状态后点击「继续执行」。");
    } else {
      let finalTitle = task.title.trim();
      if (isShorts && !/#shorts/i.test(finalTitle) && !task.tags.some((t) => /^#?shorts$/i.test(t.trim()))) {
        finalTitle = `${finalTitle} #Shorts`.slice(0, 100);
      } else {
        finalTitle = finalTitle.slice(0, 100);
      }
      log("info", `正在拟人化输入视频标题: ${finalTitle}`);
      await humanType(page, titleBox, finalTitle, { clearExisting: true });
    }
    await humanSleep(600, 1200);
    const descBox = await findFirstVisible(
      page,
      [
        '#description-textarea #textbox[contenteditable="true"]',
        "ytcp-social-suggestions-textbox#description-textarea #textbox",
        '[aria-label*="Tell viewers about your video"][contenteditable="true"]',
        '[aria-label*="向观看者介绍你的视频"][contenteditable="true"]'
      ],
      8e3
    );
    const fullDescription = formatCaptionWithTags(task.description, task.tags);
    if (descBox && fullDescription) {
      log("info", "正在拟人化输入视频简介与话题标签...");
      await humanType(page, descBox, fullDescription.slice(0, 4900), { clearExisting: true });
    }
    if (task.coverPath && fs.existsSync(task.coverPath) && !isShorts) {
      const thumbInput = page.locator('ytcp-thumbnails-compact-editor-uploader input[type="file"], #file-loader[type="file"]').first();
      if (await thumbInput.count() > 0) {
        log("info", "正在上传自定义视频缩略图封面...");
        await thumbInput.setInputFiles(task.coverPath).catch(() => {
        });
        await humanSleep(1e3, 1800);
      }
    }
    const notForKidsRadio = await findFirstVisible(
      page,
      [
        'tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]',
        "#audience tp-yt-paper-radio-button:nth-of-type(2)"
      ],
      1e4
    );
    if (notForKidsRadio) {
      await humanClick(page, notForKidsRadio);
      log("info", "已勾选「内容不是面向儿童的」");
    }
    for (let step = 1; step <= 3; step++) {
      await humanSleep(800, 1400);
      const nextBtn = await findFirstVisible(page, ["#next-button", "ytcp-button#next-button"], 1e4);
      if (nextBtn) {
        await humanClick(page, nextBtn);
      }
    }
    await humanSleep(1e3, 1800);
    const visibilityMap = {
      public: "PUBLIC",
      unlisted: "UNLISTED",
      private: "PRIVATE"
    };
    const radioName = visibilityMap[task.visibility] || "PUBLIC";
    const visRadio = await findFirstVisible(
      page,
      [`tp-yt-paper-radio-button[name="${radioName}"]`],
      1e4
    );
    if (visRadio) {
      await humanClick(page, visRadio);
      log("info", `已设置公开范围: ${radioName}`);
    }
    log("info", "正在等待视频文件底层上传流完成 (100%)...");
    const uploadDeadline = Date.now() + 20 * 60 * 1e3;
    while (Date.now() < uploadDeadline) {
      const progressText = await page.locator("ytcp-video-upload-progress .progress-label").first().textContent().catch(() => "");
      const label = (progressText || "").trim();
      const stillUploading = /uploading\s+\d+%|正在上传\s*\d+%/i.test(label) && !/100%/i.test(label);
      if (!stillUploading) {
        break;
      }
      await humanSleep(2500, 4e3);
    }
    const shareUrlText = await page.locator('a.style-scope.ytcp-video-info[href*="youtu"]').first().getAttribute("href").catch(() => void 0);
    const doneBtn = await findFirstVisible(page, ["#done-button", "ytcp-button#done-button"], 12e3);
    if (!doneBtn) {
      await waitForUserIntervention(
        "视频与元数据已填写完毕，请在浏览器窗口确认最后一步并点击「发布/保存」，随后点击客户端「继续执行」。"
      );
    } else {
      await humanClick(page, doneBtn);
      log("info", "已点击发布按钮，等待后台确认保存...");
      await humanSleep(4e3, 6e3);
    }
    log("success", "YouTube 视频发布流程执行完毕");
    return { publishedUrl: shareUrlText || void 0 };
  }
  async publishCommunityPost(ctx) {
    const { page, profile, task, log, waitForUserIntervention } = ctx;
    const handle = profile.platformExtra?.ytChannelHandle?.trim();
    const targetUrl = handle ? `https://www.youtube.com/${handle.startsWith("@") ? handle : "@" + handle}/posts` : "https://www.youtube.com";
    log("info", `正在进入 YouTube 准备发布社区图文动态 (${targetUrl})...`);
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 45e3 });
    await humanSleep(2500, 3800);
    const signInBtn = await findFirstVisible(
      page,
      ['a[href*="accounts.google.com/ServiceLogin"]'],
      3e3
    );
    if (signInBtn) {
      await waitForUserIntervention(
        "检测到当前环境未登录 YouTube，请在弹出的窗口完成登录后点击「继续执行」。"
      );
      await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 45e3 });
      await humanSleep(2500, 3500);
    }
    let postInput = await findFirstVisible(
      page,
      [
        "ytd-backstage-post-dialog-renderer #contenteditable-root",
        "#post-text #contenteditable-root"
      ],
      4e3
    );
    if (!postInput) {
      const topCreate = await findFirstVisible(
        page,
        [
          'ytd-topbar-menu-button-renderer button[aria-label*="Create"]',
          'ytd-topbar-menu-button-renderer button[aria-label*="创建"]',
          'button[aria-label="Create"]'
        ],
        8e3
      );
      if (topCreate) {
        await humanClick(page, topCreate);
        await humanSleep(800, 1400);
        const createPostItem = await findFirstVisible(
          page,
          [
            'ytd-compact-link-renderer:has-text("Create post")',
            'ytd-compact-link-renderer:has-text("创建帖子")',
            'ytd-compact-link-renderer:has-text("发布帖子")'
          ],
          5e3
        );
        if (createPostItem) {
          await humanClick(page, createPostItem);
          await humanSleep(2e3, 3200);
        }
      }
      postInput = await findFirstVisible(
        page,
        [
          "ytd-backstage-post-dialog-renderer #contenteditable-root",
          '#contenteditable-root[contenteditable="true"]'
        ],
        8e3
      );
    }
    if (!postInput) {
      await waitForUserIntervention(
        "请确认当前 YouTube 频道已开启社区帖子权限并在窗口中点开发帖框，然后点击「继续执行」。"
      );
      postInput = await findFirstVisible(page, ['#contenteditable-root[contenteditable="true"]'], 8e3);
    }
    const imageBtn = await findFirstVisible(
      page,
      [
        "#image-button button",
        "yt-button-renderer#image-button",
        'button[aria-label*="Image"]',
        'button[aria-label*="图片"]'
      ],
      5e3
    );
    if (imageBtn) {
      await humanClick(page, imageBtn);
      await humanSleep(700, 1200);
    }
    const imgFileInput = page.locator('input[type="file"][accept*="image"], input[type="file"]').first();
    if (await imgFileInput.count() > 0) {
      log("info", `正在上传 ${task.mediaPaths.length} 张社区帖子图片...`);
      await imgFileInput.setInputFiles(task.mediaPaths);
      await humanSleep(2500, 4500);
    }
    const bodyText = formatCaptionWithTags(
      task.title ? `${task.title}
${task.description}` : task.description,
      task.tags
    );
    if (postInput && bodyText) {
      log("info", "正在输入社区图文正文...");
      await humanType(page, postInput, bodyText, { clearExisting: false });
      await humanSleep(1e3, 1800);
    }
    const submitBtn = await findFirstVisible(
      page,
      ["#submit-button button", "ytd-button-renderer#submit-button button"],
      8e3
    );
    if (submitBtn) {
      await humanClick(page, submitBtn);
      await humanSleep(3e3, 4500);
      log("success", "YouTube 社区图文帖子发布完成");
    } else {
      await waitForUserIntervention("图文内容已填入，请在窗口中点击「发布」按钮，随后点击「继续执行」。");
    }
    return {};
  }
}
class TikTokAdapter {
  descriptor = {
    id: "tiktok",
    name: "TikTok",
    badgeColor: "#111827",
    loginUrl: "https://www.tiktok.com/login",
    creatorUrl: "https://www.tiktok.com/tiktokstudio/upload",
    supportedContentTypes: ["short_video", "long_video", "image_text"]
  };
  async publish(ctx) {
    const { page, task, log, waitForUserIntervention } = ctx;
    if (!task.mediaPaths || task.mediaPaths.length === 0) {
      throw new Error("未选择要上传的 TikTok 媒体文件");
    }
    for (const p of task.mediaPaths) {
      if (!fs.existsSync(p)) {
        throw new Error(`本地媒体文件不存在: ${p}`);
      }
    }
    log("info", "正在打开 TikTok Studio 上传中心检查登录状态...");
    await page.goto("https://www.tiktok.com/tiktokstudio/upload", {
      waitUntil: "domcontentloaded",
      timeout: 45e3
    });
    await humanSleep(2500, 4e3);
    if (page.url().includes("/login")) {
      log("warn", "检测到当前环境尚未登录 TikTok，已挂起等待手动登录");
      await waitForUserIntervention(
        "检测到该环境尚未登录 TikTok。请在已打开的浏览器窗口完成登录（登录态将永久保存在该独立环境中），完成后点击客户端「继续执行」。"
      );
      await page.goto("https://www.tiktok.com/tiktokstudio/upload", {
        waitUntil: "domcontentloaded",
        timeout: 45e3
      });
      await humanSleep(2500, 4e3);
    }
    if (page.url().includes("/login")) {
      throw new Error("仍未检测到有效的 TikTok 登录态，任务终止");
    }
    log("success", "TikTok Studio 登录态有效");
    let fileInput = page.locator('input[type="file"]').first();
    if (await fileInput.count() === 0) {
      for (const frame of page.frames()) {
        const frameInput = frame.locator('input[type="file"]').first();
        if (await frameInput.count() > 0) {
          fileInput = frameInput;
          break;
        }
      }
    }
    if (await fileInput.count() === 0) {
      await waitForUserIntervention(
        "未自动检测到 TikTok 上传文件选择器，请确认页面已加载到 TikTok Studio 上传界面后点击「继续执行」。"
      );
      fileInput = page.locator('input[type="file"]').first();
    }
    const isPhotoMode = task.contentType === "image_text";
    if (isPhotoMode) {
      log("info", `正在以 TikTok 图文模式上传 ${task.mediaPaths.length} 张图片...`);
      await fileInput.setInputFiles(task.mediaPaths);
    } else {
      log(
        "info",
        `正在上传 TikTok ${task.contentType === "long_video" ? "横屏长视频" : "短视频"}: ${task.mediaPaths[0]}`
      );
      await fileInput.setInputFiles(task.mediaPaths[0]);
    }
    log("info", "文件已提交至上传组件，等待媒体上传与编辑器初始化...");
    await humanSleep(3e3, 5e3);
    if (isPhotoMode && task.title.trim()) {
      const photoTitleInput = await findFirstVisible(
        page,
        [
          'input[placeholder*="Add a title"]',
          'input[placeholder*="添加标题"]',
          'input[data-e2e*="title"]'
        ],
        6e3
      );
      if (photoTitleInput) {
        log("info", "正在输入 TikTok 图文标题...");
        await humanType(page, photoTitleInput, task.title.trim().slice(0, 90), {
          clearExisting: true
        });
        await humanSleep(500, 900);
      }
    }
    const captionEditor = await findFirstVisible(
      page,
      [
        '.public-DraftEditor-content[contenteditable="true"]',
        '[data-e2e="caption-input"] [contenteditable="true"]',
        'div[contenteditable="true"][role="combobox"]',
        'div[contenteditable="true"]'
      ],
      25e3
    );
    if (captionEditor) {
      const baseText = isPhotoMode ? task.description.trim() || task.title.trim() : [task.title.trim(), task.description.trim()].filter(Boolean).join("\n\n");
      log("info", "正在拟人化输入 TikTok 文案与 #话题标签...");
      await humanType(page, captionEditor, baseText.slice(0, 2e3), { clearExisting: true });
      for (const rawTag of task.tags) {
        const cleanTag = rawTag.trim().replace(/^#+/, "");
        if (!cleanTag) continue;
        await page.keyboard.type(` #${cleanTag}`, { delay: 55 });
        await humanSleep(650, 1100);
        await page.keyboard.press("Enter").catch(() => {
        });
        await humanSleep(250, 450);
      }
    } else {
      log("warn", "未定位到文案输入框，将在发布前交由人工核对");
    }
    log("info", "正在等待 TikTok 媒体上传进度达 100%...");
    const postBtnSelectors = [
      'button[data-e2e="post_video_button"]',
      'button:has-text("Post"):not([disabled])',
      'button:has-text("发布"):not([disabled])'
    ];
    const uploadDeadline = Date.now() + 15 * 60 * 1e3;
    let readyPostBtn = null;
    while (Date.now() < uploadDeadline) {
      readyPostBtn = await findFirstVisible(page, postBtnSelectors, 3e3);
      if (readyPostBtn) {
        const isDisabled = await readyPostBtn.getAttribute("aria-disabled").catch(() => null);
        const htmlDisabled = await readyPostBtn.isDisabled().catch(() => false);
        if (!htmlDisabled && isDisabled !== "true") {
          break;
        }
      }
      await humanSleep(2e3, 3500);
    }
    if (!readyPostBtn) {
      await waitForUserIntervention(
        "媒体与文案已填写，但未检测到可点击的「Post / 发布」按钮（可能视频仍在转码或页面弹窗遮挡），请在浏览器窗口手动点击发布后点击「继续执行」。"
      );
      return {};
    }
    await humanSleep(1e3, 2e3);
    await humanClick(page, readyPostBtn);
    log("info", "已点击 Post 发布按钮，检测是否有二次确认弹窗...");
    await humanSleep(2500, 4e3);
    const confirmModalBtn = await findFirstVisible(
      page,
      [
        'button:has-text("Post now")',
        'button:has-text("Continue to post")',
        'button:has-text("立即发布")',
        'button:has-text("继续发布")'
      ],
      4500
    );
    if (confirmModalBtn) {
      await humanClick(page, confirmModalBtn);
      await humanSleep(3e3, 4500);
    } else {
      await humanSleep(2500, 4e3);
    }
    log("success", "TikTok 内容发布流程执行完毕");
    return {};
  }
}
class FacebookAdapter {
  descriptor = {
    id: "facebook",
    name: "Facebook",
    badgeColor: "#1877F2",
    loginUrl: "https://www.facebook.com/login",
    creatorUrl: "https://www.facebook.com",
    supportedContentTypes: ["short_video", "long_video", "image_text"],
    extraAccountFields: [
      {
        key: "fbPageUrl",
        label: "Facebook 公共主页链接 (短剧教程推荐创建公共主页挂链，留空则发个人号)",
        placeholder: "https://www.facebook.com/profile.php?id=... 或主页链接",
        description: "填入后发布时将自动打开该公共主页并切换为主页身份发帖挂推广链接"
      },
      {
        key: "fbShortVideoChannel",
        label: "短视频发布通道 (留空默认按短剧教程走「照片/视频」发帖挂蓝链；填 reels 则走 Reels)",
        placeholder: "默认留空即可 (教程推荐发帖挂链模式)",
        description: "主页「照片/视频」发帖模式支持视频说明里的短剧推广链接直接蓝字点击跳转"
      }
    ]
  };
  async publish(ctx) {
    const { task, profile } = ctx;
    if (!task.mediaPaths || task.mediaPaths.length === 0) {
      throw new Error("未选择要上传的 Facebook 媒体文件");
    }
    for (const p of task.mediaPaths) {
      if (!fs.existsSync(p)) {
        throw new Error(`本地媒体文件不存在: ${p}`);
      }
    }
    await this.ensureLoggedInAndSwitchIdentity(ctx);
    const channelPref = (profile.platformExtra?.fbShortVideoChannel || "").trim().toLowerCase();
    if (task.contentType === "short_video" && channelPref === "reels") {
      return this.publishReels(ctx);
    }
    return this.publishFeedPostOrVideo(ctx);
  }
  async ensureLoggedInAndSwitchIdentity(ctx) {
    const { page, profile, log, waitForUserIntervention } = ctx;
    const pageUrl = profile.platformExtra?.fbPageUrl?.trim();
    const entryUrl = pageUrl || "https://www.facebook.com/";
    log("info", `正在访问 Facebook (${entryUrl}) 检查登录态...`);
    await page.goto(entryUrl, { waitUntil: "domcontentloaded", timeout: 45e3 });
    await humanSleep(2500, 4e3);
    const loginInput = await findFirstVisible(
      page,
      ['input[name="email"]', 'form[action*="/login"] input[name="pass"]'],
      2500
    );
    if (loginInput || page.url().includes("/login")) {
      log("warn", "检测到当前环境尚未登录 Facebook，已挂起等待手动登录");
      await waitForUserIntervention(
        "检测到该环境尚未登录 Facebook。请在已打开的浏览器窗口完成登录（一次登录永久有效），完成后点击客户端「继续执行」。"
      );
      await page.goto(entryUrl, { waitUntil: "domcontentloaded", timeout: 45e3 });
      await humanSleep(2500, 4e3);
    }
    log("success", "Facebook 登录态有效");
    if (pageUrl) {
      const switchBtn = await findFirstVisible(
        page,
        [
          '[aria-label="立即切换"]',
          '[aria-label="切换"]',
          '[aria-label="Switch Now"]',
          '[aria-label="Switch"]',
          '[role="button"]:has-text("立即切换")',
          '[role="button"]:has-text("Switch Now")'
        ],
        4e3
      );
      if (switchBtn) {
        log("info", "检测到公共主页身份切换按钮，正在切换为公共主页身份...");
        await humanClick(page, switchBtn);
        await humanSleep(3200, 4800);
      }
    }
  }
  /**
   * Standard Short-Drama Promotion Workflow (Feishu SOP Chapter 6):
   * 1. Click "照片/视频" (Photo/video) on Home or Public Page
   * 2. Paste promo copywriting + clickable short-drama link / code into "分享你的新鲜事吧！"
   * 3. Upload edited short-drama video (<3 mins recommended) or images
   * 4. Wait for upload ready and click "发帖" / "发布" / "Post"
   */
  async publishFeedPostOrVideo(ctx) {
    const { page, profile, task, log, waitForUserIntervention } = ctx;
    const pageUrl = profile.platformExtra?.fbPageUrl?.trim();
    if (pageUrl && !page.url().includes(pageUrl.replace(/^https?:\/\/(www\.)?facebook\.com/i, ""))) {
      await page.goto(pageUrl, { waitUntil: "domcontentloaded", timeout: 45e3 });
      await humanSleep(2500, 3800);
    }
    const isVideo = task.contentType === "short_video" || task.contentType === "long_video";
    log(
      "info",
      `正在按短剧推广标准流程打开发帖框 (${isVideo ? "视频帖挂推广链接模式" : "图文动态模式"})...`
    );
    const composerTrigger = await findFirstVisible(
      page,
      [
        '[role="button"]:has-text("照片/视频")',
        '[role="button"]:has-text("Photo/video")',
        '[role="button"]:has-text("相片／影片")',
        '[role="button"]:has-text("分享你的新鲜事")',
        '[role="button"]:has-text("在想些什么")',
        `[role="button"]:has-text("What's on your mind")`,
        '[aria-label="发帖"]',
        '[aria-label="Create a post"]'
      ],
      14e3
    );
    if (composerTrigger) {
      await humanClick(page, composerTrigger);
      await humanSleep(1800, 3e3);
    } else {
      await waitForUserIntervention(
        "未自动定位到主页顶部的「照片/视频」按钮（若在公共主页请确认已切换为主页身份），请在窗口手动点开「创建帖子」弹窗后点击「继续执行」。"
      );
    }
    const fullText = formatCaptionWithTags(
      [task.title.trim(), task.description.trim()].filter(Boolean).join("\n"),
      task.tags
    );
    const textBox = await findFirstVisible(
      page,
      [
        '[role="dialog"] [contenteditable="true"][role="textbox"]',
        '[contenteditable="true"][role="textbox"]'
      ],
      1e4
    );
    if (textBox && fullText) {
      log("info", "正在拟人化输入短剧推广文案与下载链接/口令...");
      await humanType(page, textBox, fullText, { clearExisting: false });
      await humanSleep(1e3, 1800);
    }
    let dialogFileInput = page.locator('[role="dialog"] input[type="file"]').first();
    if (await dialogFileInput.count() === 0) {
      const addMediaBtn = await findFirstVisible(
        page,
        [
          '[role="dialog"] [aria-label*="照片/视频"]',
          '[role="dialog"] [aria-label*="添加照片/视频"]',
          '[role="dialog"] [aria-label*="Photo/video"]',
          '[role="dialog"] [role="button"]:has-text("添加照片/视频")',
          '[role="dialog"] [role="button"]:has-text("Add photos/videos")'
        ],
        5e3
      );
      if (addMediaBtn) {
        await humanClick(page, addMediaBtn);
        await humanSleep(900, 1500);
      }
      dialogFileInput = page.locator('[role="dialog"] input[type="file"], input[type="file"]').first();
    }
    if (await dialogFileInput.count() === 0) {
      await waitForUserIntervention(
        "请在「创建帖子」弹窗内点击一下绿色的「照片/视频」图标展开上传区域，随后点击客户端「继续执行」。"
      );
      dialogFileInput = page.locator('input[type="file"]').first();
    }
    if (isVideo) {
      log("info", `正在上传短剧推广视频文件: ${task.mediaPaths[0]}`);
      await dialogFileInput.setInputFiles(task.mediaPaths[0]);
    } else {
      log("info", `正在上传 ${task.mediaPaths.length} 张图片...`);
      await dialogFileInput.setInputFiles(task.mediaPaths);
    }
    await humanSleep(3e3, 5e3);
    log("info", "等待视频加载就绪并点击底部「发帖」按钮...");
    const postSelectors = [
      '[role="dialog"] [aria-label="发帖"]:not([aria-disabled="true"])',
      '[role="dialog"] [aria-label="发布"]:not([aria-disabled="true"])',
      '[role="dialog"] [aria-label="Post"]:not([aria-disabled="true"])',
      '[role="dialog"] [aria-label="下一步"]:not([aria-disabled="true"])',
      '[role="dialog"] [aria-label="Next"]:not([aria-disabled="true"])',
      '[role="dialog"] [role="button"]:has-text("发帖"):not([aria-disabled="true"])'
    ];
    let submitBtn = null;
    const deadline = Date.now() + 15 * 60 * 1e3;
    while (Date.now() < deadline) {
      submitBtn = await findFirstVisible(page, postSelectors, 3e3);
      if (submitBtn) break;
      await humanSleep(2e3, 3500);
    }
    if (!submitBtn) {
      await waitForUserIntervention(
        "短剧视频与推广链接已填入，请在弹窗内确认视频上传完毕并点击底部「发帖」，随后点击客户端「继续执行」。"
      );
      return {};
    }
    await humanClick(page, submitBtn);
    log("info", "已点击「发帖」，检查是否有二次发布确认步...");
    await humanSleep(2800, 4200);
    const secondSubmitBtn = await findFirstVisible(
      page,
      [
        '[role="dialog"] [aria-label="发帖"]:not([aria-disabled="true"])',
        '[role="dialog"] [aria-label="发布"]:not([aria-disabled="true"])',
        '[role="dialog"] [aria-label="Post"]:not([aria-disabled="true"])'
      ],
      4500
    );
    if (secondSubmitBtn) {
      await humanClick(page, secondSubmitBtn);
      await humanSleep(5e3, 7500);
    } else {
      await humanSleep(4500, 6500);
    }
    log("success", "Facebook 短剧视频帖（含推广链接/口令）发布完成！");
    return {};
  }
  async publishReels(ctx) {
    const { page, task, log, waitForUserIntervention } = ctx;
    const videoPath = task.mediaPaths[0];
    log("info", "正在进入 Facebook Reels 创作台上传竖屏短视频...");
    await page.goto("https://www.facebook.com/reels/create", {
      waitUntil: "domcontentloaded",
      timeout: 45e3
    });
    await humanSleep(2500, 4e3);
    const fileInput = page.locator('input[type="file"]').first();
    if (await fileInput.count() === 0) {
      await waitForUserIntervention(
        "未定位到 Facebook Reels 视频上传框，请在窗口确认已进入 Reels 创建页面后点击「继续执行」。"
      );
    }
    await page.locator('input[type="file"]').first().setInputFiles(videoPath);
    await humanSleep(3500, 5500);
    for (let step = 1; step <= 2; step++) {
      const nextBtn = await findFirstVisible(
        page,
        [
          '[aria-label="下一步"]',
          '[aria-label="Next"]',
          '[role="button"]:has-text("下一步")',
          '[role="button"]:has-text("Next")'
        ],
        12e3
      );
      if (nextBtn) {
        await humanClick(page, nextBtn);
        await humanSleep(1800, 3e3);
      }
    }
    const captionText = formatCaptionWithTags(
      [task.title.trim(), task.description.trim()].filter(Boolean).join("\n"),
      task.tags
    );
    const descEditor = await findFirstVisible(
      page,
      ['[contenteditable="true"][role="textbox"]'],
      1e4
    );
    if (descEditor && captionText) {
      await humanType(page, descEditor, captionText.slice(0, 2200), { clearExisting: false });
      await humanSleep(1e3, 1800);
    }
    const publishBtn = await findFirstVisible(
      page,
      [
        '[aria-label="发布"]',
        '[aria-label="发帖"]',
        '[aria-label="Publish"]',
        '[role="button"]:has-text("发布")',
        '[role="button"]:has-text("Publish")'
      ],
      15e3
    );
    if (publishBtn) {
      await humanClick(page, publishBtn);
      await humanSleep(5e3, 7500);
      log("success", "Facebook Reels 短视频发布完成");
    } else {
      await waitForUserIntervention(
        "Reels 视频与文案已准备就绪，请在窗口中点击「发布」，完成后点击客户端「继续执行」。"
      );
    }
    return {};
  }
}
function createPlatformRegistry() {
  const registry = new PlatformRegistry();
  registry.register(new YouTubeAdapter());
  registry.register(new TikTokAdapter());
  registry.register(new FacebookAdapter());
  return registry;
}
class TaskRunner {
  constructor(db, launcher, registry, onTasksChanged) {
    this.db = db;
    this.launcher = launcher;
    this.registry = registry;
    this.onTasksChanged = onTasksChanged;
  }
  timer = null;
  activeTaskIds = /* @__PURE__ */ new Set();
  busyProfileIds = /* @__PURE__ */ new Set();
  interventionGates = /* @__PURE__ */ new Map();
  onTasksChanged;
  start() {
    if (this.timer) return;
    for (const t of this.db.listTasks()) {
      if (t.status === "running" || t.status === "waiting_user") {
        this.db.updateTaskStatus(t.id, {
          status: "failed",
          waitingReason: null,
          errorMessage: "上次客户端关闭导致执行中断，可点击重试重新发布",
          appendLog: { level: "warn", message: "检测到应用重启，已重置未完成状态" }
        });
      }
    }
    this.timer = setInterval(() => {
      void this.tick();
    }, 2500);
    void this.tick();
  }
  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const [, gate] of this.interventionGates) {
      gate.cancel("应用正在退出");
    }
    this.interventionGates.clear();
  }
  triggerImmediateTick() {
    void this.tick();
  }
  resumeWaitingTask(taskId) {
    const gate = this.interventionGates.get(taskId);
    if (!gate) return false;
    this.interventionGates.delete(taskId);
    gate.resume();
    return true;
  }
  cancelTask(taskId) {
    const gate = this.interventionGates.get(taskId);
    if (gate) {
      this.interventionGates.delete(taskId);
      gate.cancel("用户手动取消了任务");
      return;
    }
    const task = this.db.getTask(taskId);
    if (!task) return;
    if (task.status === "pending" || task.status === "scheduled") {
      this.db.updateTaskStatus(taskId, {
        status: "cancelled",
        appendLog: { level: "warn", message: "任务已被用户取消" }
      });
      this.onTasksChanged?.();
    }
  }
  retryTask(taskId) {
    const task = this.db.getTask(taskId);
    if (!task) return;
    if (this.activeTaskIds.has(taskId)) return;
    this.db.updateTaskStatus(taskId, {
      status: "pending",
      waitingReason: null,
      errorMessage: null,
      appendLog: { level: "info", message: "用户触发重新执行，已重新加入队列" }
    });
    this.onTasksChanged?.();
    void this.tick();
  }
  async tick() {
    const settings = this.db.getSettings();
    const maxConcurrency = Math.max(1, settings.maxConcurrentTasks || 2);
    const now = Date.now();
    const allTasks = this.db.listTasks();
    for (const t of allTasks) {
      if (t.status === "scheduled" && t.scheduledAt) {
        const dueTime = new Date(t.scheduledAt).getTime();
        if (dueTime <= now) {
          this.db.updateTaskStatus(t.id, {
            status: "pending",
            appendLog: { level: "info", message: "到达预定发布时间，转入执行队列" }
          });
          this.onTasksChanged?.();
        }
      }
    }
    if (this.activeTaskIds.size >= maxConcurrency) return;
    const pendingTasks = this.db.listTasks().filter((t) => t.status === "pending").reverse();
    for (const candidate of pendingTasks) {
      if (this.activeTaskIds.size >= maxConcurrency) break;
      if (this.activeTaskIds.has(candidate.id)) continue;
      if (this.busyProfileIds.has(candidate.profileId)) continue;
      if (this.launcher.getRuntimeStatus(candidate.profileId) !== "stopped") continue;
      void this.executeTask(candidate.id, candidate.profileId);
    }
  }
  async executeTask(taskId, profileId) {
    this.activeTaskIds.add(taskId);
    this.busyProfileIds.add(profileId);
    const log = (level, message) => {
      this.db.updateTaskStatus(taskId, { appendLog: { level, message } });
      this.onTasksChanged?.();
    };
    this.db.updateTaskStatus(taskId, {
      status: "running",
      waitingReason: null,
      errorMessage: null,
      appendLog: { level: "info", message: "正在拉起独立防关联环境与代理隧道..." }
    });
    this.onTasksChanged?.();
    let releaseBrowser = null;
    let failed = false;
    try {
      const task = this.db.getTask(taskId);
      if (!task) return;
      const adapter = this.registry.get(task.platform);
      if (!adapter) {
        throw new Error(`未注册平台适配器: ${task.platform}`);
      }
      const { context, profile, release } = await this.launcher.acquireAutomationContext(profileId);
      releaseBrowser = release;
      const pages = context.pages();
      const page = pages.length > 0 ? pages[0] : await context.newPage();
      await page.bringToFront().catch(() => {
      });
      const waitForUserIntervention = (reason) => {
        this.db.updateTaskStatus(taskId, {
          status: "waiting_user",
          waitingReason: reason,
          appendLog: { level: "warn", message: `暂停等待人工操作: ${reason}` }
        });
        this.onTasksChanged?.();
        return new Promise((resolve, reject) => {
          this.interventionGates.set(taskId, {
            resume: () => {
              this.db.updateTaskStatus(taskId, {
                status: "running",
                waitingReason: null,
                appendLog: { level: "info", message: "人工确认完成，恢复自动化发布流程..." }
              });
              this.onTasksChanged?.();
              resolve();
            },
            cancel: (cancelMsg) => {
              reject(new Error(cancelMsg || "任务已取消"));
            }
          });
        });
      };
      const refreshedTask = this.db.getTask(taskId);
      const result = await adapter.publish({
        context,
        page,
        profile,
        task: refreshedTask,
        log,
        waitForUserIntervention
      });
      if (refreshedTask.platform === "youtube" || refreshedTask.platform === "tiktok" || refreshedTask.platform === "facebook") {
        this.db.recordDetectedPlatformAuth(profileId, refreshedTask.platform, "已登录");
      } else {
        this.db.updateProfile({ id: profileId, authStatus: "logged_in" });
      }
      this.db.updateTaskStatus(taskId, {
        status: "completed",
        waitingReason: null,
        publishedUrl: result.publishedUrl || null,
        appendLog: {
          level: "success",
          message: result.publishedUrl ? `发布成功！作品链接: ${result.publishedUrl}` : "发布任务已完成，会话状态已自动保存至独立环境目录"
        }
      });
      this.onTasksChanged?.();
    } catch (err) {
      failed = true;
      const msg = err instanceof Error ? err.message : String(err);
      const isCancelled = msg.includes("取消");
      this.db.updateTaskStatus(taskId, {
        status: isCancelled ? "cancelled" : "failed",
        waitingReason: null,
        errorMessage: msg,
        appendLog: { level: isCancelled ? "warn" : "error", message: msg }
      });
      this.onTasksChanged?.();
    } finally {
      this.interventionGates.delete(taskId);
      if (releaseBrowser) {
        const keepOpen = failed && this.db.getSettings().keepBrowserOpenOnFail;
        await releaseBrowser(keepOpen);
      }
      this.activeTaskIds.delete(taskId);
      this.busyProfileIds.delete(profileId);
      void this.tick();
    }
  }
}
const execFileAsync$1 = util.promisify(child_process.execFile);
function compareSemver(a, b) {
  const pa = a.replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}
function parseGitHubRepoSlug(input) {
  const trimmed = input.trim().replace(/\.git$/i, "").replace(/\/+$/, "");
  if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(trimmed)) {
    return trimmed;
  }
  const match = trimmed.match(/^https?:\/\/github\.com\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)$/i);
  return match ? match[1] : null;
}
class OnlineUpdater {
  appRoot;
  otaMetaPath;
  tempDir;
  cachedManifest = null;
  state;
  onStateChange;
  constructor(dataDir, onStateChange) {
    this.appRoot = electron.app.getAppPath();
    this.otaMetaPath = path.join(dataDir, "ota-version.json");
    this.tempDir = path.join(dataDir, "updates-temp");
    fs.mkdirSync(this.tempDir, { recursive: true });
    this.onStateChange = onStateChange;
    this.state = {
      currentVersion: this.readCurrentVersion(),
      checking: false,
      downloading: false,
      updateAvailable: false,
      percent: 0,
      statusText: "当前已是最新版本"
    };
  }
  readCurrentVersion() {
    let pkgVer = electron.app.getVersion() || "1.0.0";
    try {
      const pkgPath = path.join(this.appRoot, "package.json");
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
        if (pkg.version) pkgVer = String(pkg.version);
      }
    } catch {
    }
    if (fs.existsSync(this.otaMetaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(this.otaMetaPath, "utf8"));
        if (meta.version && compareSemver(String(meta.version), pkgVer) > 0) {
          return String(meta.version);
        }
      } catch {
      }
    }
    return pkgVer;
  }
  getState() {
    return {
      ...this.state,
      currentVersion: this.readCurrentVersion()
    };
  }
  emit(patch) {
    this.state = {
      ...this.state,
      ...patch,
      currentVersion: this.readCurrentVersion()
    };
    this.onStateChange?.(this.getState());
    return this.getState();
  }
  async resolveManifestFromSource(sourceInput) {
    const repoSlug = parseGitHubRepoSlug(sourceInput);
    if (repoSlug) {
      const apiUrl = `https://api.github.com/repos/${repoSlug}/releases/latest`;
      const raw2 = await this.fetchText(apiUrl);
      const release = JSON.parse(raw2);
      const tagName = String(release.tag_name || "").replace(/^v/i, "");
      if (!tagName) {
        throw new Error(`GitHub 仓库 ${repoSlug} 尚未发布任何 Release 版本`);
      }
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const latestJsonAsset = assets.find(
        (a) => String(a.name || "").toLowerCase() === "latest.json"
      );
      let sha256;
      if (latestJsonAsset && latestJsonAsset.browser_download_url) {
        try {
          const metaRaw = await this.fetchText(String(latestJsonAsset.browser_download_url));
          const parsedMeta = JSON.parse(metaRaw);
          sha256 = parsedMeta.sha256;
        } catch {
        }
      }
      const bundleAsset = assets.find((a) => {
        const name = String(a.name || "").toLowerCase();
        return name.startsWith("app-bundle") && name.endsWith(".zip");
      });
      const exeAsset = assets.find((a) => String(a.name || "").toLowerCase().endsWith(".exe"));
      return {
        version: tagName,
        releaseDate: release.published_at ? String(release.published_at) : void 0,
        notes: release.body ? String(release.body) : `GitHub Release v${tagName}`,
        bundleZipUrl: bundleAsset?.browser_download_url ? String(bundleAsset.browser_download_url) : void 0,
        installerUrl: exeAsset?.browser_download_url ? String(exeAsset.browser_download_url) : void 0,
        sha256
      };
    }
    const raw = await this.fetchText(sourceInput);
    const manifest = JSON.parse(raw);
    if (!manifest || !manifest.version) {
      throw new Error("远端更新清单格式无效（缺少 version 字段）");
    }
    return manifest;
  }
  async checkForUpdates(sourceInput, silent = false) {
    const trimmed = sourceInput.trim();
    if (!trimmed) {
      if (!silent) {
        return this.emit({
          checking: false,
          error: "请先绑定 GitHub 仓库地址（如 username/matrix-browser）",
          statusText: "尚未绑定 GitHub 更新仓库"
        });
      }
      return this.getState();
    }
    this.emit({
      checking: true,
      error: void 0,
      statusText: "正在连接 GitHub Releases 检查最新版本..."
    });
    try {
      const manifest = await this.resolveManifestFromSource(trimmed);
      this.cachedManifest = manifest;
      const current = this.readCurrentVersion();
      const hasNewer = compareSemver(manifest.version, current) > 0;
      if (hasNewer) {
        return this.emit({
          checking: false,
          updateAvailable: true,
          latestVersion: manifest.version,
          releaseNotes: manifest.notes || "",
          statusText: `发现 GitHub 新版本 v${manifest.version}，可一键在线升级`
        });
      }
      return this.emit({
        checking: false,
        updateAvailable: false,
        latestVersion: manifest.version,
        releaseNotes: manifest.notes || "",
        statusText: `当前 v${current} 已是 GitHub 最新版本`
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return this.emit({
        checking: false,
        error: silent ? void 0 : msg,
        statusText: silent ? "就绪" : `检查更新提示: ${msg}`
      });
    }
  }
  async applyUpdate(sourceInput) {
    if (this.state.downloading) return;
    if (!this.cachedManifest) {
      await this.checkForUpdates(sourceInput, false);
    }
    const manifest = this.cachedManifest;
    if (!manifest || !this.state.updateAvailable) {
      throw new Error("当前没有可安装的在线更新版本");
    }
    if (manifest.bundleZipUrl) {
      const zipPath = path.join(this.tempDir, `ota-${manifest.version}.zip`);
      try {
        this.emit({
          downloading: true,
          percent: 2,
          error: void 0,
          statusText: `正在从 GitHub 下载热更新包 v${manifest.version}...`
        });
        await this.downloadFile(manifest.bundleZipUrl, zipPath);
        if (manifest.sha256) {
          this.emit({ percent: 92, statusText: "正在校验 SHA-256 完整性..." });
          const digest = crypto.createHash("sha256").update(fs.readFileSync(zipPath)).digest("hex");
          if (digest.toLowerCase() !== manifest.sha256.trim().toLowerCase()) {
            throw new Error("更新包 SHA-256 校验不一致，已取消覆盖");
          }
        }
        this.emit({ percent: 96, statusText: "正在写入更新并自动重启软件..." });
        await this.extractZip(zipPath, this.appRoot);
        fs.writeFileSync(
          this.otaMetaPath,
          JSON.stringify(
            {
              version: manifest.version,
              updatedAt: (/* @__PURE__ */ new Date()).toISOString()
            },
            null,
            2
          ),
          "utf8"
        );
        try {
          fs.unlinkSync(zipPath);
        } catch {
        }
        this.emit({
          downloading: false,
          updateAvailable: false,
          percent: 100,
          statusText: `升级至 v${manifest.version} 完成，正在自动重启...`
        });
        setTimeout(() => {
          electron.app.relaunch();
          electron.app.exit(0);
        }, 900);
        return;
      } catch (err) {
        try {
          if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
        } catch {
        }
        const msg = err instanceof Error ? err.message : String(err);
        this.emit({
          downloading: false,
          percent: 0,
          error: msg,
          statusText: "在线更新失败"
        });
        throw err;
      }
    }
    if (manifest.installerUrl) {
      const exePath = path.join(this.tempDir, `MatrixBrowser-Setup-${manifest.version}.exe`);
      try {
        this.emit({
          downloading: true,
          percent: 2,
          error: void 0,
          statusText: `正在从 GitHub 下载安装包 v${manifest.version}...`
        });
        await this.downloadFile(manifest.installerUrl, exePath);
        this.emit({
          downloading: false,
          percent: 100,
          statusText: "下载完成，正在启动安装向导..."
        });
        await electron.shell.openPath(exePath);
        setTimeout(() => electron.app.quit(), 800);
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.emit({
          downloading: false,
          percent: 0,
          error: msg,
          statusText: "下载安装包失败"
        });
        throw err;
      }
    }
    throw new Error("该 GitHub Release 未包含 app-bundle-*.zip 或 .exe 安装包附件");
  }
  async extractZip(zipPath, destDir) {
    try {
      await execFileAsync$1("tar.exe", ["-xf", zipPath, "-C", destDir]);
    } catch {
      await execFileAsync$1("powershell.exe", [
        "-NoProfile",
        "-Command",
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`
      ]);
    }
  }
  fetchText(url2) {
    return new Promise((resolve, reject) => {
      const client = url2.startsWith("https:") ? https : http;
      const req = client.get(
        url2,
        {
          headers: {
            "User-Agent": "MatrixBrowser-Updater/1.0",
            Accept: "application/vnd.github+json",
            "Cache-Control": "no-cache"
          }
        },
        (res) => {
          if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            this.fetchText(res.headers.location).then(resolve).catch(reject);
            return;
          }
          if (res.statusCode === 404) {
            reject(new Error("未找到对应的 GitHub 仓库或尚未发布首个 Release (404)"));
            return;
          }
          if (res.statusCode !== 200) {
            reject(new Error(`HTTP ${res.statusCode}`));
            return;
          }
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        }
      );
      req.setTimeout(15e3, () => req.destroy(new Error("连接 GitHub 超时")));
      req.on("error", reject);
    });
  }
  downloadFile(url2, destPath) {
    return new Promise((resolve, reject) => {
      const doGet = (targetUrl) => {
        const client = targetUrl.startsWith("https:") ? https : http;
        const req = client.get(
          targetUrl,
          { headers: { "User-Agent": "MatrixBrowser-Updater/1.0" } },
          (res) => {
            if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
              doGet(res.headers.location);
              return;
            }
            if (res.statusCode !== 200) {
              reject(new Error(`下载失败 (HTTP ${res.statusCode})`));
              return;
            }
            const total = Number(res.headers["content-length"] || 0);
            let downloaded = 0;
            let lastTick = 0;
            const out = fs.createWriteStream(destPath);
            res.on("data", (chunk) => {
              downloaded += chunk.length;
              const now = Date.now();
              if (now - lastTick > 250) {
                lastTick = now;
                const pct = total > 0 ? Math.min(90, Math.round(downloaded / total * 90)) : 50;
                this.emit({
                  downloading: true,
                  percent: pct,
                  statusText: `正在下载更新包: ${(downloaded / 1048576).toFixed(2)} MB`
                });
              }
            });
            res.pipe(out);
            out.on("finish", () => out.close(() => resolve()));
            out.on("error", reject);
          }
        );
        req.on("error", reject);
      };
      doGet(url2);
    });
  }
}
const execFileAsync = util.promisify(child_process.execFile);
const VIDEO_EXT_RE = /\.(mp4|mov|mkv|webm|ts)$/i;
function listVideosRecursively(dir, maxDepth = 3) {
  if (!fs.existsSync(dir) || maxDepth < 0) return [];
  const results = [];
  try {
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      try {
        const st = fs.statSync(full);
        if (st.isDirectory()) {
          results.push(...listVideosRecursively(full, maxDepth - 1));
        } else if (st.isFile() && VIDEO_EXT_RE.test(entry)) {
          results.push(full);
        }
      } catch {
      }
    }
  } catch {
  }
  return results.sort((a, b) => a.localeCompare(b, void 0, { numeric: true }));
}
async function resolveFfmpegPath() {
  try {
    const mod = await import("ffmpeg-static");
    const p = mod.default || mod;
    if (p && typeof p === "string" && fs.existsSync(p)) {
      return p;
    }
  } catch {
  }
  return "ffmpeg";
}
class DramaPipelineEngine {
  constructor(db, taskRunner, onProgress, onTasksCreated) {
    this.db = db;
    this.taskRunner = taskRunner;
    this.onProgress = onProgress;
    this.onTasksCreated = onTasksCreated;
  }
  progress = {
    running: false,
    stage: "idle",
    percent: 0,
    message: "就绪",
    logs: []
  };
  getProgress() {
    return { ...this.progress, logs: [...this.progress.logs] };
  }
  emit(patch, logLine) {
    const nextLogs = logLine ? [...this.progress.logs, logLine] : this.progress.logs;
    this.progress = {
      ...this.progress,
      ...patch,
      logs: nextLogs
    };
    this.onProgress?.(this.getProgress());
  }
  async runPipeline(input) {
    if (this.progress.running) {
      throw new Error("当前已有一个全自动选剧剪辑任务正在运行，请等待其完成后再提交");
    }
    const { drama, targets } = input;
    if (targets.length === 0) {
      throw new Error("请至少勾选一个要发布的目标账号环境");
    }
    const workDir = path.join(
      this.db.dataDir,
      "drama-workspace",
      `${drama.taskId}-${Date.now()}`
    );
    const rawDir = path.join(workDir, "raw");
    const outDir = path.join(workDir, "output");
    fs.mkdirSync(rawDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    this.progress = {
      running: true,
      stage: "downloading",
      percent: 3,
      message: `开始处理剧目《${drama.title}》...`,
      logs: [`[${(/* @__PURE__ */ new Date()).toLocaleTimeString("zh-CN", { hour12: false })}] 启动全自动短剧流水线：${drama.title}`]
    };
    this.onProgress?.(this.getProgress());
    try {
      const ffmpegExe = await resolveFfmpegPath();
      const needsShortVideo = targets.some((t) => t.platform !== "youtube");
      const needsLongVideo = targets.some((t) => t.platform === "youtube");
      const maxNeededEpisodes = needsLongVideo ? Math.max(2, input.youtubeMergeEpisodes || 8) : 3;
      let episodeFiles = [];
      if (input.localEpisodesDir && fs.existsSync(input.localEpisodesDir)) {
        this.emit(
          { stage: "downloading", percent: 12, message: "正在读取所选本地/云盘剧集目录..." },
          `读取本地素材文件夹: ${input.localEpisodesDir}`
        );
        episodeFiles = listVideosRecursively(input.localEpisodesDir).slice(0, maxNeededEpisodes);
      } else if (drama.episodeVideoUrls.length > 0) {
        const toDownload = drama.episodeVideoUrls.slice(0, maxNeededEpisodes);
        for (let i = 0; i < toDownload.length; i++) {
          const ep = toDownload[i];
          const destFile = path.join(rawDir, `ep_${String(ep.episode).padStart(3, "0")}.mp4`);
          const pct = 5 + Math.round((i + 1) / toDownload.length * 35);
          this.emit(
            {
              stage: "downloading",
              percent: pct,
              message: `正在高速下载原片第 ${ep.episode} 集 (${i + 1}/${toDownload.length})...`
            },
            `下载第 ${ep.episode} 集原片...`
          );
          if (/\.m3u8(\?|$)/i.test(ep.url)) {
            await execFileAsync(
              ffmpegExe,
              [
                "-y",
                "-headers",
                "Referer: https://haiwai.yd126.com/\r\n",
                "-i",
                ep.url,
                "-c",
                "copy",
                destFile
              ],
              { timeout: 5 * 60 * 1e3, windowsHide: true }
            );
          } else {
            await this.downloadFileWithReferer(ep.url, destFile);
          }
          episodeFiles.push(destFile);
        }
      } else if (drama.externalMaterialUrl && /\.zip(\?|$)/i.test(drama.externalMaterialUrl)) {
        const zipPath = path.join(rawDir, "drama_bundle.zip");
        this.emit(
          { stage: "downloading", percent: 18, message: "正在下载剧方 .zip 原片资源包..." },
          `检测到直链压缩包素材，开始下载: ${drama.externalMaterialUrl}`
        );
        await this.downloadFileWithReferer(drama.externalMaterialUrl, zipPath);
        const extractDir = path.join(rawDir, "extracted");
        fs.mkdirSync(extractDir, { recursive: true });
        this.emit({ percent: 35, message: "正在解压剧集视频文件..." }, "解压剧方资源包...");
        await execFileAsync("tar.exe", ["-xf", zipPath, "-C", extractDir], {
          timeout: 3 * 60 * 1e3,
          windowsHide: true
        });
        episodeFiles = listVideosRecursively(extractDir).slice(0, maxNeededEpisodes);
      }
      if (episodeFiles.length === 0) {
        throw new Error(
          drama.externalMaterialUrl ? `该剧场未提供直链视频流，仅提供外链网盘素材 (${drama.externalMaterialUrl})。请先下载到云盘或本地文件夹，并在右侧选择「补充本地/云盘原片目录」后再启动。` : "未能从当前详情页提取到可下载的剧集视频直链，请确认已进入有播放源的短剧详情页或手动指定原片目录。"
        );
      }
      const coverPath = path.join(outDir, "cover.jpg");
      if (drama.coverUrl && /^https?:\/\//i.test(drama.coverUrl)) {
        await this.downloadFileWithReferer(drama.coverUrl, coverPath).catch(() => {
        });
      }
      if (!fs.existsSync(coverPath)) {
        await execFileAsync(
          ffmpegExe,
          ["-y", "-ss", "3", "-i", episodeFiles[0], "-frames:v", "1", "-q:v", "2", coverPath],
          { timeout: 3e4, windowsHide: true }
        ).catch(() => {
        });
      }
      let shortOutputPath = "";
      let longOutputPath = "";
      const vfFilter = input.enableDeduplication ? "scale=iw*1.04:ih*1.04,crop=trunc(iw/1.04/2)*2:trunc(ih/1.04/2)*2,eq=contrast=1.03:saturation=1.05:brightness=0.01,setpts=PTS/1.03" : "scale=trunc(iw/2)*2:trunc(ih/2)*2";
      const afArgs = input.enableDeduplication ? ["-af", "atempo=1.03"] : [];
      if (needsShortVideo) {
        this.emit(
          {
            stage: "editing_short",
            percent: 52,
            message: "正在使用 FFmpeg 自动合成 <3 分钟悬念卡点切片并进行画幅/色彩/声纹去重..."
          },
          `开始合成 TikTok / Facebook 短视频成片（上限 ${input.shortCutMaxSeconds} 秒，开启深度去重: ${input.enableDeduplication ? "是" : "否"}）`
        );
        const shortEps = episodeFiles.slice(0, Math.min(3, episodeFiles.length));
        const shortConcatTxt = path.join(workDir, "concat_short.txt");
        fs.writeFileSync(
          shortConcatTxt,
          shortEps.map((p) => `file '${p.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"),
          "utf8"
        );
        shortOutputPath = path.join(outDir, `short_dedup_${drama.taskId}.mp4`);
        const maxSec = Math.max(30, Math.min(178, input.shortCutMaxSeconds || 135));
        await execFileAsync(
          ffmpegExe,
          [
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            shortConcatTxt,
            "-ss",
            "1.2",
            "-t",
            String(maxSec),
            "-vf",
            vfFilter,
            ...afArgs,
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "23",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-map_metadata",
            "-1",
            "-movflags",
            "+faststart",
            shortOutputPath
          ],
          { timeout: 15 * 60 * 1e3, windowsHide: true }
        );
        this.emit({ percent: 70 }, `短视频高潮切片去重渲染完成: ${shortOutputPath}`);
      }
      if (needsLongVideo) {
        this.emit(
          {
            stage: "editing_long",
            percent: 76,
            message: `正在使用 FFmpeg 将前 ${episodeFiles.length} 集免费集自动合并为 YouTube 中长视频并去重...`
          },
          `开始合成 YouTube 多集连播中长视频（共合并 ${episodeFiles.length} 集）...`
        );
        const longConcatTxt = path.join(workDir, "concat_long.txt");
        fs.writeFileSync(
          longConcatTxt,
          episodeFiles.map((p) => `file '${p.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"),
          "utf8"
        );
        longOutputPath = path.join(outDir, `youtube_compilation_${drama.taskId}.mp4`);
        await execFileAsync(
          ffmpegExe,
          [
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            longConcatTxt,
            "-ss",
            "1.2",
            "-vf",
            vfFilter,
            ...afArgs,
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "24",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-map_metadata",
            "-1",
            "-movflags",
            "+faststart",
            longOutputPath
          ],
          { timeout: 35 * 60 * 1e3, windowsHide: true }
        );
        this.emit({ percent: 92 }, `YouTube 多集合集长视频渲染完成: ${longOutputPath}`);
      }
      this.emit(
        {
          stage: "dispatching",
          percent: 96,
          message: "正在按各平台归因规则生成专属链接/口令发布任务并启动自动上传..."
        },
        "正在向目标防关联账号环境派发自动化发布任务..."
      );
      const createdTaskIds = [];
      const theaterTag = (drama.theaterName || "").replace(/[^a-zA-Z0-9]/g, "");
      const baseTags = ["drama", "ShortDrama", "movie", "tvseries", ...theaterTag ? [theaterTag] : []];
      for (const target of targets) {
        const plat = target.platform;
        const spread = this.pickSpreadForPlatform(drama, plat);
        const { title, description } = this.composePlatformCopy(
          drama,
          plat,
          spread,
          input.hideTitleOnTikTok
        );
        const isYt = plat === "youtube";
        const task = this.db.createTask({
          title,
          description,
          tags: baseTags,
          contentType: isYt ? "long_video" : "short_video",
          mediaPaths: [isYt ? longOutputPath : shortOutputPath],
          coverPath: fs.existsSync(coverPath) ? coverPath : void 0,
          platform: target.platform,
          profileId: target.profileId,
          visibility: input.visibility || "public"
        });
        createdTaskIds.push(task.id);
      }
      this.onTasksCreated?.();
      this.taskRunner.triggerImmediateTick();
      this.emit(
        {
          running: false,
          stage: "done",
          percent: 100,
          message: `全自动剪辑完成！已派发 ${createdTaskIds.length} 个自动发布任务正在后台上传发布`,
          createdTaskIds
        },
        `已成功派发 ${createdTaskIds.length} 个平台自动发布任务，浏览器队列已接管自动上传直至发布完成！`
      );
      return createdTaskIds;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.emit(
        {
          running: false,
          stage: "error",
          error: msg,
          message: `流水线中断: ${msg}`
        },
        `错误: ${msg}`
      );
      throw err;
    }
  }
  pickSpreadForPlatform(drama, platform) {
    const map = drama.spreadByPlatform || {};
    if (map[platform]) return map[platform];
    const fallback = map.facebook || map.tiktok || map.youtube || map.instagram;
    return fallback || {
      platform
    };
  }
  composePlatformCopy(drama, platform, spread, hideTitleOnTikTok) {
    const code = spread.promoCode?.trim() || "";
    const link = spread.dramaLink?.trim() || spread.appLink?.trim() || "";
    const rawOfficialCopy = spread.promoCopywriting?.trim() || "";
    const appName = drama.theaterName?.trim() || "ShortDrama";
    if (platform === "tiktok") {
      if (hideTitleOnTikTok) {
        const hookTitle = code ? `Wait till the end... 😱 Search code "${code}" on ${appName} to watch the full story!` : `Wait for the twist at the end! 😱🔥`;
        let safeCopy = rawOfficialCopy;
        if (drama.title && safeCopy) {
          safeCopy = safeCopy.split(drama.title).join("this drama");
        }
        if (!safeCopy) {
          safeCopy = code ? `Install "${appName}" app & search code "${code}" to watch all episodes!${link ? `
🔗 ${link}` : ""}` : link ? `Watch full series here 👇
${link}` : drama.synopsis || "";
        }
        return { title: hookTitle.slice(0, 90), description: safeCopy };
      }
      return {
        title: `${drama.title}${code ? ` (Code: ${code})` : ""}`.slice(0, 90),
        description: rawOfficialCopy || [
          link ? `👇Watch the full
🔗${link}` : "",
          code ? `Search "${code}" on ${appName} to view the whole series!` : "",
          drama.synopsis || ""
        ].filter(Boolean).join("\n")
      };
    }
    if (platform === "youtube") {
      const ytTitle = `${drama.title} | Full Episodes Preview${code ? ` (Code: ${code})` : ""}`.slice(
        0,
        98
      );
      const ytDesc = rawOfficialCopy || [
        link ? `👇 Watch the full drama series here:
🔗 ${link}` : "",
        spread.appLink && spread.appLink !== link ? `📱 Download App: ${spread.appLink}` : "",
        code ? `🔑 Or install "${appName}" and search code: "${code}"` : "",
        drama.synopsis ? `
📖 Storyline:
${drama.synopsis}` : ""
      ].filter(Boolean).join("\n");
      return { title: ytTitle, description: ytDesc };
    }
    const fbTitle = hideTitleOnTikTok ? "" : drama.title;
    const fbDesc = rawOfficialCopy || [
      link ? `👇Watch the full
🔗${link}` : "",
      code ? `look up "${code}", and view the whole series!` : "",
      drama.synopsis ? `🌟 ${drama.synopsis}` : ""
    ].filter(Boolean).join("\n");
    return { title: fbTitle, description: fbDesc };
  }
  downloadFileWithReferer(url2, destPath) {
    return new Promise((resolve, reject) => {
      const doGet = (targetUrl) => {
        const client = targetUrl.startsWith("https:") ? https : http;
        const req = client.get(
          targetUrl,
          {
            headers: {
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36",
              Referer: "https://haiwai.yd126.com/"
            }
          },
          (res) => {
            if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
              doGet(res.headers.location);
              return;
            }
            if (res.statusCode !== 200) {
              reject(new Error(`下载素材失败 (HTTP ${res.statusCode})`));
              return;
            }
            const out = fs.createWriteStream(destPath);
            res.pipe(out);
            out.on("finish", () => out.close(() => resolve()));
            out.on("error", reject);
          }
        );
        req.setTimeout(9e4, () => req.destroy(new Error("素材下载连接超时")));
        req.on("error", reject);
      };
      doGet(url2);
    });
  }
}
const MY_DRIVE_NAMES = ["My Drive", "我的云端硬盘", "我的雲端硬碟"];
const MEDIA_IMAGE_EXT = /\.(jpe?g|png|webp)$/i;
function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
function withMyDrive(root) {
  for (const name of MY_DRIVE_NAMES) {
    const p = path.join(root, name);
    if (isDir(p)) return p;
  }
  return root;
}
function listVolumesLabeledGoogleDrive() {
  return new Promise((resolve) => {
    if (process.platform !== "win32") return resolve([]);
    child_process.execFile(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-CimInstance Win32_LogicalDisk | Where-Object { $_.VolumeName -match 'Google Drive' } | ForEach-Object { $_.DeviceID }"
      ],
      { timeout: 8e3, windowsHide: true },
      (err, stdout) => {
        if (err) return resolve([]);
        resolve(
          String(stdout).split(/\r?\n/).map((s) => s.trim()).filter((s) => /^[A-Za-z]:$/.test(s)).map((s) => `${s}\\`)
        );
      }
    );
  });
}
async function detectCloudDriveDirs() {
  const found = [];
  for (const root of await listVolumesLabeledGoogleDrive()) {
    if (isDir(root)) found.push(withMyDrive(root));
  }
  const home = os.homedir();
  for (const name of [...MY_DRIVE_NAMES, "Google Drive", "GoogleDrive"]) {
    const p = path.join(home, name);
    if (isDir(p)) found.push(withMyDrive(p));
  }
  return Array.from(new Set(found));
}
async function resolveCloudDir(configured) {
  if (configured && fs.existsSync(configured)) return configured;
  const detected = await detectCloudDriveDirs();
  return detected[0] || "";
}
function listImagesInFolder(dir) {
  try {
    return fs.readdirSync(dir).filter((f) => MEDIA_IMAGE_EXT.test(f)).sort((a, b) => a.localeCompare(b, void 0, { numeric: true })).map((f) => path.join(dir, f)).filter((p) => {
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
}
function broadcastToRenderers(channel, payload) {
  for (const win of electron.BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  }
}
function registerIpcHandlers(deps) {
  const { db, kernelManager, proxyBridge, launcher, registry, taskRunner, updater, dramaEngine } = deps;
  electron.ipcMain.handle("drama:getProgress", () => dramaEngine.getProgress());
  electron.ipcMain.handle("drama:startPipeline", async (_e, input) => {
    return dramaEngine.runPipeline(input);
  });
  electron.ipcMain.handle("dialog:pickDirectory", async (_e, title) => {
    const start = await resolveCloudDir(db.getSettings().cloudDriveDir);
    const res = await electron.dialog.showOpenDialog({
      title: title || "选择原片剧集所在文件夹",
      defaultPath: start || void 0,
      properties: ["openDirectory"]
    });
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });
  electron.ipcMain.handle("platforms:list", () => registry.listDescriptors());
  electron.ipcMain.handle("profiles:list", () => launcher.listProfilesWithRuntime());
  electron.ipcMain.handle("profiles:create", (_e, input) => {
    const created = db.createProfile(input);
    broadcastToRenderers("event:profilesChanged");
    return { ...created, runtimeStatus: launcher.getRuntimeStatus(created.id) };
  });
  electron.ipcMain.handle("profiles:update", (_e, input) => {
    const updated = db.updateProfile(input);
    broadcastToRenderers("event:profilesChanged");
    return updated ? { ...updated, runtimeStatus: launcher.getRuntimeStatus(updated.id) } : void 0;
  });
  electron.ipcMain.handle("profiles:regenerateSeed", () => generateRandomSeed());
  electron.ipcMain.handle("profiles:delete", async (_e, profileId, deleteFiles = true) => {
    await launcher.stopProfile(profileId);
    const dir = db.getProfileUserDataDir(profileId);
    db.deleteProfile(profileId);
    if (deleteFiles) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
      }
    }
    broadcastToRenderers("event:profilesChanged");
    return true;
  });
  electron.ipcMain.handle("profiles:launchManual", async (_e, profileId) => {
    await launcher.launchManual(profileId);
    return true;
  });
  electron.ipcMain.handle("profiles:stop", async (_e, profileId) => {
    await launcher.stopProfile(profileId);
    return true;
  });
  electron.ipcMain.handle("profiles:launchBatch", async (_e, profileIds) => {
    return launcher.launchBatchManual(profileIds);
  });
  electron.ipcMain.handle("profiles:stopBatch", async (_e, profileIds) => {
    return launcher.stopBatchProfiles(profileIds);
  });
  electron.ipcMain.handle("profiles:tileWindows", async () => {
    return launcher.tileRunningWindows();
  });
  electron.ipcMain.handle("profiles:openFolder", (_e, profileId) => {
    const dir = db.getProfileUserDataDir(profileId);
    return electron.shell.openPath(dir);
  });
  electron.ipcMain.handle("profiles:importCookies", async (_e, profileId, rawJson) => {
    const count = await launcher.importCookies(profileId, rawJson);
    broadcastToRenderers("event:profilesChanged");
    return count;
  });
  electron.ipcMain.handle("profiles:exportCookies", async (_e, profileId) => {
    return launcher.exportCookies(profileId);
  });
  electron.ipcMain.handle("proxies:list", () => db.listProxies());
  electron.ipcMain.handle(
    "proxies:create",
    (_e, input) => {
      return db.createProxy(input);
    }
  );
  electron.ipcMain.handle("proxies:batchImport", (_e, rawText, defaultProtocol) => {
    const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const created = [];
    for (const line of lines) {
      const parsed = parseProxyString(line);
      if (!parsed) continue;
      if (defaultProtocol && !/^(socks5|https?):\/\//i.test(line)) {
        parsed.protocol = defaultProtocol;
      }
      const item = db.createProxy({
        name: `${parsed.protocol.toUpperCase()} ${parsed.host}:${parsed.port}`,
        ...parsed
      });
      created.push(item);
    }
    return created;
  });
  electron.ipcMain.handle("proxies:checkSaved", async (_e, proxyId) => {
    const proxy = db.getProxy(proxyId);
    if (!proxy) throw new Error("代理不存在");
    const res = await proxyBridge.checkProxy({
      protocol: proxy.protocol,
      host: proxy.host,
      port: proxy.port,
      username: proxy.username,
      password: proxy.password
    });
    db.updateProxyCheck(proxyId, {
      status: res.ok ? "ok" : "failed",
      lastExitIp: res.exitIp,
      lastCountry: res.country,
      lastCountryCode: res.countryCode,
      lastTimezone: res.timezone,
      lastLang: res.lang,
      lastAcceptLang: res.acceptLang,
      lastLatencyMs: res.latencyMs,
      lastCheckedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    return res;
  });
  electron.ipcMain.handle("proxies:checkInline", async (_e, upstream) => {
    return proxyBridge.checkProxy(upstream);
  });
  electron.ipcMain.handle("proxies:delete", (_e, proxyId) => {
    db.deleteProxy(proxyId);
    broadcastToRenderers("event:profilesChanged");
    return true;
  });
  electron.ipcMain.handle("tasks:list", () => db.listTasks());
  electron.ipcMain.handle("tasks:createBatch", (_e, input) => {
    const created = input.targets.map(
      (target) => db.createTask({
        title: input.title,
        description: input.description,
        tags: input.tags,
        contentType: input.contentType,
        mediaPaths: input.mediaPaths,
        coverPath: input.coverPath,
        platform: target.platform,
        profileId: target.profileId,
        visibility: input.visibility,
        scheduledAt: input.scheduledAt
      })
    );
    broadcastToRenderers("event:tasksChanged");
    taskRunner.triggerImmediateTick();
    return created;
  });
  electron.ipcMain.handle("tasks:resume", (_e, taskId) => {
    return taskRunner.resumeWaitingTask(taskId);
  });
  electron.ipcMain.handle("tasks:cancel", (_e, taskId) => {
    taskRunner.cancelTask(taskId);
    return true;
  });
  electron.ipcMain.handle("tasks:retry", (_e, taskId) => {
    taskRunner.retryTask(taskId);
    return true;
  });
  electron.ipcMain.handle("tasks:delete", (_e, taskId) => {
    taskRunner.cancelTask(taskId);
    db.deleteTask(taskId);
    broadcastToRenderers("event:tasksChanged");
    return true;
  });
  electron.ipcMain.handle("updater:getState", () => updater.getState());
  electron.ipcMain.handle("updater:check", async (_e, silent = false) => {
    const settings = db.getSettings();
    return updater.checkForUpdates(settings.updateManifestUrl, Boolean(silent));
  });
  electron.ipcMain.handle("updater:apply", async () => {
    const settings = db.getSettings();
    await updater.applyUpdate(settings.updateManifestUrl);
    return true;
  });
  electron.ipcMain.handle("settings:get", () => db.getSettings());
  electron.ipcMain.handle("settings:update", (_e, partial) => {
    const next = db.updateSettings(partial);
    broadcastToRenderers("event:kernelChanged", kernelManager.getKernelInfo(next));
    return next;
  });
  electron.ipcMain.handle("kernel:info", () => {
    return kernelManager.getKernelInfo(db.getSettings());
  });
  electron.ipcMain.handle("kernel:downloadFingerprintChromium", async () => {
    return kernelManager.downloadFingerprintChromium(db.getSettings());
  });
  electron.ipcMain.handle("kernel:importZip", async () => {
    const res = await electron.dialog.showOpenDialog({
      title: "选择下载好的 fingerprint-chromium Windows .zip 压缩包",
      filters: [{ name: "ZIP Archive", extensions: ["zip"] }],
      properties: ["openFile"]
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return kernelManager.importLocalZipArchive(res.filePaths[0], db.getSettings());
  });
  electron.ipcMain.handle(
    "dialog:pickFiles",
    async (_e, opts) => {
      const defaultPath = opts.useCloudDir ? await resolveCloudDir(db.getSettings().cloudDriveDir) || void 0 : void 0;
      const filters = opts.mediaKind === "video" ? [{ name: "视频文件", extensions: ["mp4", "mov", "webm", "mkv", "avi"] }] : opts.mediaKind === "images" ? [{ name: "图片文件", extensions: ["jpg", "jpeg", "png", "webp"] }] : [{ name: "浏览器可执行文件", extensions: ["exe"] }];
      const res = await electron.dialog.showOpenDialog({
        title: opts.title || "选择文件",
        defaultPath,
        filters,
        properties: opts.mediaKind === "images" ? ["openFile", "multiSelections"] : ["openFile"]
      });
      return res.canceled ? [] : res.filePaths;
    }
  );
  electron.ipcMain.handle("cloud:getInfo", async () => {
    const configured = db.getSettings().cloudDriveDir;
    const detected = await detectCloudDriveDirs();
    const effective = await resolveCloudDir(configured);
    return { configured, detected, effective };
  });
  electron.ipcMain.handle("cloud:chooseDir", async () => {
    const start = await resolveCloudDir(db.getSettings().cloudDriveDir);
    const res = await electron.dialog.showOpenDialog({
      title: "选择云盘文件夹（例如 Google Drive 桌面版的 G:\\我的云端硬盘）",
      defaultPath: start || void 0,
      properties: ["openDirectory"]
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    db.updateSettings({ cloudDriveDir: res.filePaths[0] });
    return res.filePaths[0];
  });
  electron.ipcMain.handle("cloud:pickImageFolder", async () => {
    const start = await resolveCloudDir(db.getSettings().cloudDriveDir);
    const res = await electron.dialog.showOpenDialog({
      title: "选择云盘中的图片文件夹（导入其中所有图片）",
      defaultPath: start || void 0,
      properties: ["openDirectory"]
    });
    if (res.canceled || res.filePaths.length === 0) return [];
    return listImagesInFolder(res.filePaths[0]);
  });
  electron.ipcMain.handle("shell:openExternal", (_e, url2) => {
    if (/^https?:\/\//i.test(url2)) {
      return electron.shell.openExternal(url2);
    }
    return void 0;
  });
  electron.ipcMain.handle("shell:openDataDir", () => {
    return electron.shell.openPath(db.dataDir);
  });
}
let mainWindow = null;
let launcherRef = null;
let taskRunnerRef = null;
function resolveAppDataDirectory() {
  if (!electron.app.isPackaged) {
    return path.join(electron.app.getAppPath(), "data");
  }
  return path.join(electron.app.getPath("userData"), "matrix-data");
}
function createWindow() {
  mainWindow = new electron.BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1120,
    minHeight: 720,
    title: "MatrixBrowser Studio — 防关联环境浏览器 & 多平台矩阵发布中心",
    icon: path.join(electron.app.getAppPath(), "resources", "icon.ico"),
    autoHideMenuBar: true,
    backgroundColor: "#09090b",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      sandbox: false,
      contextIsolation: true,
      webviewTag: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler((details) => {
    electron.shell.openExternal(details.url);
    return { action: "deny" };
  });
  if (!electron.app.isPackaged && process.env["ELECTRON_RENDERER_URL"]) {
    void mainWindow.loadURL(process.env["ELECTRON_RENDERER_URL"]);
  } else {
    void mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
}
electron.app.on("web-contents-created", (_event, contents) => {
  if (contents.getType() === "webview") {
    contents.setWindowOpenHandler((details) => {
      if (details.url.includes("yd126.com")) {
        void contents.loadURL(details.url);
        return { action: "deny" };
      }
      void electron.shell.openExternal(details.url);
      return { action: "deny" };
    });
  }
});
electron.app.whenReady().then(() => {
  const dataDir = resolveAppDataDirectory();
  const db = new LocalDatabase(dataDir);
  const kernelManager = new KernelManager(dataDir, (info) => {
    broadcastToRenderers("event:kernelChanged", info);
  });
  const proxyBridge = new ProxyBridgeManager();
  const launcher = new BrowserLauncher(db, kernelManager, proxyBridge, () => {
    broadcastToRenderers("event:profilesChanged");
  });
  const registry = createPlatformRegistry();
  const taskRunner = new TaskRunner(db, launcher, registry, () => {
    broadcastToRenderers("event:tasksChanged");
  });
  const updater = new OnlineUpdater(dataDir, (uState) => {
    broadcastToRenderers("event:updaterChanged", uState);
  });
  const dramaEngine = new DramaPipelineEngine(
    db,
    taskRunner,
    (prog) => {
      broadcastToRenderers("event:dramaProgress", prog);
    },
    () => {
      broadcastToRenderers("event:tasksChanged");
    }
  );
  launcherRef = launcher;
  taskRunnerRef = taskRunner;
  registerIpcHandlers({
    db,
    kernelManager,
    proxyBridge,
    launcher,
    registry,
    taskRunner,
    updater,
    dramaEngine
  });
  taskRunner.start();
  createWindow();
  const initSettings = db.getSettings();
  if (initSettings.autoCheckUpdate && initSettings.updateManifestUrl.trim()) {
    setTimeout(() => {
      void updater.checkForUpdates(initSettings.updateManifestUrl, true);
    }, 2500);
  }
  electron.app.on("activate", () => {
    if (electron.BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
electron.app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    electron.app.quit();
  }
});
electron.app.on("before-quit", () => {
  taskRunnerRef?.stop();
  if (launcherRef) {
    void launcherRef.stopAll();
  }
});
