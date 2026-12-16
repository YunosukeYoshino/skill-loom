const escapeHtml = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]
  );

const icons = {
  search: "M19 19l-4-4M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0",
  plus: "M12 5v14M5 12h14",
  folder: "M2 5h7l3 3h10v12H2z",
  down: "M6 9l6 6 6-6",
  arrow: "M5 19L19 5M6 5h13v13",
  check: "M4 12l5 5L20 6",
  close: "M5 5l14 14M19 5L5 19",
  deck: "m3 7 9-5 9 5-9 5-9-5Zm0 5 9 5 9-5M3 17l9 5 9-5",
  branch:
    "M6 3v12a4 4 0 0 0 8 0V9M4 3a2 2 0 1 0 4 0 2 2 0 0 0-4 0Zm8 4a2 2 0 1 0 4 0 2 2 0 0 0-4 0Z",
};
const icon = (name, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
const skill = (id, description, source = "External") => ({
  id,
  name: id,
  description,
  source,
});
const seedSkills = [
  skill("audit-readme", "Write installation and usage guides.", "Custom"),
  skill("code-review", "Check a pull request for bugs and missing tests."),
  skill("diagnosing-bugs", "Reproduce a failure and isolate its cause."),
  skill("domain-modeling", "Define shared terms and domain boundaries."),
  skill(
    "frontend-design",
    "Design interfaces for a specific product.",
    "Vendor"
  ),
  skill("tdd", "Build behavior one failing test at a time."),
  skill(
    "codebase-design",
    "Plan types and module boundaries before writing code."
  ),
  skill(
    "accessibility",
    "Review keyboard access, structure and contrast.",
    "Custom"
  ),
  skill("api-design", "Create predictable interfaces for a service."),
  skill("benchmark-checklist", "Measure the work and explain the result."),
  skill("browser-testing", "Verify a user journey in the browser."),
  skill("build-systems", "Keep local builds reproducible."),
  skill("code-simplification", "Remove unnecessary complexity."),
  skill("data-modeling", "Shape data around the problem."),
  skill("deployment", "Prepare a release and its rollback plan.", "Custom"),
  skill("design-systems", "Keep interface patterns consistent.", "Vendor"),
  skill("documentation", "Explain how the product works."),
  skill("error-handling", "Make failure states useful and recoverable."),
  skill("forms", "Design clear input and validation.", "Vendor"),
  skill("git-workflows", "Keep commits focused and reviewable."),
  skill("grilling", "Test a proposal with direct questions."),
  skill("integration-testing", "Verify behavior across system boundaries."),
  skill("performance", "Find and fix the slowest part of a workflow."),
  skill("product-thinking", "Connect changes to the user’s job."),
  skill("prototype", "Test an interaction before building it."),
  skill("react-patterns", "Build predictable React components.", "Vendor"),
  skill("research", "Collect findings from primary sources."),
  skill("responsive-layout", "Adapt layouts to their content.", "Custom"),
  skill("security-review", "Review trust boundaries and permissions."),
  skill("skill-creator", "Write and evaluate reusable skills.", "Custom"),
  skill("state-machines", "Make transitions explicit."),
  skill("technical-writing", "Write direct technical explanations."),
  skill("test-behavior", "Test observable results."),
  skill("typescript", "Make invalid states harder to represent."),
  skill("unslop", "Edit text for direct, specific language."),
  skill("writing-for-agents", "Write instructions an agent can follow."),
];
const seedProjects = [
  {
    id: "skill-loom",
    name: "skill-loom",
    path: "~/repos/skill-loom",
    skillIds: ["codebase-design", "grilling", "prototype"],
  },
  {
    id: "my-skills",
    name: "my-skills",
    path: "~/repos/my-skills",
    skillIds: ["audit-readme", "skill-creator", "technical-writing", "unslop"],
  },
  {
    id: "portfolio",
    name: "portfolio",
    path: "~/repos/portfolio",
    skillIds: ["frontend-design", "accessibility"],
  },
  {
    id: "field-notes",
    name: "field-notes",
    path: "~/repos/field-notes",
    skillIds: ["documentation"],
  },
  {
    id: "playground",
    name: "playground",
    path: "~/repos/playground",
    skillIds: [],
  },
];
const mergeSeedProjects = (state) => {
  state.projects ??= structuredClone(seedProjects);
  for (const entry of seedProjects) {
    if (!state.projects.some((current) => current.id === entry.id))
      state.projects.push(structuredClone(entry));
  }
};

const mergeSkillCatalog = (state) => {
  for (const entry of state.skills ?? seedSkills)
    state.skillCatalog[entry.id] ??= entry;
};

const skillIdentity = (id, entry) => ({
  id: entry.id ?? id,
  name: entry.name ?? id,
});

const sourceCategories = ["Custom", "External", "Vendor"];

const fallbackSkillSource = (id, entry) =>
  seedSkills.find((skill) => skill.id === id)?.source ??
  (entry.source === "my-skills" ? "Custom" : "External");

const projectSkillSource = (id, entry) => {
  if (entry.external) return "External";
  return sourceCategories.includes(entry.source)
    ? entry.source
    : fallbackSkillSource(id, entry);
};

const skillRepository = (entry) => {
  if (!entry.source || sourceCategories.includes(entry.source)) return {};
  return { repository: entry.repository ?? entry.source };
};

const catalogSkill = ([id, entry]) => ({
  ...entry,
  ...skillIdentity(id, entry),
  description: entry.description ?? "A skill from your catalog.",
  ...skillRepository(entry),
  source: projectSkillSource(id, entry),
});

const sharedGlobalSkills = (shared) => [
  ...(shared.skills ?? []),
  ...(shared.promotedSkills ?? []),
  ...(shared.importedSkills ?? []),
];

const refreshSharedSkills = (state, shared) => {
  for (const entry of sharedGlobalSkills(shared)) {
    const id = entry.id || entry.name;
    const previous = state.skillCatalog[id];
    state.skillCatalog[id] = {
      ...previous,
      ...skillRepository(previous ?? {}),
      ...entry,
      ...skillRepository(entry),
    };
  }
};

const initializeSkillCatalog = (state, shared) => {
  state.skillCatalog ??= {};
  mergeSkillCatalog(state);
  for (const entry of seedSkills) state.skillCatalog[entry.id] ??= entry;
  refreshSharedSkills(state, shared);
  state.skills = Object.entries(state.skillCatalog).map(([id, entry]) => {
    const normalized = catalogSkill([id, entry]);
    state.skillCatalog[id] = normalized;
    return normalized;
  });
};

const normalizeProjectSelection = (state) => {
  state.selectedProjectId ??= "skill-loom";
  state.view ??= "add";
  state.pendingSkillIds ??= [];
};

const initializeDemoState = (ctx) => {
  ctx.state ??= {};
  const state = (ctx.state.projectsDemo ??= {
    projects: structuredClone(seedProjects),
    skills: structuredClone(seedSkills),
    selectedProjectId: "skill-loom",
    pendingSkillIds: ["code-review", "tdd"],
    view: "add",
  });
  mergeSeedProjects(state);
  initializeSkillCatalog(state, ctx.state);
  normalizeProjectSelection(state);
  return state;
};

const deckNotice = (state) =>
  state.recentlyAddedSkillIds?.length
    ? `${state.recentlyAddedSkillIds.length} skill${state.recentlyAddedSkillIds.length === 1 ? "" : "s"} added from your deck. Global skills are unchanged.`
    : "";

export default function mount(root, ctx) {
  const state = initializeDemoState(ctx);
  let query = "";
  let source = "All sources";
  let page = 0;
  let removing = [];
  let inspectorOpen = true;
  let dialog = null;
  let projectMenuOpen = false;
  let notice = deckNotice(state);
  state.recentlyAddedSkillIds = [];
  const host = document.createElement("div");
  host.className = "sl-projects";
  root.replaceChildren(host);
  const project = () =>
    state.projects.find((entry) => entry.id === state.selectedProjectId) ??
    state.projects[0];
  const pickedIds = () =>
    state.view === "add"
      ? state.pendingSkillIds.filter((id) => !project().skillIds.includes(id))
      : removing;
  const selectedSkills = () =>
    pickedIds()
      .map((id) => state.skills.find((entry) => entry.id === id))
      .filter(Boolean);
  const changeProject = (id) => {
    state.selectedProjectId = id;
    state.pendingSkillIds = [];
    removing = [];
    page = 0;
    projectMenuOpen = false;
    query = "";
    source = "All sources";
    notice = "";
  };
  const weave = `<svg viewBox="0 0 360 132" role="img" aria-label="Blue woven threads" class="sp-weave"><rect width="360" height="132" rx="14" fill="#E6EFFF"/>${Array.from({ length: 32 }, (_, index) => `<path d="M0 ${18 + index * 3} C120 ${index * 3} 165 ${195 - index * 5} 360 ${25 + index * 1.8}" fill="none" stroke="${index % 4 === 0 ? "#113F92" : "#3476DF"}" stroke-width="1.3"/>`).join("")}</svg>`;
  const button = (action, label, symbol, extra = "") =>
    `<button type="button" class="sp-button" data-action="${action}" ${extra}>${symbol ? icon(symbol, 16) : ""}${label}</button>`;
  const renderSkillRow = (entry, isAdd) =>
    `<label class="sp-skill ${pickedIds().includes(entry.id) ? "is-selected" : ""}"><input type="checkbox" data-action="skill" data-id="${escapeHtml(entry.id)}" ${pickedIds().includes(entry.id) ? "checked" : ""} aria-label="${isAdd ? "Add" : "Remove"} ${escapeHtml(entry.name)}"><span class="sp-skill-copy"><strong>${escapeHtml(entry.name)}</strong><span>${escapeHtml(entry.description)}</span></span><span class="sp-skill-source">${escapeHtml(entry.source)}</span></label>`;

  const emptySkillCopy = (isAdd, filtersApplied) => ({
    title: filtersApplied
      ? "No matching skills"
      : isAdd
        ? "All skills are in this project"
        : "No project skills yet",
    description: filtersApplied
      ? "Try another search or source."
      : "Add skills from your catalog or choose a deck.",
  });

  const renderEmptySkills = (isAdd) => {
    const filtersApplied = query || source !== "All sources";
    const copy = emptySkillCopy(isAdd, filtersApplied);
    return `<div class="sp-empty"><span class="sp-folder">${icon("folder", 24)}</span><h2>${copy.title}</h2><p>${copy.description}</p>${button("clear-filters", filtersApplied ? "Clear filters" : "Browse available skills")}</div>`;
  };

  const renderSkillList = (rows, isAdd) =>
    `<div class="sp-skill-list" role="tabpanel" aria-label="${isAdd ? "Available skills" : "Installed project skills"}">${rows.map((entry) => renderSkillRow(entry, isAdd)).join("") || renderEmptySkills(isAdd)}</div>`;

  const renderProjectMenu = (current) =>
    `<div class="sp-project-menu" aria-label="Choose project">${
      state.projects
        .filter((entry) =>
          `${entry.name} ${entry.path}`
            .toLowerCase()
            .includes(query.toLowerCase())
        )
        .map(
          (entry) =>
            `<button data-action="choose-project" data-id="${escapeHtml(entry.id)}" aria-pressed="${entry.id === current.id}">${icon("folder")}<span><strong>${escapeHtml(entry.name)}</strong><small>${escapeHtml(entry.path)}</small></span>${entry.id === current.id ? icon("check") : ""}</button>`
        )
        .join("") || "<p>No matching projects.</p>"
    }</div>`;

  const renderProjectPicker = (
    current
  ) => `<div class="sp-project-picker"><div class="sp-checkout"><span class="sp-folder">${icon("folder", 24)}</span><div><button class="sp-project-name" data-action="toggle-projects" aria-expanded="${projectMenuOpen}">${escapeHtml(current.name)}${icon("down")}</button><div class="sp-path">${escapeHtml(current.path)}</div></div></div>${button("open-folder", "Open folder", "arrow")}
        ${projectMenuOpen ? renderProjectMenu(current) : ""}</div>`;

  const renderViewActions = (selected) =>
    `<div class="sp-view-actions">${!inspectorOpen ? button("review", `Review ${selected.length || ""}`, "check") : ""}${button("use-deck", "Use a deck", "deck")}</div>`;

  const renderViews = (current, isAdd, selected) =>
    `<div class="sp-views"><div class="sp-tabs" role="tablist" aria-label="Project skills"><button role="tab" aria-selected="${!isAdd}" data-action="tab" data-id="in-project" class="${!isAdd ? "is-active" : ""}">In project ${current.skillIds.length}</button><button role="tab" aria-selected="${isAdd}" data-action="tab" data-id="add" class="${isAdd ? "is-active" : ""}">Add skills</button></div>${renderViewActions(selected)}</div>`;

  const renderListHeading = (isAdd) =>
    `<div class="sp-list-heading"><span class="sp-eyebrow">${isAdd ? "FROM MY-SKILLS" : "IN THIS PROJECT"}</span><label class="sp-source"><select aria-label="Filter by source" data-control="source">${["All sources", "Custom", "External", "Vendor"].map((entry) => `<option ${entry === source ? "selected" : ""}>${entry}</option>`).join("")}</select>${icon("down", 14)}</label></div>`;

  const skillRange = (available) =>
    available.length
      ? `${page * 6 + 1}–${Math.min((page + 1) * 6, available.length)}`
      : "0";

  const renderPagination = (available, isAdd, pages) =>
    `<footer class="sp-pagination"><span class="sp-mono">${skillRange(available)} of ${available.length} ${isAdd ? "available" : "in project"}</span><div><span>Page ${page + 1} of ${pages}</span><button data-action="previous" aria-label="Previous page" ${page === 0 ? "disabled" : ""}>‹</button><button data-action="next" aria-label="Next page" ${page >= pages - 1 ? "disabled" : ""}>›</button></div></footer>`;

  const renderNotice = () =>
    notice
      ? `<div class="sp-notice" role="status">${icon("check")}<span>${escapeHtml(notice)}</span><button aria-label="Dismiss notification" data-action="dismiss">${icon("close", 14)}</button></div>`
      : "";

  const selectedActionLabel = (selected, isAdd) =>
    `${isAdd ? "Add" : "Remove"} ${selected.length} skill${selected.length === 1 ? "" : "s"} ${isAdd ? "to" : "from"} project`;

  const applyLabel = (selected, isAdd) =>
    selected.length
      ? selectedActionLabel(selected, isAdd)
      : "Choose skills to continue";

  const renderApplyButton = (selected, isAdd) =>
    `<button class="sp-primary ${!isAdd ? "sp-danger" : ""}" data-action="apply" ${selected.length ? "" : "disabled"}>${icon(isAdd ? "plus" : "close", 16)}${applyLabel(selected, isAdd)}</button>`;

  const renderDestination = (current, isAdd, selected) =>
    `<section class="sp-destination"><h3 class="sp-eyebrow">DESTINATION</h3><p class="sp-mono">${icon("folder")} .agents/skills/</p><dl><div><dt>Project skills</dt><dd>${current.skillIds.length}${selected.length ? ` → ${current.skillIds.length + (isAdd ? selected.length : -selected.length)}` : ""}</dd></div><div><dt>Global projection</dt><dd>Unchanged</dd></div></dl>${renderApplyButton(selected, isAdd)}<p class="sp-commit">${icon("branch", 18)}<span>Commit the ${isAdd ? "new files" : "changes"} to share these skills with collaborators.</span></p></section>`;

  const renderPendingSkills = (selected, title) =>
    `<section class="sp-pending"><h3 class="sp-eyebrow">${title} / ${String(selected.length).padStart(2, "0")}</h3>${selected.length ? selected.map((entry) => `<div class="sp-pending-row"><span>${icon("check")}<span class="sp-mono">${escapeHtml(entry.name)}</span></span><button data-action="unpick" data-id="${escapeHtml(entry.id)}" aria-label="Deselect ${escapeHtml(entry.name)}">${icon("close", 15)}</button></div>`).join("") : '<p class="sp-muted">Select skills from the list to review your changes.</p>'}</section>`;

  const renderProjectSummary = (current, isAdd) =>
    `<div class="sp-summary"><h2>${escapeHtml(current.name)}</h2><p>${isAdd ? "Add copies to this repository only. Your global skills stay unchanged." : "Remove copies from this repository only. Your catalog and global skills stay unchanged."}</p></div>`;

  const renderInspector = (current, isAdd, selected, title) =>
    `<aside class="sp-inspector" aria-label="Project changes"><div class="sp-inspector-heading"><span class="sp-eyebrow">PROJECT CHANGES</span><button aria-label="Close project changes" data-action="close-inspector">${icon("close")}</button></div>${weave}${renderProjectSummary(current, isAdd)}${renderPendingSkills(selected, title)}${renderDestination(current, isAdd, selected)}</aside>`;

  const captureFocus = () => {
    const focus = host.contains(document.activeElement)
      ? document.activeElement
      : null;
    const control = focus?.dataset.control;
    const focusedAction = focus?.dataset.action;
    const focusedId = focus?.dataset.id;
    const caret = focus?.selectionStart;
    return { control, focusedAction, focusedId, caret };
  };

  const restoreControlFocus = (control, caret) => {
    const next = host.querySelector(`[data-control="${control}"]`);
    next?.focus();
    if (next?.type === "search" && caret !== null)
      next.setSelectionRange(caret, caret);
  };

  const restoreActionFocus = (focusedAction, focusedId) => {
    Array.from(host.querySelectorAll("[data-action]"))
      .find(
        (entry) =>
          entry.dataset.action === focusedAction &&
          entry.dataset.id === focusedId
      )
      ?.focus();
  };

  const restoreFocus = ({ control, focusedAction, focusedId, caret }) => {
    if (control) restoreControlFocus(control, caret);
    else if (focusedAction) restoreActionFocus(focusedAction, focusedId);
  };

  const openDialog = () => {
    const activeDialog = host.querySelector("dialog");
    if (activeDialog) {
      activeDialog.addEventListener("cancel", () => {
        dialog = null;
      });
      activeDialog.showModal();
    }
  };

  const belongsToView = (entry, current, isAdd) =>
    isAdd
      ? !current.skillIds.includes(entry.id)
      : current.skillIds.includes(entry.id);

  const matchesSkillFilters = (entry) =>
    (source === "All sources" || entry.source === source) &&
    `${entry.name} ${entry.description}`
      .toLowerCase()
      .includes(query.toLowerCase());

  const render = () => {
    const focus = captureFocus();
    const current = project();
    const isAdd = state.view === "add";
    const selected = selectedSkills();
    const available = state.skills.filter(
      (entry) =>
        belongsToView(entry, current, isAdd) && matchesSkillFilters(entry)
    );
    const pages = Math.max(1, Math.ceil(available.length / 6));
    page = Math.min(page, pages - 1);
    const rows = available.slice(page * 6, page * 6 + 6);
    const title = isAdd ? "ADD TO PROJECT" : "REMOVE FROM PROJECT";
    host.innerHTML = `<style>${styles}</style>
      <section class="sp-workspace" aria-label="Projects workspace">
        <header class="sp-toolbar"><label class="sp-search">${icon("search")}<input data-control="search" type="search" aria-label="Search projects and skills" placeholder="Search projects and skills" value="${escapeHtml(query)}"><kbd>⌘ K</kbd></label>${button("add-project", "Add project", "plus")}</header>
        <div class="sp-title"><h1>Projects</h1><span class="sp-mono">${state.projects.length}</span></div>
        ${renderProjectPicker(current)}
        ${renderViews(current, isAdd, selected)}
        ${renderListHeading(isAdd)}
        ${renderSkillList(rows, isAdd)}
        ${renderPagination(available, isAdd, pages)}
        ${renderNotice()}
      </section>
      ${inspectorOpen ? renderInspector(current, isAdd, selected, title) : ""}
      ${dialog ? renderDialog(dialog, current) : ""}`;
    host.classList.toggle("sp-inspector-closed", !inspectorOpen);
    restoreFocus(focus);
    openDialog();
  };
  const renderDialog = (kind, current) =>
    `<dialog class="sp-dialog" aria-labelledby="sp-dialog-title"><div class="sp-dialog-heading"><h2 id="sp-dialog-title">${kind === "add" ? "Add a project" : "Project folder"}</h2><button data-action="close-dialog" aria-label="Close dialog">${icon("close")}</button></div>${kind === "add" ? `<p>Choose a name and path for your demo project.</p><form data-form="project"><label>Project name<input name="name" required maxlength="80" placeholder="my-new-project" autocomplete="off"></label><label>Repository path<input name="path" required placeholder="~/repos/my-new-project" autocomplete="off"></label><p class="sp-form-error" role="alert"></p><p class="sp-muted">This preview won’t create or change any files.</p><div class="sp-dialog-actions">${button("close-dialog", "Cancel")}<button type="submit" class="sp-primary">Add project</button></div></form>` : `<p class="sp-mono">${escapeHtml(current.path)}</p><div class="sp-file-tree"><p>${icon("folder")} .agents / skills</p>${current.skillIds.map((id) => `<div>${icon("folder", 16)} ${escapeHtml(state.skills.find((entry) => entry.id === id)?.name ?? id)} / SKILL.md</div>`).join("") || "<div>No skill copies yet.</div>"}</div><p class="sp-muted">Folder preview only. No local folders were opened.</p><div class="sp-dialog-actions">${button("close-dialog", "Done")}</div>`}</dialog>`;
  const changeView = (id) => {
    state.view = id;
    removing = [];
    page = 0;
    notice = "";
  };
  const clearFilters = () => {
    query = "";
    source = "All sources";
    state.view = "add";
    page = 0;
  };
  const unpickSkill = (id) => {
    if (state.view === "add")
      state.pendingSkillIds = state.pendingSkillIds.filter(
        (entry) => entry !== id
      );
    else removing = removing.filter((entry) => entry !== id);
  };
  const updateProjectSkills = (ids, isAdd) => {
    project().skillIds = isAdd
      ? [...new Set([...project().skillIds, ...ids])]
      : project().skillIds.filter((entry) => !ids.includes(entry));
  };
  const projectChangeNotice = (ids, isAdd) =>
    `${ids.length} skill${ids.length === 1 ? "" : "s"} ${isAdd ? "added to" : "removed from"} ${project().name}. Global skills are unchanged.`;
  const applySelection = () => {
    const ids = pickedIds();
    if (!ids.length) return true;
    const isAdd = state.view === "add";
    updateProjectSkills(ids, isAdd);
    notice = projectChangeNotice(ids, isAdd);
    state.pendingSkillIds = [];
    removing = [];
    state.view = "in-project";
    page = 0;
    query = "";
    source = "All sources";
  };
  const useDeck = () => {
    state.selectedProjectId = project().id;
    state.pendingDeckId = "code-quality";
    ctx.navigate?.("decks");
    return true;
  };
  const clickActions = new Map([
    [
      "toggle-projects",
      () => {
        projectMenuOpen = !projectMenuOpen;
      },
    ],
    ["choose-project", changeProject],
    [
      "add-project",
      () => {
        dialog = "add";
      },
    ],
    [
      "open-folder",
      () => {
        dialog = "folder";
      },
    ],
    ["use-deck", useDeck],
    [
      "close-dialog",
      () => {
        dialog = null;
      },
    ],
    ["tab", changeView],
    [
      "close-inspector",
      () => {
        inspectorOpen = false;
      },
    ],
    [
      "review",
      () => {
        inspectorOpen = true;
      },
    ],
    [
      "dismiss",
      () => {
        notice = "";
      },
    ],
    [
      "previous",
      () => {
        page = Math.max(0, page - 1);
      },
    ],
    [
      "next",
      () => {
        page++;
      },
    ],
    ["clear-filters", clearFilters],
    ["unpick", unpickSkill],
    ["apply", applySelection],
  ]);
  const clickTarget = (event) => {
    const target = event.target.closest("[data-action]");
    if (!target || target.disabled || target.dataset.action === "skill") return;
    return target;
  };
  host.addEventListener("click", (event) => {
    const target = clickTarget(event);
    if (!target) return;
    const { action, id } = target.dataset;
    if (clickActions.get(action)?.(id)) return;
    render();
  });
  const updateSkillSelection = (target) => {
    const id = target.dataset.id;
    if (state.view === "add")
      state.pendingSkillIds = target.checked
        ? [...new Set([...state.pendingSkillIds, id])]
        : state.pendingSkillIds.filter((entry) => entry !== id);
    else
      removing = target.checked
        ? [...new Set([...removing, id])]
        : removing.filter((entry) => entry !== id);
  };
  host.addEventListener("change", (event) => {
    if (event.target.dataset.control === "source") {
      source = event.target.value;
      page = 0;
      render();
      return;
    }
    if (event.target.dataset.action !== "skill") return;
    updateSkillSelection(event.target);
    inspectorOpen = true;
    notice = "";
    render();
  });
  host.addEventListener("input", (event) => {
    if (event.target.dataset.control === "search") {
      query = event.target.value;
      page = 0;
      projectMenuOpen =
        Boolean(query) &&
        state.projects.some((entry) =>
          `${entry.name} ${entry.path}`
            .toLowerCase()
            .includes(query.toLowerCase())
        );
      render();
    }
  });
  const focusSearchShortcut = (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      host.querySelector('[data-control="search"]')?.focus();
    }
  };
  host.addEventListener("keydown", (event) => {
    focusSearchShortcut(event);
    if (event.key === "Escape" && projectMenuOpen) {
      projectMenuOpen = false;
      render();
    }
  });
  const duplicatePathError = (path) =>
    state.projects.some((entry) => entry.path === path)
      ? "This project path is already registered."
      : "";
  const projectPathError = (path) =>
    !path.startsWith("~/") && !path.startsWith("/")
      ? "Use an absolute path or a path starting with ~/."
      : duplicatePathError(path);
  const projectRegistrationError = (name, path) =>
    !name || !path
      ? "Enter a project name and repository path."
      : projectPathError(path);
  host.addEventListener("submit", (event) => {
    if (event.target.dataset.form !== "project") return;
    event.preventDefault();
    const form = new FormData(event.target);
    const name = String(form.get("name")).trim();
    const path = String(form.get("path")).trim().replace(/\/$/, "");
    const error = projectRegistrationError(name, path);
    if (error) {
      host.querySelector(".sp-form-error").textContent = error;
      return;
    }
    const id = `project-${Date.now()}-${state.projects.length}`;
    state.projects.push({ id, name, path, skillIds: [] });
    changeProject(id);
    state.view = "add";
    dialog = null;
    notice = `${name} was added to this preview. Choose its skills below.`;
    render();
  });
  render();
  return () => host.remove();
}

const styles = `
.sl-projects{--sp-ink:#18202e;--sp-muted:#59677b;--sp-border:#dde3eb;--sp-blue:#135fce;color:var(--sp-ink);font-family:"Instrument Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;line-height:1.45;display:grid;grid-template-columns:minmax(460px,1fr) 418px;background:#f4f6fb;min-height:100%;width:100%;-webkit-font-smoothing:antialiased}
.sl-projects,.sl-projects *{box-sizing:border-box}.sl-projects button,.sl-projects input,.sl-projects select{font:inherit;color:inherit}.sl-projects button{cursor:pointer}.sl-projects button:disabled{cursor:default;opacity:.4}.sl-projects button:focus-visible,.sl-projects input:focus-visible,.sl-projects select:focus-visible{outline:2px solid #135fce;outline-offset:3px}.sl-projects button{background:none;border:0}.sl-projects svg{flex-shrink:0;vertical-align:middle}.sl-projects h1,.sl-projects h2,.sl-projects h3,.sl-projects p{margin:0}.sl-projects .sp-mono{font-family:"IBM Plex Mono",ui-monospace,SFMono-Regular,monospace}.sl-projects .sp-workspace{background:#fff;border:1px solid #dfe4eb;border-radius:16px;margin:12px 0;min-width:0;padding:0 24px 24px;position:relative;min-height:876px;align-self:stretch}.sl-projects .sp-toolbar{height:76px;border-bottom:1px solid var(--sp-border);display:flex;align-items:center;justify-content:space-between;gap:12px}.sl-projects .sp-search{display:flex;align-items:center;gap:10px;color:var(--sp-muted);min-width:0}.sl-projects .sp-search input{border:0;background:transparent;width:178px;font-size:15px;min-width:50px}.sl-projects .sp-search input::placeholder{color:var(--sp-muted);opacity:1}.sl-projects kbd{white-space:nowrap;border:1px solid var(--sp-border);padding:2px 5px;border-radius:4px;font:11px "IBM Plex Mono",monospace}.sl-projects .sp-button{display:inline-flex;align-items:center;justify-content:center;gap:7px;border:1px solid var(--sp-border);border-radius:8px;height:36px;background:#fff;padding:0 14px;font-size:14px;font-weight:600;white-space:nowrap}.sl-projects .sp-button:hover{background:#f4f7fc;border-color:#b9c7da}.sl-projects .sp-title{height:80px;display:flex;align-items:center;gap:14px}.sl-projects .sp-title h1{font:500 32px/45px "Fraunces",Georgia,serif;letter-spacing:-1px}.sl-projects .sp-title>span{color:var(--sp-muted);font-size:15px}.sl-projects .sp-project-picker{position:relative;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:18px;border:1px solid var(--sp-border);border-radius:12px;background:#f7f9fc;min-height:83px}.sl-projects .sp-checkout{display:flex;align-items:center;gap:14px;min-width:0}.sl-projects .sp-folder{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:10px;background:#e6efff;color:var(--sp-blue);flex-shrink:0}.sl-projects .sp-project-name{display:flex;align-items:center;gap:10px;font:500 17px/24px "IBM Plex Mono",monospace;padding:0}.sl-projects .sp-project-name svg{color:var(--sp-muted)}.sl-projects .sp-path{font:500 13px/18px "IBM Plex Mono",monospace;color:var(--sp-muted);margin-top:3px;overflow-wrap:anywhere}.sl-projects .sp-views{display:flex;align-items:center;justify-content:space-between;height:75px;border-bottom:1px solid var(--sp-border);gap:12px}.sl-projects .sp-tabs{display:flex;align-items:center;gap:24px}.sl-projects .sp-tabs button{border-bottom:2px solid transparent;color:var(--sp-muted);font-size:15px;font-weight:500;padding:8px 0;white-space:nowrap}.sl-projects .sp-tabs button.is-active{color:var(--sp-blue);border-color:var(--sp-blue);font-weight:650}.sl-projects .sp-view-actions{display:flex;gap:8px}.sl-projects .sp-list-heading{height:54px;display:flex;align-items:center;justify-content:space-between;gap:12px}.sl-projects .sp-eyebrow{font:500 11px/16px "IBM Plex Mono",monospace;letter-spacing:1.2px;color:var(--sp-muted)}.sl-projects .sp-source{display:flex;align-items:center;gap:5px}.sl-projects .sp-source select{appearance:none;border:0;background:transparent;cursor:pointer;font-size:14px;padding:5px 0}.sl-projects .sp-skill-list{min-height:414px}.sl-projects .sp-skill{display:flex;align-items:center;gap:16px;min-height:69px;border-bottom:1px solid var(--sp-border);padding:12px 16px;cursor:pointer}.sl-projects .sp-skill:last-child{border-color:transparent}.sl-projects .sp-skill:hover{background:#f7f9fc;border-radius:10px}.sl-projects .sp-skill.is-selected{background:#e6efff;border-color:transparent;border-radius:10px}.sl-projects .sp-skill input{margin:0;width:18px;height:18px;accent-color:var(--sp-blue);flex-shrink:0;cursor:pointer}.sl-projects .sp-skill-copy{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}.sl-projects .sp-skill-copy strong{font:500 15px/21px "IBM Plex Mono",monospace;overflow-wrap:anywhere}.sl-projects .sp-skill-copy>span{font-size:14px;line-height:20px;color:var(--sp-muted)}.sl-projects .sp-skill-source{color:var(--sp-muted);font-size:14px;margin-left:8px}.sl-projects .is-selected .sp-skill-source,.sl-projects .is-selected strong{color:var(--sp-blue)}.sl-projects .is-selected .sp-skill-source{font-weight:600}.sl-projects .sp-pagination{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:16px;color:var(--sp-muted);min-height:30px}.sl-projects .sp-pagination>.sp-mono{font-size:11px}.sl-projects .sp-pagination>div{display:flex;align-items:center;gap:24px}.sl-projects .sp-pagination button{padding:5px;color:var(--sp-muted);min-width:14px}.sl-projects .sp-inspector{padding:0 28px 24px;min-width:0}.sl-projects .sp-inspector-heading{height:88px;display:flex;align-items:center;justify-content:space-between}.sl-projects .sp-inspector-heading button{padding:0;color:var(--sp-muted)}.sl-projects .sp-weave{width:100%;height:auto;display:block;border-radius:14px}.sl-projects .sp-summary{padding:24px 0;display:flex;flex-direction:column;gap:10px}.sl-projects .sp-summary h2{font:500 23px/32px "IBM Plex Mono",monospace;letter-spacing:-.8px;overflow-wrap:anywhere}.sl-projects .sp-summary p{font-size:16px;line-height:24px;color:var(--sp-muted)}.sl-projects .sp-pending{padding:22px 0;border-top:1px solid var(--sp-border);display:flex;flex-direction:column;gap:16px}.sl-projects .sp-pending h3{font-weight:500}.sl-projects .sp-pending-row{display:flex;align-items:center;justify-content:space-between;gap:10px}.sl-projects .sp-pending-row>span{display:flex;align-items:center;gap:10px;min-width:0}.sl-projects .sp-pending-row .sp-mono{overflow-wrap:anywhere}.sl-projects .sp-pending-row>span>svg{color:var(--sp-blue)}.sl-projects .sp-pending-row button{padding:0;color:var(--sp-muted)}.sl-projects .sp-destination{padding-top:22px;border-top:1px solid var(--sp-border)}.sl-projects .sp-destination>p{display:flex;align-items:center;gap:10px;margin-top:16px}.sl-projects .sp-destination>p>svg{color:var(--sp-muted)}.sl-projects dl{margin:16px 0 22px;display:flex;flex-direction:column;gap:16px}.sl-projects dl>div{display:flex;justify-content:space-between;gap:12px}.sl-projects dt{color:var(--sp-muted)}.sl-projects dd{margin:0;font:500 13px/20px "IBM Plex Mono",monospace}.sl-projects .sp-primary{min-height:44px;border:0;background:#18202e;color:#fff;border-radius:8px;display:flex;align-items:center;justify-content:center;gap:9px;font-size:14px;font-weight:600;width:100%;padding:10px 16px}.sl-projects .sp-primary:not(:disabled):hover{background:#294362}.sl-projects .sp-primary.sp-danger{background:#9e3535}.sl-projects .sp-commit{font-size:14px!important;line-height:22px;align-items:flex-start!important;color:var(--sp-muted)}.sl-projects .sp-commit svg{margin-top:2px}.sl-projects .sp-inspector-closed{grid-template-columns:1fr}.sl-projects.sp-inspector-closed{grid-template-columns:1fr}.sl-projects .sp-notice{display:flex;align-items:flex-start;gap:10px;background:#edf5ee;border:1px solid #cadfce;color:#285333;border-radius:8px;padding:12px 14px;margin-top:16px;font-size:13px}.sl-projects .sp-notice>svg{margin-top:1px}.sl-projects .sp-notice>span{flex:1}.sl-projects .sp-notice button{padding:0;color:inherit}.sl-projects .sp-empty{min-height:400px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:12px;color:var(--sp-muted)}.sl-projects .sp-empty h2{font-size:19px;color:var(--sp-ink)}.sl-projects .sp-project-menu{position:absolute;z-index:4;top:calc(100% + 6px);left:0;right:0;padding:6px;background:#fff;border:1px solid var(--sp-border);border-radius:12px;box-shadow:0 10px 30px #18202e18}.sl-projects .sp-project-menu>button{display:flex;align-items:center;gap:12px;width:100%;padding:12px;border-radius:6px;text-align:left}.sl-projects .sp-project-menu>button:hover,.sl-projects .sp-project-menu>button[aria-pressed=true]{background:#e6efff}.sl-projects .sp-project-menu>button>span{flex:1}.sl-projects .sp-project-menu strong,.sl-projects .sp-project-menu small{display:block}.sl-projects .sp-project-menu strong{font:500 14px "IBM Plex Mono",monospace}.sl-projects .sp-project-menu small{color:var(--sp-muted);margin-top:4px}.sl-projects .sp-project-menu>p{padding:16px}.sl-projects .sp-dialog{color:var(--sp-ink);font:14px/1.5 "Instrument Sans",system-ui,sans-serif;border:1px solid var(--sp-border);border-radius:16px;padding:26px;width:min(520px,calc(100vw - 32px));max-height:85vh;background:#fff;box-shadow:0 20px 80px #18202e2b}.sl-projects .sp-dialog::backdrop{background:#18202e55;backdrop-filter:blur(3px)}.sl-projects .sp-dialog-heading{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:16px}.sl-projects .sp-dialog-heading h2{font:500 27px "Fraunces",Georgia,serif;letter-spacing:-.6px}.sl-projects .sp-dialog-heading button{color:var(--sp-muted);padding:4px}.sl-projects .sp-dialog>p{color:var(--sp-muted);margin-bottom:20px}.sl-projects form label{display:flex;flex-direction:column;gap:7px;margin-top:18px;font-weight:600}.sl-projects form input{border:1px solid var(--sp-border);border-radius:8px;padding:10px 12px;background:#fff;font-weight:400;width:100%}.sl-projects .sp-dialog-actions{display:flex;justify-content:flex-end;align-items:center;gap:10px;margin-top:24px}.sl-projects .sp-dialog-actions .sp-primary{width:auto;min-height:36px;padding:8px 16px}.sl-projects .sp-muted{color:var(--sp-muted);font-size:13px;line-height:20px}.sl-projects form .sp-muted{margin-top:14px}.sl-projects .sp-form-error{color:#a42c35;font-size:13px;margin-top:10px}.sl-projects .sp-deck-list{display:flex;flex-direction:column;gap:8px}.sl-projects .sp-deck-list button{display:flex;align-items:center;gap:12px;text-align:left;padding:16px;border:1px solid var(--sp-border);border-radius:10px}.sl-projects .sp-deck-list button:hover{background:#f4f7fc;border-color:#a6bde0}.sl-projects .sp-deck-list button>span:first-of-type{flex:1}.sl-projects .sp-deck-list strong,.sl-projects .sp-deck-list small{display:block}.sl-projects .sp-deck-list small{color:var(--sp-muted);margin-top:4px}.sl-projects .sp-deck-list button>span:last-child{color:var(--sp-blue);font-size:12px}.sl-projects .sp-file-tree{background:#f7f9fc;border:1px solid var(--sp-border);border-radius:10px;padding:16px;margin-bottom:20px;font:13px/22px "IBM Plex Mono",monospace;overflow-wrap:anywhere}.sl-projects .sp-file-tree>div{padding:6px 0 0 20px;color:var(--sp-muted)}
@media(min-width:1600px){.sl-projects{grid-template-columns:minmax(460px,1fr) 440px}}
@media(max-width:1150px){.sl-projects{grid-template-columns:minmax(420px,1fr) 350px}.sl-projects .sp-inspector{padding-inline:22px}.sl-projects .sp-workspace{padding-inline:20px}.sl-projects .sp-search input{width:160px}.sl-projects .sp-search kbd{display:none}.sl-projects .sp-skill{gap:12px;padding-inline:10px}.sl-projects .sp-tabs{gap:18px}}
@media(max-width:900px){.sl-projects{grid-template-columns:minmax(0,1fr)}.sl-projects .sp-workspace{min-height:740px;margin:12px}.sl-projects .sp-inspector{padding:0 32px 32px;max-width:none}.sl-projects .sp-inspector-heading{height:64px}.sl-projects .sp-weave{max-height:132px;object-fit:cover}.sl-projects .sp-summary{padding-block:20px}.sl-projects .sp-skill-list{min-height:0}.sl-projects .sp-list-heading{height:50px}}
@media(max-width:540px){.sl-projects .sp-workspace{padding:0 14px 20px;margin:8px}.sl-projects .sp-toolbar{height:70px}.sl-projects .sp-search{gap:5px}.sl-projects .sp-search input{width:100%;font-size:13px}.sl-projects .sp-toolbar>.sp-button{padding-inline:10px;font-size:12px}.sl-projects .sp-title{height:68px}.sl-projects .sp-project-picker{align-items:flex-start;flex-wrap:wrap;padding:14px}.sl-projects .sp-project-picker>.sp-button{margin-left:58px;height:30px;font-size:12px}.sl-projects .sp-project-name{font-size:15px}.sl-projects .sp-path{font-size:11px}.sl-projects .sp-views{height:70px;gap:8px}.sl-projects .sp-tabs{gap:14px}.sl-projects .sp-tabs button{font-size:13px}.sl-projects .sp-view-actions .sp-button{font-size:12px;padding-inline:8px}.sl-projects .sp-view-actions .sp-button svg{display:none}.sl-projects .sp-skill{gap:10px;min-height:85px;padding-inline:8px}.sl-projects .sp-skill-copy strong{font-size:13px}.sl-projects .sp-skill-copy>span{font-size:12px;line-height:18px}.sl-projects .sp-skill-source{font-size:11px;margin-left:0}.sl-projects .sp-pagination{font-size:12px}.sl-projects .sp-pagination>.sp-mono{font-size:10px}.sl-projects .sp-pagination>div{gap:12px}.sl-projects .sp-inspector{padding:0 24px 24px}.sl-projects .sp-eyebrow{font-size:10px}.sl-projects .sp-summary p{font-size:15px}.sl-projects .sp-view-actions{gap:4px}.sl-projects .sp-deck-list button{padding:12px}}
`;
