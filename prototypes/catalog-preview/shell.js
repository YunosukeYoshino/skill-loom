import { createDemoState } from "./demo-data.js";
const modules = {};
const state = createDemoState();
const pageRoot = document.querySelector("#page");
const sidebar = document.querySelector("#sidebar");
const dialog = document.querySelector("#dialog");
let currentPage = "global";
let cleanup;
let toastTimer;
const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]
  );
const paths = {
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  box: "m12 3 9 5-9 5-9-5 9-5ZM3 8v9l9 5 9-5V8M12 13v9M7 5l10 6",
  pencil: "m4 16-1 5 5-1L20 8l-4-4L4 16ZM14 6l4 4",
  folder: "M3 6h6l2 3h10v12H3V6Z",
  layers: "m12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5",
  branch:
    "M6 3v12a5 5 0 0 0 5 5h1M18 3v5a5 5 0 0 1-5 5H6M3 3h6v5H3zM15 3h6v5h-6z",
  search: "m20 20-5-5M17 10A7 7 0 1 1 3 10a7 7 0 0 1 14 0",
  plus: "M12 5v14M5 12h14",
  chevron: "m6 9 6 6 6-6",
  close: "m6 6 12 12M18 6 6 18",
  target: "M12 2v4M12 18v4M2 12h4M18 12h4M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0",
  file: "M5 3h9l5 5v13H5V3ZM14 3v6h5M8 13h8M8 17h6",
  sliders: "M3 6h9m4 0h5M3 18h4m4 0h10M12 4h4v4h-4zM7 16h4v4H7z",
  check: "m5 12 4 4L19 6",
};
const icon = (name) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name] || paths.grid}"/></svg>`;
const logo = `/* LOGO_SVG */`;
const fontLicenses = "";
const notify = (message) => {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 3600);
};
const sharedSource = (skill) =>
  skill.external ? "External" : skill.source || "External";
const normalizeSharedSkill = (skill) => ({
  ...skill,
  id: skill.id || skill.name,
  source: sharedSource(skill),
  projection: (skill.projection || "off").toLowerCase(),
  category: skill.category || "imported",
});
const sharedSkills = () => [
  ...(state.promotedSkills || []),
  ...(state.importedSkills || []),
];
const allSkills = () => {
  const byName = new Map(state.skills.map((skill) => [skill.name, skill]));
  for (const skill of sharedSkills()) {
    if (!byName.has(skill.name))
      byName.set(skill.name, normalizeSharedSkill(skill));
  }
  return [...byName.values()];
};
const pendingProjection = (skill) => {
  const id = skill.id || skill.name;
  return Object.hasOwn(state.global.pending, id)
    ? state.global.pending[id]
    : null;
};
const projectionOf = (skill) => pendingProjection(skill) || skill.projection;
const counts = () =>
  allSkills().reduce(
    (result, skill) => {
      result[projectionOf(skill)]++;
      result.all++;
      return result;
    },
    { all: 0, active: 0, off: 0, archive: 0 }
  );
const deckIsSelected = (deck) =>
  !deck ||
  (state.decksDemo?.selectedDeckId || "code-quality") ===
    deck.toLowerCase().replaceAll(" ", "-");
const navButton = (id, label, glyph, count, deck = "") =>
  `<button class="nav-button ${currentPage === id && deckIsSelected(deck) ? "active" : ""}" data-page="${id}" ${deck ? `data-deck="${escape(deck)}"` : ""}>${icon(glyph)}${label}<span class="count">${count}</span></button>`;
const sidebarFocus = () => {
  if (!sidebar.contains(document.activeElement)) return null;
  const focused = document.activeElement;
  return {
    id: focused.id,
    page: focused.dataset.page,
    deck: focused.dataset.deck,
  };
};
const restoreSidebarFocus = (focusTarget) => {
  if (!focusTarget) return;
  const target = focusTarget.id
    ? sidebar.querySelector(`#${CSS.escape(focusTarget.id)}`)
    : [...sidebar.querySelectorAll("[data-page]")].find(
        (button) =>
          button.dataset.page === focusTarget.page &&
          button.dataset.deck === focusTarget.deck
      );
  target?.focus({ preventScroll: true });
};
const draftCount = () =>
  state.draftsDemo?.items?.filter((item) => item.status !== "promoted")
    .length ?? 3;
const projectCount = () => state.projectsDemo?.projects?.length ?? 5;
const renderSidebar = () => {
  const focusTarget = sidebarFocus();
  const totals = counts();
  sidebar.innerHTML = `<div class="brand">${logo}<span>Skill Loom</span></div><button class="catalog-button full" id="catalog">${icon("branch")}<span>my-skills</span>${icon("chevron")}</button><div class="nav-label eyebrow">Workspace</div><nav class="workspace-nav" aria-label="Workspace">${navButton("global", "Global skills", "grid", totals.all)}${navButton("external", "External", "box", state.external?.installed?.length ?? 12)}${navButton("drafts", "Drafts", "pencil", draftCount())}${navButton("projects", "Projects", "folder", projectCount())}<div class="mobile-decks">${navButton("decks", "Decks", "layers", Object.keys(state.deckMembership).length)}</div></nav><div class="nav-label row between"><span class="eyebrow">Decks</span><button class="text" data-page="decks" aria-label="Open decks">${icon("plus")}</button></div><nav class="deck-nav" aria-label="Decks">${Object.entries(
    state.deckMembership
  )
    .map(([name, members]) =>
      navButton("decks", escape(name), "layers", members.length, name)
    )
    .join(
      ""
    )}</nav><div class="spacer"></div><div class="projection-summary"><div class="eyebrow">Global projection</div><div class="row between"><span>Active skills</span><span class="mono">${totals.active} / ${totals.all}</span></div><div class="threads"><span style="width:${(totals.active / totals.all) * 100}%"></span></div><div class="muted" style="font-size:12px">Available to local agents</div><div class="demo-label">INTERACTIVE DEMO · LOCAL DATA ONLY</div></div>`;
  sidebar.querySelectorAll("[data-page]").forEach(
    (button) =>
      (button.onclick = () => {
        if (button.dataset.deck) {
          state.selectedDeck = button.dataset.deck;
          state.projectsDemo ||= {};
          state.projectsDemo.pendingDeckId = button.dataset.deck
            .toLowerCase()
            .replaceAll(" ", "-");
        }
        navigate(button.dataset.page);
      })
  );
  sidebar.querySelector("#catalog").onclick = () =>
    showDialog(
      "Demo catalog",
      `<p>You’re exploring <strong>my-skills</strong> with synthetic data. Nothing here reads or changes your catalog, installed skills, or projects.</p><div class="badge">Changes last until this preview is reloaded</div><div class="dialog-actions"><button id="font-licenses">Font licenses</button><button class="primary" data-close>Continue exploring</button></div>`,
      (modal) => {
        modal.querySelector("#font-licenses").onclick = () =>
          showDialog(
            "Font licenses",
            `<pre>${escape(fontLicenses)}</pre><div class="dialog-actions"><button class="primary" data-close>Close</button></div>`
          );
      }
    );
  restoreSidebarFocus(focusTarget);
};
const showDialog = (title, body, onOpen) => {
  dialog.innerHTML = `<div class="dialog-top"><h2>${escape(title)}</h2><button class="text" data-close aria-label="Close dialog">${icon("close")}</button></div>${body}`;
  dialog
    .querySelectorAll("[data-close]")
    .forEach((button) => (button.onclick = () => dialog.close()));
  if (!dialog.open) dialog.showModal();
  onOpen?.(dialog);
};
const outsideBounds = (event, bounds) =>
  event.clientX < bounds.left ||
  event.clientX > bounds.right ||
  event.clientY < bounds.top ||
  event.clientY > bounds.bottom;
dialog.addEventListener("click", (event) => {
  if (
    event.target === dialog &&
    outsideBounds(event, dialog.getBoundingClientRect())
  )
    dialog.close();
});
const woven = () =>
  `<div class="woven-banner" aria-hidden="true"><svg viewBox="0 0 362 132" preserveAspectRatio="none">${Array.from(
    { length: 30 },
    (_, index) => {
      const offset = index * 2;
      return `<path d="M-20 ${31 + offset} C45 ${-53 + offset},72 ${143 - offset},137 ${93 - offset / 2} S215 ${-29 + offset},280 ${33 + offset / 2} S365 ${148 - offset},395 ${88 - offset}" fill="none" stroke="#135fce" stroke-width=".8" opacity=".85"/>`;
    }
  ).join("")}</svg></div>`;
const selectedSkill = () =>
  allSkills().find((skill) => skill.id === state.global.selectedId) ||
  allSkills()[0];
const matchesFilter = (filter, value) => filter === "all" || filter === value;
const matchesSearch = (skill, query) =>
  !query ||
  `${skill.name} ${skill.description} ${skill.source} ${skill.category} ${repositoryOf(skill)}`
    .toLowerCase()
    .includes(query);
const filterSkills = () => {
  const global = state.global;
  const query = global.query.trim().toLowerCase();
  return allSkills()
    .filter(
      (skill) =>
        matchesFilter(global.filter, projectionOf(skill)) &&
        matchesFilter(global.source, skill.source) &&
        matchesFilter(global.category, skill.category) &&
        matchesSearch(skill, query)
    )
    .sort((first, second) =>
      global.ascending
        ? first.name.localeCompare(second.name)
        : second.name.localeCompare(first.name)
    );
};
const repositoriesBySource = {
  __proto__: null,
  External: "mattpocock/skills",
  Vendor: "anthropics/skills",
};
const repositoryOf = (skill) =>
  skill.repository ||
  skill.repo ||
  repositoriesBySource[skill.source] ||
  "YunosukeYoshino/my-skills";
const changeProjection = (ids, projection) => {
  for (const id of ids) {
    const skill = allSkills().find((item) => item.id === id);
    if (!skill) continue;
    if (skill.projection === projection) delete state.global.pending[id];
    else state.global.pending[id] = projection;
  }
  renderGlobal(true);
};
const skillMarkdown = (skill) => {
  const header = `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n# ${skill.title ?? skill.name}\n\n`;
  if (skill.sections)
    return (
      header +
      `${skill.intro}\n\n${skill.sections.map((section) => `## ${section.title}\n\n${section.steps ? section.steps.map((step, index) => `${index + 1}. ${step}`).join("\n") : section.text}`).join("\n\n")}\n\n${skill.example}\n`
    );
  return (
    header +
    `${skill.detail ?? skill.description}\n\n## Workflow\n\n1. Understand the goal and the current context.\n2. Inspect the relevant evidence before changing anything.\n3. Make the smallest useful change.\n4. Verify the observable result.\n\n## Output\n\nSummarize the outcome and any unresolved constraints.`
  );
};
const renderInspector = () => {
  const skill = selectedSkill();
  const projection = projectionOf(skill);
  const decks = Object.entries(state.deckMembership)
    .filter(([, members]) => members.includes(skill.name))
    .map(([name]) => name);
  const inspector = pageRoot.querySelector(".global-inspector");
  inspector.innerHTML = `<div class="inspector-heading"><span class="eyebrow">Skill details</span><button class="text blue" id="show-in-list">${icon("target")}Show in list</button></div>${woven()}<h2>${escape(skill.name)}</h2><p class="inspector-description">${escape(skill.detail ?? (skill.name === "code-review" ? "Review a pull request against its base branch. Flag regressions and point to the lines that need attention." : skill.description))}</p><div class="divider"></div><div class="eyebrow">Global projection</div><div class="segmented" aria-label="Global projection">${["active", "off", "archive"].map((status) => `<button class="${projection === status ? "active" : ""}" data-projection="${status}" aria-pressed="${projection === status}">${projection === status ? icon("check") : ""}${status[0].toUpperCase() + status.slice(1)}</button>`).join("")}</div><p class="muted" style="font-size:13px">${{ active: "Visible to agents on this Mac.", off: "Kept in your inventory. Not visible to agents.", archive: "Archived and hidden from the active projection." }[projection]}</p><div class="divider"></div><div class="eyebrow">Source</div><dl class="source-details"><dt>Repository</dt><dd><button class="mono" id="source-repo">${escape(repositoryOf(skill))} ↗</button></dd><dt>Type</dt><dd>${escape(skill.source)}</dd><dt>Deck</dt><dd>${decks.length ? decks.map((name) => `<button data-inspector-deck="${escape(name)}">${icon("layers")}${escape(name)}</button>`).join(", ") : '<span class="muted">Not in a deck</span>'}</dd></dl><button class="primary full open-skill" id="open-skill">${icon("file")}Open SKILL.md</button><button class="text full" id="add-deck">${icon("plus")}Add to deck</button>`;
  inspector
    .querySelectorAll("[data-projection]")
    .forEach(
      (button) =>
        (button.onclick = () =>
          changeProjection([skill.id], button.dataset.projection))
    );
  inspector.querySelector("#show-in-list").onclick = showInList;
  inspector.querySelector("#source-repo").onclick = () =>
    showDialog(
      "Skill source",
      `<p><span class="mono">${escape(repositoryOf(skill))}</span></p><p>This is a demo reference. No external repository is opened and no source files are read.</p><div class="dialog-actions"><button class="primary" data-close>Done</button></div>`
    );
  inspector.querySelector("#open-skill").onclick = () =>
    showDialog(
      "SKILL.md",
      `<p class="mono">${escape(skill.name)} / SKILL.md <span class="badge">Demo content</span></p><pre>${escape(skillMarkdown(skill))}</pre><div class="dialog-actions"><button class="primary" data-close>Close</button></div>`
    );
  inspector.querySelector("#add-deck").onclick = () => addToDeck([skill.name]);
  inspector.querySelectorAll("[data-inspector-deck]").forEach(
    (button) =>
      (button.onclick = () => {
        state.selectedDeck = button.dataset.inspectorDeck;
        state.projectsDemo ||= {};
        state.projectsDemo.pendingDeckId = button.dataset.inspectorDeck
          .toLowerCase()
          .replaceAll(" ", "-");
        navigate("decks");
      })
  );
};
const addToDeck = (names) =>
  showDialog(
    "Add to deck",
    `<p>Add ${names.length === 1 ? `<span class="mono">${escape(names[0])}</span>` : `${names.length} selected skills`} to a reusable deck.</p>${Object.entries(
      state.deckMembership
    )
      .map(
        ([name, members]) =>
          `<button class="choice" data-choose-deck="${escape(name)}"><span>${icon("layers")} ${escape(name)}</span><span class="muted">${members.length} skills +</span></button>`
      )
      .join("")}`,
    (modal) =>
      modal.querySelectorAll("[data-choose-deck]").forEach(
        (button) =>
          (button.onclick = () => {
            const name = button.dataset.chooseDeck;
            state.deckMembership[name] = [
              ...new Set([...state.deckMembership[name], ...names]),
            ];
            state.deckAdditions = state.deckAdditions || [];
            state.deckAdditions.push({ deck: name, skills: names });
            dialog.close();
            renderSidebar();
            renderInspector();
            notify(
              `Added ${names.length} skill${names.length === 1 ? "" : "s"} to ${name} · demo only`
            );
          })
      )
  );
const showInList = () => {
  const global = state.global;
  if (!filterSkills().some((skill) => skill.id === global.selectedId)) {
    global.query = "";
    global.filter = "all";
    global.source = "all";
    global.category = "all";
  }
  const index = filterSkills().findIndex(
    (skill) => skill.id === global.selectedId
  );
  global.limit = Math.max(30, Math.ceil((index + 1) / 30) * 30);
  renderGlobal();
  const row = pageRoot.querySelector(
    `[data-id="${CSS.escape(global.selectedId)}"]`
  );
  row?.scrollIntoView({ block: "center", behavior: "smooth" });
  row?.focus({ preventScroll: true });
};
const allFilteredChecked = (filtered, checked) =>
  filtered.length && filtered.every((skill) => checked.has(skill.id));
const globalHeading = (global, totals) =>
  `<div class="title-bar"><div class="row"><h1>Global skills</h1><span class="total">${totals.all}</span></div><div class="pills">${["all", "active", "off", "archive"].map((filter) => `<button class="pill ${global.filter === filter ? "selected" : ""}" data-filter="${filter}" aria-pressed="${global.filter === filter}">${filter[0].toUpperCase() + filter.slice(1)} <small>${totals[filter]}</small></button>`).join("")}<button class="text" id="filters" aria-label="Filter by source and category">${icon("sliders")}</button></div></div>`;
const selectionControls = (global, checked, visibleChecked) =>
  `<div class="selection-bar"><div class="row"><strong>${checked.size} selected</strong><span class="muted selection-visible">${visibleChecked} in view</span><button class="text" id="clear-selection">Clear</button>${global.source !== "all" || global.category !== "all" ? '<span class="badge">Filtered</span>' : ""}</div><div class="row actions"><select id="bulk" aria-label="Bulk actions"><option value="">Bulk actions</option><option value="active">Set Active</option><option value="off">Set Off</option><option value="archive">Archive</option><option value="deck">Add to deck</option></select><select id="hermes" aria-label="Hermes Agent"><option value="">Hermes Agent</option><option value="install">Install selected</option><option value="remove">Remove selected</option><option value="preview">Preview profile</option></select><select id="presets" aria-label="Presets"><option value="">Presets</option><option value="save">Save current selection</option>${global.presets.map((preset, index) => `<option value="${index}">${escape(preset.name)}</option>`).join("")}</select></div></div>`;
const listColumns = (global, filtered, checked) =>
  `<div class="skill-columns"><input type="checkbox" id="select-all" aria-label="Select all filtered skills" ${allFilteredChecked(filtered, checked) ? "checked" : ""}><button id="sort" aria-label="Sort skills ${global.ascending ? "descending" : "ascending"}">SKILL ${global.ascending ? "↑" : "↓"}</button><span class="source-column">SOURCE</span><span>PROJECTION</span></div>`;
const pendingChangesMarkup = (pending) =>
  pending
    ? `<div class="pending-bar"><span>${pending} pending projection change${pending === 1 ? "" : "s"}</span><div class="row"><button id="reset">Reset</button><button class="primary" id="sync">Sync demo</button></div></div>`
    : "";
const savedListScroll = () =>
  pageRoot.querySelector(".skill-scroll")?.scrollTop || 0;
const listMetrics = (scroll, filtered, limit) => {
  const rowHeight = pageRoot.querySelector(".skill-row")?.offsetHeight || 45;
  return {
    loaded: Math.min(limit, filtered.length),
    first: filtered.length
      ? Math.min(filtered.length, Math.floor(scroll.scrollTop / rowHeight) + 1)
      : 0,
    last: Math.min(
      filtered.length,
      Math.floor((scroll.scrollTop + scroll.clientHeight) / rowHeight)
    ),
  };
};
const showHermesProfile = (global) =>
  showDialog(
    "Hermes Agent · default profile",
    `<p>Demo profile only. No files are installed on your Mac.</p><pre>${escape(
      Object.entries(global.hermes)
        .filter(([, installed]) => installed)
        .map(([name]) => name)
        .join("\n") || "No demo skills installed yet."
    )}</pre><div class="dialog-actions"><button class="primary" data-close>Done</button></div>`
  );
const setHermesProfile = (checked, action) => {
  for (const id of checked) state.global.hermes[id] = action === "install";
  notify(
    `${checked.size} skills ${action === "install" ? "installed in" : "removed from"} the demo Hermes profile.`
  );
};
const rowFocusSelector = (active) => {
  const row = active?.closest(".skill-row");
  if (!row) return null;
  return `.skill-row[data-id="${CSS.escape(row.dataset.id)}"]${active.matches("input") ? " input" : ""}`;
};
const globalFocusSelector = () => {
  const active = document.activeElement;
  if (!pageRoot.contains(active)) return null;
  return rowFocusSelector(active) || (active.id && `#${CSS.escape(active.id)}`);
};
const restoreGlobalFocus = (selector) => {
  if (selector)
    pageRoot.querySelector(selector)?.focus({ preventScroll: true });
};
let observer;
const renderGlobal = (preserveScroll = false) => {
  observer?.disconnect();
  const focused = globalFocusSelector();
  const scrollTop = preserveScroll ? savedListScroll() : 0;
  const global = state.global;
  const totals = counts();
  const filtered = filterSkills();
  const checked = new Set(global.checked);
  const pending = Object.keys(global.pending).length;
  const visibleChecked = filtered.filter((skill) =>
    checked.has(skill.id)
  ).length;
  pageRoot.innerHTML = `<section class="global-center" aria-label="Global skills"><div class="search-bar"><div class="search-field">${icon("search")}<input id="skill-search" aria-label="Search skills, sources or categories" placeholder="Search skills, sources or categories" value="${escape(global.query)}"><kbd>⌘ K</kbd></div><button class="primary" id="add-skill">${icon("plus")}Add skill</button></div>${globalHeading(global, totals)}${selectionControls(global, checked, visibleChecked)}${listColumns(global, filtered, checked)}<div class="skill-scroll" tabindex="0" aria-label="Scrollable skills list"><div id="skill-rows"></div><div id="sentinel" style="height:1px"></div></div><footer class="list-footer"><span class="mono" id="visible-range"></span><span class="mini-progress"><span id="scroll-progress"></span></span><span id="loaded-count"></span><span class="spacer"></span><span id="scroll-hint">Scroll for more ↓</span></footer>${pendingChangesMarkup(pending)}</section><aside class="global-inspector" aria-label="Selected skill details"></aside>`;
  const scroll = pageRoot.querySelector(".skill-scroll");
  const updateFooter = () => {
    const { loaded, first, last } = listMetrics(scroll, filtered, global.limit);
    pageRoot.querySelector("#visible-range").textContent =
      `${first}–${Math.max(first, last)} / ${filtered.length}`;
    pageRoot.querySelector("#loaded-count").textContent = `${loaded} loaded`;
    pageRoot.querySelector("#scroll-progress").style.width =
      `${filtered.length ? (last / filtered.length) * 100 : 0}%`;
    pageRoot.querySelector("#scroll-hint").textContent =
      last >= filtered.length ? "End of list ✓" : "Scroll for more ↓";
  };
  const renderRows = () => {
    const focusedRow = rowFocusSelector(document.activeElement);
    pageRoot.querySelector("#skill-rows").innerHTML = filtered.length
      ? filtered
          .slice(0, global.limit)
          .map(
            (skill) =>
              `<div class="skill-row ${global.selectedId === skill.id ? "current" : ""}" data-id="${escape(skill.id)}" tabindex="0" role="button" aria-label="Inspect ${escape(skill.name)}" aria-pressed="${global.selectedId === skill.id}"><input type="checkbox" aria-label="Select ${escape(skill.name)}" ${checked.has(skill.id) ? "checked" : ""}><div style="min-width:0"><div class="skill-name">${escape(skill.name)}</div><div class="skill-description">${escape(skill.description)}</div></div><span class="skill-source">${escape(skill.source)}</span><span class="skill-status ${projectionOf(skill)}"><span class="status-dot"></span>${projectionOf(skill)[0].toUpperCase() + projectionOf(skill).slice(1)}${pendingProjection(skill) ? " ·" : ""}</span></div>`
          )
          .join("")
      : `<div class="empty"><h3>No matching skills</h3><p>Try a different search or clear your filters.</p><button id="clear-filters">Clear filters</button></div>`;
    pageRoot.querySelectorAll(".skill-row").forEach((row) => {
      const inspect = () => {
        global.selectedId = row.dataset.id;
        pageRoot.querySelectorAll(".skill-row").forEach((item) => {
          item.classList.toggle("current", item === row);
          item.setAttribute("aria-pressed", item === row ? "true" : "false");
        });
        renderInspector();
        if (matchMedia("(max-width: 760px)").matches) {
          const details = pageRoot.querySelector(".global-inspector");
          const heading = details.querySelector("h2");
          heading.setAttribute("tabindex", "-1");
          heading.focus({ preventScroll: true });
          details.scrollIntoView({
            block: "start",
            behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
              ? "auto"
              : "smooth",
          });
        }
      };
      row.onclick = (event) => {
        if (event.target.type !== "checkbox") inspect();
      };
      row.onkeydown = (event) => {
        if (
          event.target === row &&
          (event.key === "Enter" || event.key === " ")
        ) {
          event.preventDefault();
          inspect();
        }
      };
      row.querySelector("input").onchange = (event) => {
        if (event.target.checked) checked.add(row.dataset.id);
        else checked.delete(row.dataset.id);
        global.checked = [...checked];
        const oldTop = scroll.scrollTop;
        renderGlobal(true);
        pageRoot.querySelector(".skill-scroll").scrollTop = oldTop;
      };
    });
    pageRoot
      .querySelector("#clear-filters")
      ?.addEventListener("click", showInList);
    updateFooter();
    restoreGlobalFocus(focusedRow);
  };
  renderRows();
  scroll.scrollTop = scrollTop;
  updateFooter();
  scroll.onscroll = updateFooter;
  observer = new IntersectionObserver(
    (entries) => {
      if (entries[0].isIntersecting && global.limit < filtered.length) {
        global.limit += 30;
        renderRows();
      }
    },
    { root: scroll, rootMargin: "0px 0px 300px 0px" }
  );
  observer.observe(pageRoot.querySelector("#sentinel"));
  pageRoot.querySelector("#skill-search").oninput = (event) => {
    global.query = event.target.value;
    global.limit = 30;
    const cursor = event.target.selectionStart;
    renderGlobal();
    const input = pageRoot.querySelector("#skill-search");
    input.focus();
    input.setSelectionRange(cursor, cursor);
  };
  pageRoot.querySelectorAll("[data-filter]").forEach(
    (button) =>
      (button.onclick = () => {
        global.filter = button.dataset.filter;
        global.limit = 30;
        renderGlobal();
      })
  );
  pageRoot.querySelector("#clear-selection").onclick = () => {
    global.checked = [];
    renderGlobal(true);
  };
  pageRoot.querySelector("#select-all").indeterminate =
    visibleChecked > 0 && visibleChecked < filtered.length;
  pageRoot.querySelector("#select-all").disabled = !filtered.length;
  pageRoot.querySelector("#clear-selection").disabled = !checked.size;
  pageRoot.querySelector("#bulk").disabled = !checked.size;
  pageRoot.querySelector("#bulk").title =
    `Applies to all ${checked.size} selected skills, including those outside this view`;
  pageRoot.querySelector("#hermes").disabled = !checked.size;
  pageRoot.querySelector('#presets option[value="save"]').disabled =
    !checked.size;
  pageRoot.querySelector("#select-all").onchange = (event) => {
    for (const skill of filtered) {
      if (event.target.checked) checked.add(skill.id);
      else checked.delete(skill.id);
    }
    global.checked = [...checked];
    renderGlobal(true);
  };
  pageRoot.querySelector("#sort").onclick = () => {
    global.ascending = !global.ascending;
    renderGlobal();
  };
  pageRoot.querySelector("#bulk").onchange = (event) => {
    const action = event.target.value;
    if (!checked.size) {
      notify("Select one or more skills first.");
      event.target.value = "";
      return;
    }
    if (action === "deck")
      addToDeck(
        allSkills()
          .filter((skill) => checked.has(skill.id))
          .map((skill) => skill.name)
      );
    else if (action) changeProjection([...checked], action);
    event.target.value = "";
  };
  pageRoot.querySelector("#hermes").onchange = (event) => {
    const action = event.target.value;
    event.target.value = "";
    if (action === "preview") {
      showHermesProfile(global);
      return;
    }
    if (!checked.size) {
      notify("Select skills to change the demo Hermes profile.");
      return;
    }
    setHermesProfile(checked, action);
  };
  pageRoot.querySelector("#presets").onchange = (event) => {
    const value = event.target.value;
    event.target.value = "";
    if (value === "save") {
      if (!checked.size) {
        notify("Select skills before saving a preset.");
        return;
      }
      showDialog(
        "Save preset",
        '<form id="preset-form"><label>Preset name<input name="name" required maxlength="60" placeholder="My working set"></label><div class="dialog-actions"><button type="button" data-close>Cancel</button><button class="primary">Save preset</button></div></form>',
        (modal) =>
          (modal.querySelector("form").onsubmit = (event) => {
            event.preventDefault();
            global.presets.push({
              name:
                new FormData(event.target).get("name").trim() ||
                "My working set",
              ids: [...checked],
            });
            dialog.close();
            renderGlobal(true);
            notify("Preset saved in this demo.");
          })
      );
    } else if (value !== "") {
      global.checked = [...global.presets[Number(value)].ids];
      renderGlobal(true);
      notify("Preset selection restored.");
    }
  };
  pageRoot.querySelector("#filters").onclick = () =>
    showDialog(
      "Filter skills",
      `<div class="filter-grid"><label>Source<select id="source-filter">${["all", "Custom", "External", "Vendor"].map((source) => `<option ${global.source === source ? "selected" : ""} value="${source}">${source === "all" ? "All sources" : source}</option>`).join("")}</select></label><label>Category<select id="category-filter"><option value="all">All categories</option>${[
        ...new Set(allSkills().map((skill) => skill.category)),
      ]
        .sort()
        .map(
          (category) =>
            `<option ${global.category === category ? "selected" : ""}>${escape(category)}</option>`
        )
        .join(
          ""
        )}</select></label></div><div class="dialog-actions"><button id="reset-filters">Clear filters</button><button class="primary" id="apply-filters">Apply filters</button></div>`,
      (modal) => {
        modal.querySelector("#reset-filters").onclick = () => {
          global.source = "all";
          global.category = "all";
          dialog.close();
          renderGlobal();
        };
        modal.querySelector("#apply-filters").onclick = () => {
          global.source = modal.querySelector("#source-filter").value;
          global.category = modal.querySelector("#category-filter").value;
          global.limit = 30;
          dialog.close();
          renderGlobal();
        };
      }
    );
  pageRoot.querySelector("#add-skill").onclick = () =>
    showDialog(
      "Add a skill",
      `<p>Create a demo skill, or explore the External import flow.</p><form id="new-skill"><label>Skill name<input name="name" required pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="my-new-skill" maxlength="80"></label><label>Description<textarea name="description" rows="3" required maxlength="300" placeholder="What does this skill help you do?"></textarea></label><div class="dialog-actions"><button type="button" id="import-external">Import from External</button><button class="primary">Create demo skill</button></div><p id="form-error" role="alert"></p></form>`,
      (modal) => {
        modal.querySelector("#import-external").onclick = () => {
          dialog.close();
          navigate("external");
        };
        modal.querySelector("form").onsubmit = (event) => {
          event.preventDefault();
          const form = new FormData(event.target);
          const name = form.get("name").trim();
          if (allSkills().some((skill) => skill.name === name)) {
            modal.querySelector("#form-error").textContent =
              "A skill with this name already exists.";
            return;
          }
          state.skills.push({
            id: name,
            name,
            description: form.get("description").trim(),
            source: "Custom",
            projection: "off",
            category: "custom",
          });
          global.selectedId = name;
          dialog.close();
          renderSidebar();
          showInList();
          notify("Demo skill created. Your real catalog is unchanged.");
        };
      }
    );
  pageRoot.querySelector("#reset")?.addEventListener("click", () => {
    global.pending = {};
    renderGlobal(true);
    renderSidebar();
    notify("Pending changes discarded.");
  });
  pageRoot.querySelector("#sync")?.addEventListener("click", () => {
    for (const skill of [
      ...state.skills,
      ...state.promotedSkills,
      ...state.importedSkills,
    ]) {
      if (pendingProjection(skill)) skill.projection = projectionOf(skill);
    }
    global.pending = {};
    renderGlobal(true);
    renderSidebar();
    notify("Demo projection synced. No local files were changed.");
  });
  renderInspector();
  renderSidebar();
  restoreGlobalFocus(focused);
};

const clearGlobalFilters = () => {
  state.global.query = "";
  state.global.filter = "all";
  state.global.source = "all";
  state.global.category = "all";
};
const requestedSkillId = (name) =>
  allSkills().find((skill) => skill.name === name)?.id ||
  state.global.selectedId;
const applyExternalNavigation = () => {
  const requestedSkill = state.external?.requestedGlobalSkill;
  if (requestedSkill) {
    state.global.selectedId = requestedSkillId(requestedSkill);
    clearGlobalFilters();
    delete state.external.requestedGlobalSkill;
  }
  return requestedSkill;
};
const renderGlobalPage = () => {
  const requestedSkill = applyExternalNavigation();
  const promoted = state.draftPromotion;
  if (promoted) {
    state.global.selectedId = promoted.id || promoted.name;
    clearGlobalFilters();
    state.draftPromotion = null;
    renderGlobal();
    showInList();
  } else {
    renderGlobal();
    if (requestedSkill) showInList();
  }
};
const mountPreviewPage = (page) => {
  if (page === "global") renderGlobalPage();
  else if (modules[page])
    cleanup = modules[page](pageRoot, {
      state,
      navigate,
      notify,
      showDialog,
      escape,
      icon,
    });
  else
    pageRoot.innerHTML = `<section class="page-placeholder"><div class="eyebrow">Preview in progress</div><h1>${escape(page[0].toUpperCase() + page.slice(1))}</h1><p>This page is being integrated into the shared catalog preview.</p><button id="back-global">Explore Global skills</button></section>`;
};
const appHasFocus = () =>
  sidebar.contains(document.activeElement) ||
  pageRoot.contains(document.activeElement);
const focusPageHeading = () => {
  const heading = pageRoot.querySelector("h1");
  heading?.setAttribute("tabindex", "-1");
  heading?.focus({ preventScroll: true });
};
const restorePageFocus = (hadFocus) => {
  if (hadFocus && !appHasFocus()) focusPageHeading();
};
const updatePageLocation = (page) => {
  pageRoot
    .querySelector("#back-global")
    ?.addEventListener("click", () => navigate("global"));
  if (location.hash !== "#" + page) history.replaceState(null, "", "#" + page);
};
const navigate = (page) => {
  const hadFocus = appHasFocus();
  cleanup?.();
  cleanup = undefined;
  observer?.disconnect();
  currentPage = page;
  pageRoot.dataset.page = page;
  renderSidebar();
  mountPreviewPage(page);
  updatePageLocation(page);
  restorePageFocus(hadFocus);
};
const isSearchShortcut = (event) =>
  (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
const focusGlobalSearch = () =>
  pageRoot.querySelector("#skill-search")?.focus();
const handleGlobalSearchShortcut = (event) => {
  if (currentPage === "global" && !dialog.open && isSearchShortcut(event)) {
    event.preventDefault();
    focusGlobalSearch();
  }
};
const blurSearchOnEscape = (event) => {
  if (event.key === "Escape" && !dialog.open)
    pageRoot.querySelector("#skill-search")?.blur();
};
document.addEventListener("keydown", (event) => {
  handleGlobalSearchShortcut(event);
  blurSearchOnEscape(event);
});
window.addEventListener("hashchange", () =>
  navigate(location.hash.slice(1) || "global")
);
new MutationObserver(() => {
  if (currentPage !== "global") renderSidebar();
}).observe(pageRoot, { childList: true, subtree: true });
navigate(
  ["global", "external", "drafts", "projects", "decks"].includes(
    location.hash.slice(1)
  )
    ? location.hash.slice(1)
    : "global"
);
