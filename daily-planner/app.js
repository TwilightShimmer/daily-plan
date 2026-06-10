const AUTH_TOKEN_KEY = "daily-planner-auth-token";
const API_BASE_KEY = "daily-planner-api-base";

const TASK_STATUS = {
  OPEN: "open",
  DONE: "done",
  ARCHIVED: "archived",
  DELETED: "deleted",
};
const ITEM_RESULT = {
  PENDING: "pending",
  DONE: "done",
  NOT_DONE: "not_done",
  SKIPPED: "skipped",
  CANCELLED: "cancelled",
};
const ITEM_SOURCE = {
  NEW: "new",
  CARRIED: "carried_over",
};
const SUGGESTION_STATUS = {
  PENDING: "pending",
};

const state = emptyState();
let activeTab = "today";
let selectedDate = dateKey(new Date());
let visibleMonth = startOfMonth(new Date());
let authToken = localStorage.getItem(AUTH_TOKEN_KEY) || "";
let apiBase = localStorage.getItem(API_BASE_KEY) || "";
let serverStatus = authToken ? "loading" : "logged_out";

const els = {
  loginScreen: document.querySelector("#loginScreen"),
  loginForm: document.querySelector("#loginForm"),
  loginError: document.querySelector("#loginError"),
  apiBaseInput: document.querySelector("#apiBaseInput"),
  usernameInput: document.querySelector("#usernameInput"),
  passwordInput: document.querySelector("#passwordInput"),
  appShell: document.querySelector("#appShell"),
  tabs: document.querySelectorAll(".tab"),
  todayView: document.querySelector("#todayView"),
  calendarView: document.querySelector("#calendarView"),
  todayWeekday: document.querySelector("#todayWeekday"),
  todayTitle: document.querySelector("#todayTitle"),
  todaySummary: document.querySelector("#todaySummary"),
  quickAddForm: document.querySelector("#quickAddForm"),
  taskInput: document.querySelector("#taskInput"),
  todayList: document.querySelector("#todayList"),
  doneList: document.querySelector("#doneList"),
  suggestionsList: document.querySelector("#suggestionsList"),
  planCount: document.querySelector("#planCount"),
  doneCount: document.querySelector("#doneCount"),
  reviewTodayButton: document.querySelector("#reviewTodayButton"),
  calendarGrid: document.querySelector("#calendarGrid"),
  monthLabel: document.querySelector("#monthLabel"),
  prevMonth: document.querySelector("#prevMonth"),
  nextMonth: document.querySelector("#nextMonth"),
  selectedDateTitle: document.querySelector("#selectedDateTitle"),
  selectedDateSummary: document.querySelector("#selectedDateSummary"),
  dateDetailList: document.querySelector("#dateDetailList"),
  taskDialog: document.querySelector("#taskDialog"),
  dialogTitle: document.querySelector("#dialogTitle"),
  dialogMeta: document.querySelector("#dialogMeta"),
  dialogTimeline: document.querySelector("#dialogTimeline"),
  syncIndicator: document.querySelector("#syncIndicator"),
  exportButton: document.querySelector("#exportButton"),
  logoutButton: document.querySelector("#logoutButton"),
};

boot();

function boot() {
  els.apiBaseInput.value = apiBase;
  bindEvents();
  registerServiceWorker();
  if (authToken) {
    loadSnapshot();
  } else {
    showLogin();
  }
}

function bindEvents() {
  els.loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    await login();
  });

  els.tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      activeTab = tab.dataset.tab;
      render();
    });
  });

  els.quickAddForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    await addTaskToToday(els.taskInput.value);
    els.taskInput.value = "";
    els.taskInput.focus();
  });

  els.todayList.addEventListener("click", handleTaskListClick);
  els.doneList.addEventListener("click", handleTaskListClick);
  els.suggestionsList.addEventListener("click", handleSuggestionClick);
  els.dateDetailList.addEventListener("click", handleDetailClick);

  els.prevMonth.addEventListener("click", () => {
    visibleMonth = addMonths(visibleMonth, -1);
    renderCalendar();
  });
  els.nextMonth.addEventListener("click", () => {
    visibleMonth = addMonths(visibleMonth, 1);
    renderCalendar();
  });
  els.reviewTodayButton.addEventListener("click", () => {
    activeTab = "calendar";
    selectedDate = todayKey();
    visibleMonth = startOfMonth(parseDate(selectedDate));
    render();
  });
  els.logoutButton.addEventListener("click", logout);
  els.exportButton.addEventListener("click", exportJson);
}

async function login() {
  els.loginError.textContent = "";
  apiBase = normalizeApiBase(els.apiBaseInput.value);
  setServerStatus("loading");
  try {
    const response = await fetch(apiUrl("/api/login"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: els.usernameInput.value.trim(),
        password: els.passwordInput.value,
      }),
    });
    if (!response.ok) throw new Error("invalid_credentials");
    const payload = await response.json();
    authToken = payload.token;
    localStorage.setItem(AUTH_TOKEN_KEY, authToken);
    localStorage.setItem(API_BASE_KEY, apiBase);
    await loadSnapshot();
  } catch {
    authToken = "";
    localStorage.removeItem(AUTH_TOKEN_KEY);
    setServerStatus("logged_out");
    els.loginError.textContent = "登录失败，请检查后台地址、用户名和密码。";
  }
}

async function logout() {
  try {
    if (authToken) await apiRequest("/api/logout", { method: "POST" });
  } catch {}
  authToken = "";
  localStorage.removeItem(AUTH_TOKEN_KEY);
  state.tasks = [];
  state.dailyPlanItems = [];
  state.carryoverSuggestions = [];
  showLogin();
}

async function loadSnapshot() {
  try {
    setServerStatus("loading");
    const payload = await apiRequest("/api/snapshot");
    applyServerState(payload.state || emptyState());
    showApp();
    setServerStatus("synced");
    render();
  } catch {
    authToken = "";
    localStorage.removeItem(AUTH_TOKEN_KEY);
    showLogin();
    els.loginError.textContent = "无法连接后台，请重新登录。";
  }
}

async function apiAction(action, payload = {}) {
  setServerStatus("saving");
  const response = await apiRequest("/api/actions", {
    method: "POST",
    body: JSON.stringify({ action, payload }),
  });
  applyServerState(response.state || emptyState());
  setServerStatus("synced");
  render();
}

async function apiRequest(path, options = {}) {
  const headers = {
    ...(options.headers || {}),
  };
  if (options.body) headers["Content-Type"] = "application/json";
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const response = await fetch(apiUrl(path), {
    ...options,
    headers,
  });
  if (response.status === 401) {
    authToken = "";
    localStorage.removeItem(AUTH_TOKEN_KEY);
    throw new Error("unauthorized");
  }
  if (!response.ok) throw new Error(`request_failed_${response.status}`);
  return response.json();
}

async function exportJson() {
  try {
    setServerStatus("loading");
    const response = await fetch(apiUrl("/api/export"), {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!response.ok) throw new Error("export_failed");
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `daily-plan-export-${todayKey()}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setServerStatus("synced");
  } catch {
    setServerStatus("error");
  }
}

async function handleTaskListClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const row = event.target.closest("[data-item-id]");
  if (!row) return;
  const item = findItem(row.dataset.itemId);
  if (!item) return;

  const action = button.dataset.action;
  if (action === "toggle") await apiAction("toggle_item_done", { itemId: item.id });
  if (action === "skip") await apiAction("skip_item", { itemId: item.id });
  if (action === "archive") await apiAction("archive_task", { taskId: item.task_id, itemId: item.id });
  if (action === "delete") await apiAction("delete_task", { taskId: item.task_id, itemId: item.id });
  if (action === "history") openTaskHistory(item.task_id);
}

async function handleSuggestionClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const row = event.target.closest("[data-task-id]");
  if (!row) return;

  const taskId = row.dataset.taskId;
  const action = button.dataset.action;
  if (action === "acceptSuggestion") await apiAction("accept_suggestion", { taskId });
  if (action === "ignoreSuggestion") await apiAction("ignore_suggestion", { taskId });
  if (action === "dismissSuggestion") await apiAction("dismiss_suggestion", { taskId });
  if (action === "deleteSuggestion") await apiAction("delete_task", { taskId });
  if (action === "history") openTaskHistory(taskId);
}

function handleDetailClick(event) {
  const button = event.target.closest("button[data-task-id]");
  if (!button) return;
  openTaskHistory(button.dataset.taskId);
}

async function addTaskToToday(rawTitle) {
  const titles = rawTitle
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (!titles.length) return;
  await apiAction("add_tasks", { titles });
}

function render() {
  renderServerStatus();
  els.tabs.forEach((tab) => tab.classList.toggle("is-active", tab.dataset.tab === activeTab));
  els.todayView.classList.toggle("is-active", activeTab === "today");
  els.calendarView.classList.toggle("is-active", activeTab === "calendar");
  renderToday();
  renderCalendar();
  renderSelectedDate();
}

function renderToday() {
  const today = todayKey();
  const todayDate = parseDate(today);
  const allItems = getItemsForDate(today);
  const activeItems = allItems.filter((item) => item.result === ITEM_RESULT.PENDING);
  const doneItems = allItems.filter((item) => item.result === ITEM_RESULT.DONE);

  els.todayWeekday.textContent = formatWeekday(todayDate);
  els.todayTitle.textContent = `${formatLongDate(todayDate)} 的计划`;
  els.todaySummary.innerHTML = renderMetrics([
    ["计划", allItems.length],
    ["待完成", activeItems.length],
    ["已完成", doneItems.length],
    ["顺延", allItems.filter((item) => item.source === ITEM_SOURCE.CARRIED).length],
  ]);
  els.planCount.textContent = `${activeItems.length} 项`;
  els.doneCount.textContent = `${doneItems.length} 项`;

  els.todayList.innerHTML = activeItems.length
    ? activeItems.map((item) => renderTaskRow(item)).join("")
    : `<div class="empty-state">今天还没有计划。直接输入一件事开始。</div>`;

  els.doneList.innerHTML = doneItems.length
    ? doneItems.map((item) => renderTaskRow(item)).join("")
    : `<div class="empty-state">完成后的任务会留在这里，并保留到今天的历史中。</div>`;

  const suggestions = getTodaySuggestions();
  els.suggestionsList.innerHTML = suggestions.length
    ? suggestions.map((suggestion) => renderSuggestion(suggestion)).join("")
    : `<div class="empty-state">暂无需要顺延的旧任务。</div>`;
}

function renderTaskRow(item) {
  const task = findTask(item.task_id);
  if (!task) return "";
  const isDone = item.result === ITEM_RESULT.DONE;
  const isHistoricalInactive = [ITEM_RESULT.SKIPPED, ITEM_RESULT.CANCELLED].includes(item.result);
  return `
    <article class="task-row ${isDone ? "is-done" : ""}" data-item-id="${item.id}">
      <button class="check-button" data-action="toggle" type="button" aria-label="${isDone ? "标记未完成" : "标记完成"}">
        ${isDone ? "✓" : ""}
      </button>
      <div class="task-main">
        <div class="task-title">${escapeHtml(task.title)}</div>
        <div class="task-meta">
          ${sourcePill(item.source)}
          ${resultPill(item.result)}
          ${task.original_planned_date !== item.plan_date ? `<span class="pill">原计划 ${task.original_planned_date}</span>` : ""}
        </div>
        <div class="task-actions">
          ${!isDone && !isHistoricalInactive ? `<button class="small-action" data-action="skip" type="button">从今天移除</button>` : ""}
          <button class="small-action" data-action="history" type="button">历史</button>
          <button class="small-action" data-action="archive" type="button">归档</button>
          <button class="small-action danger" data-action="delete" type="button">删除</button>
        </div>
      </div>
    </article>
  `;
}

function renderSuggestion(suggestion) {
  const task = findTask(suggestion.task_id);
  if (!task) return "";
  const latest = getLatestItemBefore(task.id, todayKey());
  const carryCount = state.dailyPlanItems.filter((item) => item.task_id === task.id).length;
  return `
    <article class="task-row" data-task-id="${task.id}">
      <div class="check-button" aria-hidden="true">↷</div>
      <div class="task-main">
        <div class="task-title">${escapeHtml(task.title)}</div>
        <div class="task-meta">
          <span class="pill warn">上次计划 ${latest ? latest.plan_date : task.original_planned_date}</span>
          <span class="pill">${carryCount} 次计划记录</span>
        </div>
        <div class="task-actions">
          <button class="small-action primary" data-action="acceptSuggestion" type="button">加入今天</button>
          <button class="small-action" data-action="ignoreSuggestion" type="button">今天忽略</button>
          <button class="small-action" data-action="dismissSuggestion" type="button">不再提醒</button>
          <button class="small-action" data-action="history" type="button">历史</button>
          <button class="small-action danger" data-action="deleteSuggestion" type="button">删除</button>
        </div>
      </div>
    </article>
  `;
}

function renderCalendar() {
  els.monthLabel.textContent = `${visibleMonth.getFullYear()} 年 ${visibleMonth.getMonth() + 1} 月`;
  const days = buildCalendarDays(visibleMonth);
  els.calendarGrid.innerHTML = days
    .map((day) => {
      const key = dateKey(day);
      const items = getItemsForDate(key);
      const done = items.filter((item) => item.result === ITEM_RESULT.DONE).length;
      const notDone = items.filter((item) => [ITEM_RESULT.NOT_DONE, ITEM_RESULT.PENDING].includes(item.result)).length;
      return `
        <button class="day-cell ${day.getMonth() !== visibleMonth.getMonth() ? "is-outside" : ""} ${
          key === todayKey() ? "is-today" : ""
        } ${key === selectedDate ? "is-selected" : ""}" data-date="${key}" type="button">
          <span class="day-number">${day.getDate()}</span>
          <span class="day-stats">
            ${items.length ? `<span class="dot">${items.length}</span>` : ""}
            ${done ? `<span class="dot">✓${done}</span>` : ""}
            ${notDone ? `<span class="dot">!${notDone}</span>` : ""}
          </span>
        </button>
      `;
    })
    .join("");

  els.calendarGrid.querySelectorAll("[data-date]").forEach((button) => {
    button.addEventListener("click", () => {
      selectedDate = button.dataset.date;
      renderCalendar();
      renderSelectedDate();
    });
  });
}

function renderSelectedDate() {
  const items = getItemsForDate(selectedDate);
  const date = parseDate(selectedDate);
  els.selectedDateTitle.textContent = `${formatLongDate(date)} 的计划`;
  els.selectedDateSummary.innerHTML = renderMetrics([
    ["全部", items.length],
    ["完成", items.filter((item) => item.result === ITEM_RESULT.DONE).length],
    ["未完成", items.filter((item) => [ITEM_RESULT.NOT_DONE, ITEM_RESULT.PENDING].includes(item.result)).length],
    ["顺延", items.filter((item) => item.source === ITEM_SOURCE.CARRIED).length],
  ]);
  els.dateDetailList.innerHTML = items.length
    ? items.map((item) => renderDateDetail(item)).join("")
    : `<div class="empty-state">这一天没有计划记录。</div>`;
}

function renderDateDetail(item) {
  const task = findTask(item.task_id);
  if (!task) return "";
  const finalDate = task.completed_at ? dateKey(new Date(task.completed_at)) : null;
  const laterCompleted = finalDate && finalDate !== item.plan_date;
  const laterCarried = wasCarriedAfter(item.task_id, item.plan_date);
  return `
    <article class="detail-row">
      <div class="task-title">
        <span>${escapeHtml(task.title)}</span>
        <button class="small-action" data-task-id="${task.id}" type="button">历史</button>
      </div>
      <div class="task-meta">
        ${resultPill(item.result)}
        ${sourcePill(item.source)}
        ${taskStatusPill(task.status)}
      </div>
      ${
        laterCompleted || laterCarried
          ? `<p class="detail-note">${laterCarried ? "后来被顺延到其他日期。" : ""}${
              laterCompleted ? `最终完成于 ${finalDate}。` : ""
            }</p>`
          : ""
      }
    </article>
  `;
}

function openTaskHistory(taskId) {
  const task = findTask(taskId);
  if (!task) return;
  const items = state.dailyPlanItems
    .filter((item) => item.task_id === taskId)
    .sort((a, b) => a.plan_date.localeCompare(b.plan_date) || a.created_at.localeCompare(b.created_at));
  els.dialogTitle.textContent = task.title;
  els.dialogMeta.innerHTML = renderMetrics([
    ["创建", task.original_planned_date],
    ["状态", taskStatusText(task.status)],
    ["计划次数", items.length],
    ["完成日", task.completed_at ? dateKey(new Date(task.completed_at)) : "未完成"],
  ]);
  els.dialogTimeline.innerHTML = items
    .map(
      (item) => `
        <div class="timeline-item">
          <strong>${item.plan_date}</strong>
          <span>${sourceText(item.source)}，${resultText(item.result)}${
            item.completed_at ? `，完成于 ${formatDateTime(new Date(item.completed_at))}` : ""
          }</span>
        </div>
      `,
    )
    .join("");
  els.taskDialog.showModal();
}

function applyServerState(nextState) {
  state.tasks = Array.isArray(nextState.tasks) ? nextState.tasks : [];
  state.dailyPlanItems = Array.isArray(nextState.dailyPlanItems) ? nextState.dailyPlanItems : [];
  state.carryoverSuggestions = Array.isArray(nextState.carryoverSuggestions) ? nextState.carryoverSuggestions : [];
}

function getTodaySuggestions() {
  const today = todayKey();
  return state.carryoverSuggestions
    .filter((suggestion) => suggestion.suggested_date === today && suggestion.status === SUGGESTION_STATUS.PENDING)
    .filter((suggestion) => {
      const task = findTask(suggestion.task_id);
      if (!task || task.status !== TASK_STATUS.OPEN || task.suppress_carryover) return false;
      return !state.dailyPlanItems.some(
        (item) => item.task_id === task.id && item.plan_date === today && item.result !== ITEM_RESULT.CANCELLED,
      );
    })
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

function getItemsForDate(planDate) {
  return state.dailyPlanItems
    .filter((item) => item.plan_date === planDate)
    .filter((item) => Boolean(findTask(item.task_id)))
    .sort((a, b) => {
      const resultOrder = { pending: 0, not_done: 1, skipped: 2, cancelled: 3, done: 4 };
      return resultOrder[a.result] - resultOrder[b.result] || a.created_at.localeCompare(b.created_at);
    });
}

function getLatestItemBefore(taskId, beforeDate) {
  return state.dailyPlanItems
    .filter((item) => item.task_id === taskId && item.plan_date < beforeDate)
    .sort((a, b) => b.plan_date.localeCompare(a.plan_date))[0];
}

function wasCarriedAfter(taskId, planDate) {
  return state.dailyPlanItems.some((item) => item.task_id === taskId && item.plan_date > planDate);
}

function findTask(taskId) {
  return state.tasks.find((task) => task.id === taskId);
}

function findItem(itemId) {
  return state.dailyPlanItems.find((item) => item.id === itemId);
}

function showLogin() {
  els.loginScreen.classList.remove("is-hidden");
  els.appShell.classList.add("is-hidden");
  setServerStatus("logged_out");
}

function showApp() {
  els.loginScreen.classList.add("is-hidden");
  els.appShell.classList.remove("is-hidden");
}

function setServerStatus(status) {
  serverStatus = status;
  renderServerStatus();
}

function renderServerStatus() {
  if (!els.syncIndicator) return;
  const label = {
    logged_out: "未登录",
    loading: "连接中",
    saving: "保存中",
    synced: "服务端已同步",
    error: "连接异常",
  }[serverStatus];
  const className = serverStatus === "synced" ? "synced" : serverStatus === "error" ? "error" : "syncing";
  els.syncIndicator.textContent = label || "未登录";
  els.syncIndicator.className = `sync-pill is-${className}`;
}

function renderMetrics(metrics) {
  return metrics
    .map(
      ([label, value]) => `
        <div class="metric">
          <strong>${escapeHtml(String(value))}</strong>
          <span>${escapeHtml(label)}</span>
        </div>
      `,
    )
    .join("");
}

function resultPill(result) {
  const className = result === ITEM_RESULT.DONE ? "good" : result === ITEM_RESULT.PENDING ? "" : "warn";
  return `<span class="pill ${className}">${resultText(result)}</span>`;
}

function sourcePill(source) {
  const className = source === ITEM_SOURCE.CARRIED ? "warn" : "good";
  return `<span class="pill ${className}">${sourceText(source)}</span>`;
}

function taskStatusPill(status) {
  return `<span class="pill">${taskStatusText(status)}</span>`;
}

function resultText(result) {
  return (
    {
      [ITEM_RESULT.PENDING]: "未完成",
      [ITEM_RESULT.DONE]: "已完成",
      [ITEM_RESULT.NOT_DONE]: "未完成",
      [ITEM_RESULT.SKIPPED]: "已跳过",
      [ITEM_RESULT.CANCELLED]: "已取消",
    }[result] || result
  );
}

function sourceText(source) {
  return (
    {
      [ITEM_SOURCE.NEW]: "当天新建",
      [ITEM_SOURCE.CARRIED]: "从过去顺延",
    }[source] || source
  );
}

function taskStatusText(status) {
  return (
    {
      [TASK_STATUS.OPEN]: "开放",
      [TASK_STATUS.DONE]: "已完成",
      [TASK_STATUS.ARCHIVED]: "已归档",
      [TASK_STATUS.DELETED]: "已删除",
    }[status] || status
  );
}

function buildCalendarDays(monthDate) {
  const first = startOfMonth(monthDate);
  const startOffset = (first.getDay() + 6) % 7;
  const start = new Date(first);
  start.setDate(first.getDate() - startOffset);
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    return day;
  });
}

function emptyState() {
  return {
    tasks: [],
    dailyPlanItems: [],
    carryoverSuggestions: [],
  };
}

function normalizeApiBase(value) {
  return String(value || "").trim().replace(/\/$/, "");
}

function apiUrl(path) {
  return `${apiBase}${path}`;
}

function startOfMonth(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function addMonths(date, amount) {
  return new Date(date.getFullYear(), date.getMonth() + amount, 1);
}

function todayKey() {
  return dateKey(new Date());
}

function dateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDate(key) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatLongDate(date) {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);
}

function formatWeekday(date) {
  return new Intl.DateTimeFormat("zh-CN", { weekday: "long" }).format(date);
}

function formatDateTime(date) {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (char) => {
    return {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[char];
  });
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
