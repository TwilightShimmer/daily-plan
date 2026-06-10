const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "127.0.0.1";
const PUBLIC_DIR = __dirname;
const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = process.env.DATA_FILE || path.join(DATA_DIR, "state.json");
const USERS_FILE = process.env.USERS_FILE || path.join(DATA_DIR, "users.json");
const ROOT_USERNAME = process.env.ROOT_USERNAME || "root";
const ROOT_PASSWORD = process.env.ROOT_PASSWORD || "123456";
const SESSION_TTL_MS = Number(process.env.SESSION_TTL_MS || 7 * 24 * 60 * 60 * 1000);
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const sessions = new Map();

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

ensureDataFile();
ensureUsersFile();

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    await serveStatic(req, res, url);
  } catch (error) {
    sendJson(res, 500, { error: "internal_error", message: error.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Daily Planner server running at http://${HOST}:${PORT}`);
  console.log(`Data file: ${DATA_FILE}`);
  console.log(`Default user: ${ROOT_USERNAME}`);
});

async function handleApi(req, res, url) {
  setNoStore(res);
  if (req.method === "OPTIONS") {
    sendNoContent(res);
    return;
  }

  if (url.pathname === "/api/health" && req.method === "GET") {
    sendJson(res, 200, { ok: true, mode: "server-source-of-truth", auth: true });
    return;
  }

  if (url.pathname === "/api/login" && req.method === "POST") {
    const body = await readJsonBody(req);
    const username = String(body.username || "");
    const password = String(body.password || "");
    const user = verifyUser(username, password);
    if (!user) {
      sendJson(res, 401, { error: "invalid_credentials" });
      return;
    }
    const token = crypto.randomBytes(32).toString("base64url");
    const expiresAt = Date.now() + SESSION_TTL_MS;
    sessions.set(token, { username: user.username, expiresAt });
    sendJson(res, 200, { token, username: user.username, expiresAt });
    return;
  }

  const session = requireSession(req, res);
  if (!session) return;

  if (url.pathname === "/api/logout" && req.method === "POST") {
    const token = getBearerToken(req);
    sessions.delete(token);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/snapshot" && req.method === "GET") {
    sendJson(res, 200, updateStore((store) => store));
    return;
  }

  if (url.pathname === "/api/actions" && req.method === "POST") {
    const body = await readJsonBody(req);
    const nextStore = updateStore((store) => applyAction(store, body.action, body.payload || {}));
    sendJson(res, 200, nextStore);
    return;
  }

  if (url.pathname === "/api/export" && req.method === "GET") {
    const store = updateStore((current) => current);
    sendJson(res, 200, buildExport(store));
    return;
  }

  sendJson(res, 404, { error: "not_found" });
}

function requireSession(req, res) {
  const token = getBearerToken(req);
  const session = token ? sessions.get(token) : null;
  if (!session || session.expiresAt < Date.now()) {
    if (token) sessions.delete(token);
    sendJson(res, 401, { error: "unauthorized" });
    return null;
  }
  return session;
}

function getBearerToken(req) {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : "";
}

function applyAction(store, action, payload) {
  const state = normalizeState(store.state);
  const today = todayKey();

  if (action === "add_tasks") {
    const titles = Array.isArray(payload.titles)
      ? payload.titles.map((title) => String(title).trim()).filter(Boolean)
      : [];
    titles.forEach((title) => addTask(state, title, today));
  } else if (action === "toggle_item_done") {
    toggleItemDone(state, String(payload.itemId || ""));
  } else if (action === "skip_item") {
    setItemResult(state, String(payload.itemId || ""), "skipped");
  } else if (action === "archive_task") {
    closeTask(state, String(payload.taskId || ""), String(payload.itemId || ""), "archived");
  } else if (action === "delete_task") {
    closeTask(state, String(payload.taskId || ""), String(payload.itemId || ""), "deleted");
  } else if (action === "accept_suggestion") {
    acceptSuggestion(state, String(payload.taskId || ""), today);
  } else if (action === "ignore_suggestion") {
    upsertSuggestion(state, String(payload.taskId || ""), today, "ignored");
  } else if (action === "dismiss_suggestion") {
    const task = findTask(state, String(payload.taskId || ""));
    if (task) {
      task.suppress_carryover = true;
      task.updated_at = nowIso();
    }
    upsertSuggestion(state, String(payload.taskId || ""), today, "dismissed");
  } else {
    throw new Error(`unknown_action:${action}`);
  }

  return { ...store, state };
}

function addTask(state, title, planDate) {
  const now = nowIso();
  const task = {
    id: createId("task"),
    title,
    details: title,
    created_at: now,
    original_planned_date: planDate,
    status: "open",
    completed_at: null,
    archived_at: null,
    deleted_at: null,
    suppress_carryover: false,
    updated_at: now,
  };
  const item = {
    id: createId("plan"),
    task_id: task.id,
    plan_date: planDate,
    source: "new",
    result: "pending",
    created_at: now,
    completed_at: null,
    updated_at: now,
  };
  state.tasks.push(task);
  state.dailyPlanItems.push(item);
}

function toggleItemDone(state, itemId) {
  const item = findItem(state, itemId);
  if (!item) return;
  const task = findTask(state, item.task_id);
  if (!task) return;
  const now = nowIso();
  if (item.result === "done") {
    item.result = item.plan_date === todayKey() ? "pending" : "not_done";
    item.completed_at = null;
    item.updated_at = now;
    if (!state.dailyPlanItems.some((entry) => entry.task_id === task.id && entry.result === "done")) {
      task.status = "open";
      task.completed_at = null;
      task.updated_at = now;
    }
    return;
  }
  item.result = "done";
  item.completed_at = now;
  item.updated_at = now;
  task.status = "done";
  task.completed_at = now;
  task.updated_at = now;
}

function setItemResult(state, itemId, result) {
  const item = findItem(state, itemId);
  if (!item || item.result === "done") return;
  item.result = result;
  item.updated_at = nowIso();
}

function closeTask(state, taskId, itemId, status) {
  const task = findTask(state, taskId);
  if (!task) return;
  const now = nowIso();
  task.status = status;
  task.suppress_carryover = true;
  task.updated_at = now;
  if (status === "archived") task.archived_at = now;
  if (status === "deleted") task.deleted_at = now;
  const item = itemId ? findItem(state, itemId) : null;
  if (item && item.result !== "done") {
    item.result = "cancelled";
    item.updated_at = now;
  }
}

function acceptSuggestion(state, taskId, planDate) {
  const task = findTask(state, taskId);
  if (!task || task.status !== "open") return;
  const alreadyPlanned = state.dailyPlanItems.some(
    (item) => item.task_id === taskId && item.plan_date === planDate && item.result !== "cancelled",
  );
  if (!alreadyPlanned) {
    const now = nowIso();
    state.dailyPlanItems.push({
      id: createId("plan"),
      task_id: taskId,
      plan_date: planDate,
      source: "carried_over",
      result: "pending",
      created_at: now,
      completed_at: null,
      updated_at: now,
    });
  }
  upsertSuggestion(state, taskId, planDate, "accepted");
}

function runDailyMaintenance(state) {
  const today = todayKey();
  let changed = false;
  state.dailyPlanItems.forEach((item) => {
    if (item.plan_date < today && item.result === "pending") {
      item.result = "not_done";
      item.updated_at = nowIso();
      changed = true;
    }
  });

  getCarryoverCandidates(state, today).forEach((task) => {
    const existing = state.carryoverSuggestions.find(
      (entry) => entry.task_id === task.id && entry.suggested_date === today,
    );
    if (!existing) {
      const now = nowIso();
      state.carryoverSuggestions.push({
        id: createId("suggestion"),
        task_id: task.id,
        suggested_date: today,
        reason: "uncompleted_previous_plan",
        status: "pending",
        created_at: now,
        updated_at: now,
      });
      changed = true;
    }
  });
  return changed;
}

function getCarryoverCandidates(state, date) {
  return state.tasks.filter((task) => {
    if (task.status !== "open" || task.suppress_carryover) return false;
    const hasTodayPlan = state.dailyPlanItems.some(
      (item) => item.task_id === task.id && item.plan_date === date && item.result !== "cancelled",
    );
    if (hasTodayPlan) return false;
    const previousItems = state.dailyPlanItems
      .filter((item) => item.task_id === task.id && item.plan_date < date)
      .sort((a, b) => b.plan_date.localeCompare(a.plan_date));
    if (!previousItems.length) return false;
    return ["pending", "not_done", "skipped"].includes(previousItems[0].result);
  });
}

function upsertSuggestion(state, taskId, suggestedDate, status) {
  let suggestion = state.carryoverSuggestions.find(
    (entry) => entry.task_id === taskId && entry.suggested_date === suggestedDate,
  );
  if (!suggestion) {
    const now = nowIso();
    suggestion = {
      id: createId("suggestion"),
      task_id: taskId,
      suggested_date: suggestedDate,
      reason: "uncompleted_previous_plan",
      status,
      created_at: now,
      updated_at: now,
    };
    state.carryoverSuggestions.push(suggestion);
    return;
  }
  suggestion.status = status;
  suggestion.updated_at = nowIso();
}

async function serveStatic(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    sendJson(res, 405, { error: "method_not_allowed" });
    return;
  }

  const requestedPath = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const filePath = path.normalize(path.join(PUBLIC_DIR, requestedPath));
  if (!filePath.startsWith(PUBLIC_DIR) || filePath.includes(`${path.sep}data${path.sep}`)) {
    sendJson(res, 403, { error: "forbidden" });
    return;
  }

  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    sendJson(res, 404, { error: "not_found" });
    return;
  }

  const finalPath = stat.isDirectory() ? path.join(filePath, "index.html") : filePath;
  const ext = path.extname(finalPath);
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=300",
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(finalPath).pipe(res);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
        reject(new Error("request_body_too_large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("invalid_json"));
      }
    });
    req.on("error", reject);
  });
}

function ensureDataFile() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    writeStore({
      version: 1,
      revision: 0,
      updatedAt: nowIso(),
      state: normalizeState({}),
    });
  }
}

function ensureUsersFile() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(USERS_FILE)) {
    if (process.env.ROOT_PASSWORD) updateRootPasswordFromEnv();
    return;
  }
  const user = createPasswordUser(ROOT_USERNAME, ROOT_PASSWORD, "root");
  fs.writeFileSync(USERS_FILE, JSON.stringify({ version: 1, users: [user] }, null, 2));
}

function updateRootPasswordFromEnv() {
  const parsed = JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
  const users = Array.isArray(parsed.users) ? parsed.users : [];
  let root = users.find((user) => user.username === ROOT_USERNAME);
  if (!root) {
    root = createPasswordUser(ROOT_USERNAME, ROOT_PASSWORD, "root");
    users.push(root);
  } else {
    const salt = crypto.randomBytes(16).toString("hex");
    root.password_salt = salt;
    root.password_hash = hashPassword(ROOT_PASSWORD, salt);
    root.updated_at = nowIso();
  }
  fs.writeFileSync(USERS_FILE, JSON.stringify({ version: 1, users }, null, 2));
}

function createPasswordUser(username, password, role) {
  const salt = crypto.randomBytes(16).toString("hex");
  return {
    username,
    role,
    password_salt: salt,
    password_hash: hashPassword(password, salt),
    created_at: nowIso(),
    updated_at: nowIso(),
  };
}

function verifyUser(username, password) {
  const users = readUsers();
  const user = users.find((entry) => entry.username === username);
  if (!user) return null;
  const expected = Buffer.from(user.password_hash, "hex");
  const actual = Buffer.from(hashPassword(password, user.password_salt), "hex");
  if (expected.length !== actual.length) return null;
  return crypto.timingSafeEqual(expected, actual) ? user : null;
}

function readUsers() {
  try {
    const parsed = JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
    return Array.isArray(parsed.users) ? parsed.users : [];
  } catch {
    return [];
  }
}

function hashPassword(password, salt) {
  return crypto.pbkdf2Sync(password, salt, 120000, 32, "sha256").toString("hex");
}

function readStore() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch {
    return {
      version: 1,
      revision: 0,
      updatedAt: nowIso(),
      state: normalizeState({}),
    };
  }
}

function updateStore(mutator) {
  const current = readStore();
  const state = normalizeState(current.state);
  runDailyMaintenance(state);
  const changed = mutator({ ...current, state });
  const nextStore = {
    version: 1,
    revision: Number(current.revision || 0) + 1,
    updatedAt: nowIso(),
    state: normalizeState(changed.state),
  };
  writeStore(nextStore);
  return nextStore;
}

function writeStore(store) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tempFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(store, null, 2));
  fs.renameSync(tempFile, DATA_FILE);
}

function normalizeState(raw) {
  return {
    tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
    dailyPlanItems: Array.isArray(raw.dailyPlanItems) ? raw.dailyPlanItems : [],
    carryoverSuggestions: Array.isArray(raw.carryoverSuggestions) ? raw.carryoverSuggestions : [],
  };
}

function buildExport(store) {
  const state = normalizeState(store.state);
  const tasksById = new Map(state.tasks.map((task) => [task.id, task]));
  const items = state.dailyPlanItems
    .map((item) => {
      const task = tasksById.get(item.task_id);
      if (!task) return null;
      return {
        date: compactDate(item.plan_date),
        plan_date: item.plan_date,
        task_created_at: task.created_at,
        task_detail: task.details || task.title,
        task_title: task.title,
        task_id: task.id,
        plan_item_id: item.id,
        source: item.source,
        result: item.result,
        task_status: task.status,
        completed_at: item.completed_at || task.completed_at || null,
        original_planned_date: task.original_planned_date,
      };
    })
    .filter(Boolean);
  return {
    exportedAt: nowIso(),
    format: "daily-plan-json-v1",
    keyFields: ["date", "task_created_at", "task_detail"],
    items,
  };
}

function findTask(state, taskId) {
  return state.tasks.find((task) => task.id === taskId);
}

function findItem(state, itemId) {
  return state.dailyPlanItems.find((item) => item.id === itemId);
}

function createId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function nowIso() {
  return new Date().toISOString();
}

function todayKey() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function compactDate(planDate) {
  return String(planDate || "").replaceAll("-", "").slice(2);
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  });
  res.end(JSON.stringify(payload));
}

function sendNoContent(res) {
  res.writeHead(204, {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  });
  res.end();
}

function setNoStore(res) {
  res.setHeader("Cache-Control", "no-store");
}
