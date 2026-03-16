let skills = [];
let activeSkillId = null;
let lastResult = null;
let demoData = null;

// ===== Run History =====
const MAX_HISTORY = 20;
let runHistory = [];

async function init() {
  const [skillsRes, demoRes] = await Promise.all([
    fetch("/api/skills"),
    fetch("/api/demo-data")
  ]);
  skills = await skillsRes.json();
  demoData = await demoRes.json();
  renderNav();
  await loadAndDisplaySettings();
  updateDependencyBadges();
}

function renderNav() {
  const containers = {
    deterministic: document.getElementById("deterministic-skills"),
    hybrid: document.getElementById("hybrid-skills"),
    "non-deterministic": document.getElementById("non-deterministic-skills")
  };

  for (const skill of skills) {
    const item = document.createElement("div");
    item.className = "nav-item";
    item.dataset.skillId = skill.id;
    item.innerHTML = `<span class="nav-dot ${skill.type}"></span><span class="nav-label">${skill.name}</span>`;
    item.addEventListener("click", () => selectSkill(skill.id));

    const container = containers[skill.type] || containers["non-deterministic"];
    container.appendChild(item);
  }
}

function selectSkill(skillId, prefillFields) {
  activeSkillId = skillId;
  lastResult = null;

  // Update nav active state
  document.querySelectorAll(".nav-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.skillId === skillId);
  });

  const skill = skills.find((s) => s.id === skillId);
  if (!skill) return;

  // Show content, hide empty state
  document.getElementById("empty-state").classList.add("hidden");
  document.getElementById("skill-content").classList.remove("hidden");
  document.getElementById("results-section").classList.add("hidden");

  // Set header
  document.getElementById("skill-title").textContent = skill.name;
  const badge = document.getElementById("skill-badge");
  const badgeLabels = { deterministic: "Deterministic", hybrid: "Hybrid", "non-deterministic": "LLM-Assisted" };
  badge.textContent = badgeLabels[skill.type] || skill.type;
  badge.className = `skill-badge ${skill.type}`;
  document.getElementById("skill-description").textContent = skill.description;

  // Dependency warning banner
  const noteEl = document.getElementById("skill-external-note");
  if (skill.requiresExternal) {
    const hasFigma = currentSettings?.figma?.enabled;
    if (!hasFigma) {
      noteEl.textContent = skill.externalNote + " -- Not configured. Go to Settings to connect.";
      noteEl.classList.remove("hidden");
    } else {
      noteEl.classList.add("hidden");
    }
  } else {
    noteEl.classList.add("hidden");
  }

  // Build form
  renderForm(skill);

  // Pre-fill fields if provided (from chaining or presets)
  if (prefillFields) {
    for (const [name, value] of Object.entries(prefillFields)) {
      const el = document.getElementById(`field-${name}`);
      if (!el) continue;
      if (el.type === "checkbox") {
        el.checked = value === "true" || value === true;
      } else {
        el.value = value;
      }
    }
  }
}

function renderForm(skill) {
  const container = document.getElementById("form-fields");
  container.innerHTML = "";

  for (const field of skill.fields) {
    const group = document.createElement("div");
    const isFullWidth = field.type === "textarea";
    group.className = `form-group${isFullWidth ? " full-width" : ""}${field.type === "checkbox" ? " checkbox-group" : ""}`;

    if (field.type === "checkbox") {
      group.innerHTML = `
        <input type="checkbox" id="field-${field.name}" name="${field.name}">
        <label for="field-${field.name}">${field.label}</label>
      `;
    } else if (field.type === "select") {
      const options = field.options.map((opt) => {
        const selected = opt === field.default ? " selected" : "";
        return `<option value="${opt}"${selected}>${opt}</option>`;
      }).join("");
      group.innerHTML = `
        <label for="field-${field.name}">${field.label}${field.required ? ' *' : ''}</label>
        <select id="field-${field.name}" name="${field.name}"${field.required ? " required" : ""}>
          ${options}
        </select>
        ${field.help ? `<span class="field-help">${field.help}</span>` : ""}
      `;
    } else if (field.type === "textarea") {
      group.innerHTML = `
        <label for="field-${field.name}">${field.label}${field.required ? ' *' : ''}</label>
        <textarea id="field-${field.name}" name="${field.name}" placeholder="${field.placeholder || ""}"${field.required ? " required" : ""}></textarea>
        ${field.help ? `<span class="field-help">${field.help}</span>` : ""}
      `;
    } else {
      group.innerHTML = `
        <label for="field-${field.name}">${field.label}${field.required ? ' *' : ''}</label>
        <input type="text" id="field-${field.name}" name="${field.name}" placeholder="${field.placeholder || ""}"${field.required ? " required" : ""}>
        ${field.help ? `<span class="field-help">${field.help}</span>` : ""}
      `;
    }

    container.appendChild(group);
  }
}

// Load Example button
document.getElementById("load-example-btn").addEventListener("click", () => {
  if (!activeSkillId) return;
  const skill = skills.find((s) => s.id === activeSkillId);
  if (!skill || !skill.example) return;

  for (const [name, value] of Object.entries(skill.example)) {
    const el = document.getElementById(`field-${name}`);
    if (!el) continue;
    if (el.type === "checkbox") {
      el.checked = value === "true" || value === true;
    } else {
      el.value = value;
    }
  }
});

// Form submission
document.getElementById("skill-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeSkillId) return;

  const skill = skills.find((s) => s.id === activeSkillId);
  if (!skill) return;

  const fields = {};
  for (const field of skill.fields) {
    const el = document.getElementById(`field-${field.name}`);
    if (!el) continue;
    if (field.type === "checkbox") {
      fields[field.name] = el.checked ? "true" : "";
    } else {
      fields[field.name] = el.value;
    }
  }

  // Demo mode: set projectRoot to sample project
  const isDemoMode = document.getElementById("demo-mode").checked;
  const projectRoot = isDemoMode ? "demo" : undefined;

  // Show loading
  const btn = document.getElementById("run-btn");
  const origHTML = btn.innerHTML;
  btn.innerHTML = '<span class="spinner"></span> Running...';
  btn.disabled = true;

  try {
    const res = await fetch(`/api/skills/${activeSkillId}/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields, projectRoot })
    });

    lastResult = await res.json();
    renderResults(lastResult);
    addToHistory(activeSkillId, skill.name, lastResult);
  } catch (error) {
    lastResult = {
      envelope: { status: "failure", skill: activeSkillId, warnings: [{ severity: "error", message: error.message }], artifacts: [] },
      exitCode: 1,
      artifacts: [],
      generatedFiles: [],
      argv: [],
      nextSteps: []
    };
    renderResults(lastResult);
    addToHistory(activeSkillId, skill.name, lastResult);
  } finally {
    btn.innerHTML = origHTML;
    btn.disabled = false;
  }
});

// Clear button
document.getElementById("clear-btn").addEventListener("click", () => {
  document.getElementById("skill-form").reset();
  document.getElementById("results-section").classList.add("hidden");
  lastResult = null;
});

function renderResults(result) {
  const section = document.getElementById("results-section");
  section.classList.remove("hidden");

  // Status
  const statusEl = document.getElementById("result-status");
  statusEl.textContent = result.envelope.status.toUpperCase();
  statusEl.className = `result-status ${result.envelope.status}`;

  // Meta
  const metaEl = document.getElementById("result-meta");
  metaEl.textContent = `Exit code: ${result.exitCode} | Skill: ${result.envelope.skill}`;

  // Warnings
  const warningsPanel = document.getElementById("warnings-panel");
  const warningsList = document.getElementById("warnings-list");
  if (result.envelope.warnings.length > 0) {
    warningsPanel.classList.remove("hidden");
    warningsList.innerHTML = result.envelope.warnings.map((w) => `
      <div class="warning-item ${w.severity}">
        <span class="warning-severity">${w.severity}</span>
        <span>${escapeHtml(w.message)}</span>
      </div>
    `).join("");
  } else {
    warningsPanel.classList.add("hidden");
  }

  // Artifacts
  const artifactsPanel = document.getElementById("artifacts-panel");
  const artifactTabs = document.getElementById("artifact-tabs");
  const artifactContent = document.getElementById("artifact-content");

  if (result.artifacts && result.artifacts.length > 0) {
    artifactsPanel.classList.remove("hidden");
    artifactTabs.innerHTML = result.artifacts.map((a, i) => `
      <button class="artifact-tab${i === 0 ? " active" : ""}" data-idx="${i}">${a.filename}</button>
    `).join("") + `<button class="artifact-action-btn download-btn" data-scope="artifacts" title="Download">&#8681;</button>`;

    showArtifactContent(artifactContent, result.artifacts[0]);

    artifactTabs.querySelectorAll(".artifact-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        artifactTabs.querySelectorAll(".artifact-tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        const idx = parseInt(tab.dataset.idx);
        showArtifactContent(artifactContent, result.artifacts[idx]);
      });
    });

    // Download button for artifacts
    const dlBtn = artifactTabs.querySelector(".download-btn");
    if (dlBtn) {
      dlBtn.addEventListener("click", () => {
        const activeTab = artifactTabs.querySelector(".artifact-tab.active");
        const idx = activeTab ? parseInt(activeTab.dataset.idx) : 0;
        const artifact = result.artifacts[idx];
        if (artifact) downloadFile(artifact.filename, artifact.content);
      });
    }
  } else {
    artifactsPanel.classList.add("hidden");
  }

  // Generated files
  const generatedPanel = document.getElementById("generated-panel");
  const generatedTabs = document.getElementById("generated-tabs");
  const generatedContent = document.getElementById("generated-content");

  if (result.generatedFiles && result.generatedFiles.length > 0) {
    generatedPanel.classList.remove("hidden");
    generatedTabs.innerHTML = result.generatedFiles.map((f, i) => `
      <button class="artifact-tab${i === 0 ? " active" : ""}" data-idx="${i}">${f.filename}</button>
    `).join("") + `<button class="artifact-action-btn download-btn" data-scope="generated" title="Download">&#8681;</button>`;

    showArtifactContent(generatedContent, result.generatedFiles[0]);

    generatedTabs.querySelectorAll(".artifact-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        generatedTabs.querySelectorAll(".artifact-tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        const idx = parseInt(tab.dataset.idx);
        showArtifactContent(generatedContent, result.generatedFiles[idx]);
      });
    });

    const dlBtn = generatedTabs.querySelector(".download-btn");
    if (dlBtn) {
      dlBtn.addEventListener("click", () => {
        const activeTab = generatedTabs.querySelector(".artifact-tab.active");
        const idx = activeTab ? parseInt(activeTab.dataset.idx) : 0;
        const file = result.generatedFiles[idx];
        if (file) downloadFile(file.filename, file.content);
      });
    }
  } else {
    generatedPanel.classList.add("hidden");
  }

  // Next steps (skill chaining)
  const nextStepsPanel = document.getElementById("next-steps-panel");
  const nextStepsButtons = document.getElementById("next-steps-buttons");
  if (result.nextSteps && result.nextSteps.length > 0) {
    nextStepsPanel.classList.remove("hidden");
    nextStepsButtons.innerHTML = "";
    for (const step of result.nextSteps) {
      const btn = document.createElement("button");
      btn.className = "btn btn-sm btn-secondary next-step-btn";
      btn.textContent = `${step.label} \u2192 ${skills.find(s => s.id === step.skillId)?.name || step.skillId}`;
      btn.addEventListener("click", () => {
        selectSkill(step.skillId, step.fields);
      });
      nextStepsButtons.appendChild(btn);
    }
  } else {
    nextStepsPanel.classList.add("hidden");
  }

  // CLI command
  const argvDisplay = document.getElementById("argv-display");
  if (result.argv && result.argv.length > 0) {
    argvDisplay.textContent = result.argv.map((arg) => arg.includes(" ") ? `"${arg}"` : arg).join(" \\\n  ");
  }

  // Scroll to results
  section.scrollIntoView({ behavior: "smooth", block: "start" });
}

function showArtifactContent(container, artifact) {
  let content = artifact.content;
  // Pretty-print JSON
  if (artifact.type === "json" || artifact.filename.endsWith(".json")) {
    try {
      content = JSON.stringify(JSON.parse(content), null, 2);
    } catch { /* keep as-is */ }
  }
  container.innerHTML = `<div class="code-block-wrapper"><button class="copy-btn" title="Copy to clipboard">Copy</button><pre>${escapeHtml(content)}</pre></div>`;

  // Attach copy handler
  const copyBtn = container.querySelector(".copy-btn");
  if (copyBtn) {
    copyBtn.addEventListener("click", () => {
      navigator.clipboard.writeText(content).then(() => {
        copyBtn.textContent = "Copied!";
        setTimeout(() => { copyBtn.textContent = "Copy"; }, 1500);
      });
    });
  }
}

function downloadFile(filename, content) {
  const blob = new Blob([content], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

// ===== Run History =====

function addToHistory(skillId, skillName, result) {
  runHistory.unshift({
    skillId,
    skillName,
    timestamp: new Date().toLocaleTimeString(),
    status: result.envelope.status,
    result
  });
  if (runHistory.length > MAX_HISTORY) {
    runHistory = runHistory.slice(0, MAX_HISTORY);
  }
  renderHistory();
}

function renderHistory() {
  const container = document.getElementById("history-items");
  const section = document.getElementById("history-section");

  if (runHistory.length === 0) {
    section.classList.add("hidden");
    return;
  }

  section.classList.remove("hidden");
  container.innerHTML = "";

  for (let i = 0; i < runHistory.length; i++) {
    const entry = runHistory[i];
    const item = document.createElement("div");
    item.className = "nav-item history-item";
    const statusDot = entry.status === "success" ? "success" : "failure";
    item.innerHTML = `<span class="nav-dot ${statusDot}"></span><span class="nav-label">${entry.skillName}</span><span class="history-time">${entry.timestamp}</span>`;
    item.addEventListener("click", () => {
      activeSkillId = entry.skillId;
      document.querySelectorAll(".nav-item").forEach((el) => el.classList.remove("active"));
      document.getElementById("empty-state").classList.add("hidden");
      document.getElementById("skill-content").classList.remove("hidden");

      const skill = skills.find((s) => s.id === entry.skillId);
      if (skill) {
        document.getElementById("skill-title").textContent = skill.name;
        const badge = document.getElementById("skill-badge");
        badge.textContent = { deterministic: "Deterministic", hybrid: "Hybrid", "non-deterministic": "LLM-Assisted" }[skill.type] || skill.type;
        badge.className = `skill-badge ${skill.type}`;
        document.getElementById("skill-description").textContent = skill.description;
      }

      lastResult = entry.result;
      renderResults(entry.result);
    });
    container.appendChild(item);
  }
}

// ===== Dependency Badges =====

function updateDependencyBadges() {
  if (!currentSettings) return;
  const hasFigma = currentSettings.figma?.enabled;
  const hasAi = currentSettings.ai?.enabled && currentSettings.ai?.hasKey;

  document.querySelectorAll(".nav-item").forEach((el) => {
    const skillId = el.dataset.skillId;
    if (!skillId) return;
    const skill = skills.find((s) => s.id === skillId);
    if (!skill) return;

    // Remove existing badges
    el.querySelector(".dep-badge")?.remove();

    // Add warning badge if dependencies missing
    const needsFigma = skill.requiresExternal;
    const needsAi = skill.type === "hybrid" || skill.type === "non-deterministic";

    if ((needsFigma && !hasFigma) || (needsAi && !hasAi)) {
      const badge = document.createElement("span");
      badge.className = "dep-badge";
      badge.title = needsFigma && !hasFigma ? "Figma MCP not configured" : "AI model not configured";
      badge.textContent = "!";
      el.appendChild(badge);
    }
  });
}

// ===== Settings =====

let currentSettings = null;

const AI_MODELS = {
  anthropic: [
    { value: "claude-sonnet-4-20250514", label: "Claude Sonnet 4" },
    { value: "claude-opus-4-20250514", label: "Claude Opus 4" },
    { value: "claude-haiku-4-20250514", label: "Claude Haiku 4" }
  ],
  openai: [
    { value: "gpt-4o", label: "GPT-4o" },
    { value: "gpt-4o-mini", label: "GPT-4o Mini" },
    { value: "gpt-4-turbo", label: "GPT-4 Turbo" },
    { value: "o3-mini", label: "o3 Mini" }
  ],
  google: [
    { value: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
    { value: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
    { value: "gemini-2.0-flash", label: "Gemini 2.0 Flash" }
  ],
  custom: []
};

async function loadAndDisplaySettings() {
  try {
    const res = await fetch("/api/settings");
    currentSettings = await res.json();
    updateDependencyBadges();
  } catch { /* ignore */ }
}

function openSettings() {
  document.getElementById("settings-overlay").classList.remove("hidden");
  document.getElementById("settings-panel").classList.remove("hidden");
  populateSettingsForm();
}

function closeSettings() {
  document.getElementById("settings-overlay").classList.add("hidden");
  document.getElementById("settings-panel").classList.add("hidden");
}

function populateSettingsForm() {
  if (!currentSettings) return;

  // Figma MCP
  document.getElementById("figma-server-url").value = currentSettings.figma.serverUrl || "http://127.0.0.1:3845/mcp";
  updateFigmaStatus();

  // AI
  document.getElementById("ai-provider").value = currentSettings.ai.provider;
  updateModelOptions(currentSettings.ai.provider);
  document.getElementById("ai-api-key").value = "";
  document.getElementById("ai-enabled").checked = currentSettings.ai.enabled;
  updateAiStatus();
  toggleBaseUrlField();

  // If there's a saved model, try to select it
  const modelSelect = document.getElementById("ai-model");
  const modelCustom = document.getElementById("ai-model-custom");
  const savedModel = currentSettings.ai.model;
  if (savedModel) {
    const optionExists = [...modelSelect.options].some(o => o.value === savedModel);
    if (optionExists) {
      modelSelect.value = savedModel;
    } else if (currentSettings.ai.provider === "custom") {
      modelCustom.value = savedModel;
    }
  }

  if (currentSettings.ai.baseUrl) {
    document.getElementById("ai-base-url").value = currentSettings.ai.baseUrl;
  }
}

function updateFigmaStatus() {
  const status = document.getElementById("figma-status");
  if (currentSettings?.figma.enabled) {
    status.textContent = "Connected";
    status.className = "connection-status connected";
  } else {
    status.textContent = "Not connected";
    status.className = "connection-status disconnected";
  }
}

function updateAiStatus() {
  const status = document.getElementById("ai-status");
  if (currentSettings?.ai.enabled && currentSettings?.ai.hasKey) {
    status.textContent = "Connected";
    status.className = "connection-status connected";
  } else {
    status.textContent = "Not configured";
    status.className = "connection-status disconnected";
  }
}

function updateModelOptions(provider) {
  const modelSelect = document.getElementById("ai-model");
  const modelCustom = document.getElementById("ai-model-custom");

  const models = AI_MODELS[provider] || [];

  if (provider === "custom") {
    modelSelect.classList.add("hidden");
    modelCustom.classList.remove("hidden");
  } else {
    modelSelect.classList.remove("hidden");
    modelCustom.classList.add("hidden");
    modelSelect.innerHTML = models.map(m =>
      `<option value="${m.value}">${m.label}</option>`
    ).join("");
  }
}

function toggleBaseUrlField() {
  const provider = document.getElementById("ai-provider").value;
  const field = document.getElementById("ai-base-url-field");
  if (provider === "custom") {
    field.classList.remove("hidden");
  } else {
    field.classList.add("hidden");
  }
}

// Event listeners
document.getElementById("settings-btn").addEventListener("click", openSettings);
document.getElementById("settings-close").addEventListener("click", closeSettings);
document.getElementById("settings-overlay").addEventListener("click", closeSettings);
document.getElementById("settings-cancel-btn").addEventListener("click", closeSettings);

document.getElementById("ai-provider").addEventListener("change", (e) => {
  updateModelOptions(e.target.value);
  toggleBaseUrlField();
});

// Figma test connection
document.getElementById("figma-test-btn").addEventListener("click", async () => {
  const btn = document.getElementById("figma-test-btn");
  const resultEl = document.getElementById("figma-test-result");
  const serverUrl = document.getElementById("figma-server-url").value.trim();

  if (!serverUrl) {
    resultEl.textContent = "Please enter a server URL";
    resultEl.className = "test-result error";
    return;
  }

  btn.disabled = true;
  resultEl.textContent = "Testing...";
  resultEl.className = "test-result loading";

  try {
    const saveRes = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ figma: { serverUrl, enabled: true } })
    });
    currentSettings = await saveRes.json();

    const testRes = await fetch("/api/settings/test-figma", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({})
    });
    const testResult = await testRes.json();

    if (testResult.ok) {
      resultEl.textContent = testResult.detail || "Connected";
      resultEl.className = "test-result success";
      updateFigmaStatus();
      updateDependencyBadges();
    } else {
      await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ figma: { enabled: false } })
      });
      await loadAndDisplaySettings();
      resultEl.textContent = testResult.error || "Connection failed";
      resultEl.className = "test-result error";
      updateFigmaStatus();
    }
  } catch (error) {
    resultEl.textContent = error.message;
    resultEl.className = "test-result error";
  } finally {
    btn.disabled = false;
  }
});

// Toggle token visibility
document.getElementById("ai-toggle-visibility").addEventListener("click", () => {
  const input = document.getElementById("ai-api-key");
  input.type = input.type === "password" ? "text" : "password";
});

// Test AI
document.getElementById("ai-test-btn").addEventListener("click", async () => {
  const resultEl = document.getElementById("ai-test-result");
  const provider = document.getElementById("ai-provider").value;
  const modelSelect = document.getElementById("ai-model");
  const modelCustom = document.getElementById("ai-model-custom");
  const model = provider === "custom" ? modelCustom.value : modelSelect.value;
  const apiKey = document.getElementById("ai-api-key").value;
  const baseUrl = document.getElementById("ai-base-url").value;

  resultEl.textContent = "Testing...";
  resultEl.className = "test-result loading";

  try {
    const res = await fetch("/api/settings/test-ai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider,
        model,
        apiKey: apiKey || undefined,
        baseUrl: baseUrl || undefined
      })
    });
    const result = await res.json();

    if (result.ok) {
      resultEl.textContent = `Connected (${result.model})`;
      resultEl.className = "test-result success";
    } else {
      resultEl.textContent = result.error || "Connection failed";
      resultEl.className = "test-result error";
    }
  } catch (error) {
    resultEl.textContent = error.message;
    resultEl.className = "test-result error";
  }
});

// Save settings
document.getElementById("settings-save-btn").addEventListener("click", async () => {
  const provider = document.getElementById("ai-provider").value;
  const modelSelect = document.getElementById("ai-model");
  const modelCustom = document.getElementById("ai-model-custom");
  const model = provider === "custom" ? modelCustom.value : modelSelect.value;
  const apiKey = document.getElementById("ai-api-key").value;
  const baseUrl = document.getElementById("ai-base-url").value;
  const aiEnabled = document.getElementById("ai-enabled").checked;

  const body = {
    ai: {
      provider,
      model,
      enabled: aiEnabled,
      ...(apiKey ? { apiKey } : {}),
      ...(baseUrl ? { baseUrl } : {})
    }
  };

  const btn = document.getElementById("settings-save-btn");
  btn.textContent = "Saving...";
  btn.disabled = true;

  try {
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    currentSettings = await res.json();
    updateDependencyBadges();
    closeSettings();
  } catch (error) {
    alert("Failed to save settings: " + error.message);
  } finally {
    btn.textContent = "Save Settings";
    btn.disabled = false;
  }
});

// Init
init();
