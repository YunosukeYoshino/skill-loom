const SKILLS = {
  "code-review": [
    "Check a pull request for bugs and missing tests.",
    "mattpocock/skills",
  ],
  "diagnosing-bugs": [
    "Reproduce a failure and isolate its cause.",
    "mattpocock/skills",
  ],
  "domain-modeling": [
    "Define shared terms and domain boundaries.",
    "mattpocock/skills",
  ],
  tdd: ["Build behavior one failing test at a time.", "mattpocock/skills"],
  "codebase-design": [
    "Find simpler boundaries between modules.",
    "mattpocock/skills",
  ],
  grilling: ["Test a plan with focused questions.", "mattpocock/skills"],
  prototype: ["Explore an idea before committing to it.", "mattpocock/skills"],
  "frontend-design": [
    "Design clear, distinctive interfaces.",
    "anthropics/skills",
  ],
  "react-best-practices": [
    "Build fast, maintainable React components.",
    "vercel-labs/agent-skills",
  ],
  "web-design-guidelines": [
    "Check interfaces for usability and accessibility.",
    "vercel-labs/agent-skills",
  ],
  "accessibility-audit": ["Make interfaces work for everyone.", "my-skills"],
  "responsive-design": ["Adapt layouts to every screen size.", "my-skills"],
  "css-architecture": [
    "Keep styles consistent as a product grows.",
    "my-skills",
  ],
  "component-testing": ["Verify how components behave for users.", "my-skills"],
  "technical-writing": [
    "Write clear guides and product documentation.",
    "my-skills",
  ],
  "writing-for-agents": [
    "Write instructions that coding agents can follow.",
    "mattpocock/skills",
  ],
  unslop: ["Edit prose for clarity and a human voice.", "my-skills"],
  "release-notes": ["Explain what changed and why it matters.", "my-skills"],
};

const DECKS = [
  {
    id: "frontend",
    name: "Frontend",
    description: "Design interfaces, build components and check accessibility.",
    skills: [
      "frontend-design",
      "react-best-practices",
      "web-design-guidelines",
      "accessibility-audit",
      "responsive-design",
      "css-architecture",
      "component-testing",
      "prototype",
    ],
  },
  {
    id: "code-quality",
    name: "Code quality",
    description: "Review changes, diagnose bugs and write tests.",
    skills: [
      "code-review",
      "diagnosing-bugs",
      "domain-modeling",
      "tdd",
      "codebase-design",
      "grilling",
    ],
  },
  {
    id: "writing",
    name: "Writing",
    description: "Draft guides, edit prose and document releases.",
    skills: [
      "technical-writing",
      "writing-for-agents",
      "unslop",
      "release-notes",
    ],
  },
];

const escapeHtml = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]
  );
const icon = (name, size = 18) => {
  const paths = {
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    folder: '<path d="M3 6h7l2 3h9v12H3z"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    arrow: '<path d="M6 18 18 6M6 6h12v12"/>',
    layers: '<path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>',
    check: '<path d="m4 12 5 5L20 6"/>',
    close: '<path d="m5 5 14 14M19 5 5 19"/>',
    branch:
      '<circle cx="6" cy="4" r="2"/><circle cx="18" cy="4" r="2"/><circle cx="6" cy="20" r="2"/><path d="M6 6v12M18 6c0 7-12 3-12 9"/>',
  };
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${paths[name] || paths.layers}</svg>`;
};

const weave = () =>
  `<svg class="sd-weave" aria-hidden="true" viewBox="0 0 360 132"><rect width="360" height="132" rx="14" fill="#E6EFFF"/>${Array.from({ length: 32 }, (_, index) => `<path d="M0 ${18 + index * 3} C120 ${index * 3} 165 ${195 - index * 5} 360 ${25 + index * 1.8}" fill="none" stroke="${index % 4 === 0 ? "#113F92" : "#3476DF"}" stroke-width="1.3"/>`).join("")}</svg>`;

const STYLES = `
.sl-decks{--sd-ink:#18202e;--sd-muted:#59677b;--sd-blue:#135fce;--sd-line:#dde3eb;color:var(--sd-ink);font:15px/1.47 'Instrument Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;display:flex;width:100%;height:100%;min-height:650px;background:#f4f6f9;position:relative;-webkit-font-smoothing:antialiased}
.sl-decks *{box-sizing:border-box}.sl-decks button,.sl-decks input,.sl-decks select{font:inherit}.sl-decks button{cursor:pointer}.sl-decks button:disabled{cursor:default;opacity:.45}.sl-decks button:focus-visible,.sl-decks input:focus-visible,.sl-decks select:focus-visible{outline:2px solid var(--sd-blue);outline-offset:3px}.sl-decks svg{flex-shrink:0;vertical-align:middle}
.sl-decks .sd-main{min-width:0;flex:1;margin:12px 0;background:white;border:1px solid #dfe4eb;border-radius:16px;padding:0 24px 24px;overflow:auto}.sl-decks .sd-toolbar{height:76px;display:flex;align-items:center;gap:16px;justify-content:space-between;border-bottom:1px solid var(--sd-line)}.sl-decks .sd-search{display:flex;align-items:center;gap:10px;color:var(--sd-muted);min-width:0;flex:1}.sl-decks .sd-search input{border:0;background:none;width:180px;min-width:0;padding:8px 0;color:var(--sd-ink)}.sl-decks .sd-search input::placeholder{color:var(--sd-muted);opacity:1}.sl-decks kbd{font:11px 'IBM Plex Mono',monospace;border:1px solid var(--sd-line);border-radius:4px;padding:2px 6px;color:var(--sd-muted)}
.sl-decks .sd-button{background:white;border:1px solid var(--sd-line);border-radius:8px;height:36px;display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:0 14px;color:var(--sd-ink);font-size:14px;font-weight:600;white-space:nowrap}.sl-decks .sd-button:hover{background:#f7f9fc}.sl-decks .sd-title{height:80px;display:flex;align-items:center;gap:14px}.sl-decks h1{font:550 32px/1.2 'Fraunces',Georgia,serif;letter-spacing:-1px;margin:0}.sl-decks .sd-muted{color:var(--sd-muted)}.sl-decks .sd-project{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:18px;border:1px solid var(--sd-line);border-radius:12px;background:#f7f9fc;min-height:83px}.sl-decks .sd-project-name{display:flex;align-items:center;gap:14px;min-width:0}.sl-decks .sd-folder{width:44px;height:44px;border-radius:10px;background:#e6efff;display:grid;place-items:center;color:var(--sd-blue);flex-shrink:0}.sl-decks .sd-mono{font-family:'IBM Plex Mono','SFMono-Regular',Consolas,monospace}.sl-decks .sd-picker{appearance:none;background:transparent;border:0;padding:0;color:var(--sd-ink);font:500 18px/26px 'IBM Plex Mono',monospace;max-width:250px;cursor:pointer}.sl-decks .sd-path{font:13px/20px 'IBM Plex Mono',monospace;color:var(--sd-muted)}.sl-decks .sd-tabs{height:75px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--sd-line);gap:10px}.sl-decks .sd-tab-group{display:flex;gap:24px}.sl-decks .sd-tab{padding:10px 0 9px;background:none;border:0;border-bottom:2px solid transparent;color:var(--sd-muted);font-weight:500}.sl-decks .sd-tab[aria-selected=true]{color:var(--sd-blue);font-weight:650;border-bottom-color:var(--sd-blue)}
.sl-decks .sd-label{font:10px/16px 'IBM Plex Mono',monospace;letter-spacing:1.4px;text-transform:uppercase;color:#465367}.sl-decks .sd-section-heading{height:54px;display:flex;justify-content:space-between;align-items:center;gap:10px}.sl-decks .sd-section-heading>span:last-child:not(:first-child){font-size:14px}.sl-decks .sd-deck{border:0;width:100%;background:none;display:flex;align-items:center;gap:18px;height:70px;padding:10px 16px;text-align:left;border-radius:12px;color:var(--sd-ink)}.sl-decks .sd-deck:hover{background:#f7f9fc}.sl-decks .sd-deck[aria-pressed=true]{background:#e6efff}.sl-decks .sd-deck-symbol{width:44px;height:44px;background:#f4f6f9;border-radius:10px;display:grid;place-items:center;color:var(--sd-muted);flex-shrink:0}.sl-decks .sd-deck[aria-pressed=true] .sd-deck-symbol{background:white;color:var(--sd-blue)}.sl-decks .sd-deck-copy{flex:1;min-width:0}.sl-decks .sd-deck-name{display:block;font:500 15px/22px 'IBM Plex Mono',monospace}.sl-decks .sd-deck[aria-pressed=true] .sd-deck-name{color:#174f9c}.sl-decks .sd-description{display:block;font-size:14px;line-height:21px;color:var(--sd-muted);margin-top:3px}.sl-decks .sd-deck-count{font:12px 'IBM Plex Mono',monospace;margin-left:10px}.sl-decks .sd-radio{border:1px solid #a7b1bf;border-radius:50%;width:16px;height:16px}.sl-decks .sd-selected-icon{color:var(--sd-blue);width:18px;height:18px}
.sl-decks .sd-compact-row{height:36px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--sd-line);padding:0 16px;font-size:14px}.sl-decks .sd-status{font-size:14px;color:var(--sd-muted);flex-shrink:0}.sl-decks .sd-blue{color:var(--sd-blue);font-weight:600}.sl-decks .sd-skill{min-height:69px;display:flex;align-items:center;gap:16px;padding:12px 16px;border-bottom:1px solid var(--sd-line);position:relative}.sl-decks label.sd-skill{cursor:pointer}.sl-decks .sd-skill.is-selected{background:#e6efff;border-bottom-color:white;border-radius:12px}.sl-decks .sd-skill input{width:18px;height:18px;accent-color:var(--sd-blue);margin:0;flex-shrink:0;cursor:pointer}.sl-decks .sd-skill-copy{flex:1;min-width:0}.sl-decks .sd-skill-name{font:500 15px/22px 'IBM Plex Mono',monospace;overflow-wrap:anywhere}.sl-decks .is-selected .sd-skill-name{color:#174f9c}.sl-decks .sd-note{font:11px/18px 'IBM Plex Mono',monospace;color:var(--sd-muted);padding-top:20px}.sl-decks .sd-empty{text-align:center;padding:32px 16px;color:var(--sd-muted)}
.sl-decks .sd-inspector{width:418px;flex-shrink:0;padding:0 28px 28px;overflow:auto}.sl-decks .sd-inspector-top{height:88px;display:flex;align-items:center;justify-content:space-between}.sl-decks .sd-icon-button{background:none;border:0;padding:4px;color:var(--sd-muted);display:inline-flex;align-items:center;justify-content:center;border-radius:5px}.sl-decks .sd-icon-button:hover{background:#e6ebf3;color:var(--sd-ink)}.sl-decks .sd-weave{display:block;width:100%;height:132px}.sl-decks .sd-summary{padding:24px 0;display:flex;flex-direction:column;gap:10px}.sl-decks h2{font:500 24px/34px 'IBM Plex Mono',monospace;letter-spacing:-.7px;margin:0;overflow-wrap:anywhere}.sl-decks p{margin:0}.sl-decks .sd-summary p{color:var(--sd-muted);line-height:24px}.sl-decks .sd-inspector-section{border-top:1px solid var(--sd-line);padding:22px 0;display:flex;flex-direction:column;gap:16px}.sl-decks .sd-metric{display:flex;align-items:center;justify-content:space-between;gap:16px;font-size:14px}.sl-decks .sd-metric>span:first-child{color:var(--sd-muted)}.sl-decks .sd-metric>span:last-child{font:13px 'IBM Plex Mono',monospace}.sl-decks .sd-destination{display:flex;align-items:center;gap:10px;font:14px 'IBM Plex Mono',monospace}.sl-decks .sd-destination svg{color:var(--sd-muted)}.sl-decks .sd-primary{height:44px;display:flex;align-items:center;justify-content:center;gap:7px;border:0;border-radius:8px;background:var(--sd-ink);color:white;font-weight:600;font-size:15px;width:100%}.sl-decks .sd-primary:hover{background:#2c3a50}.sl-decks .sd-copy-list{display:flex;flex-direction:column;gap:0;margin:-5px 0 -7px}.sl-decks .sd-copy-row{height:36px;display:flex;align-items:center;gap:10px;font:14px 'IBM Plex Mono',monospace}.sl-decks .sd-copy-row>svg{color:var(--sd-blue)}.sl-decks .sd-copy-row>span{flex:1;overflow-wrap:anywhere}.sl-decks .sd-commit-note{display:flex;gap:10px;padding-top:16px;color:var(--sd-muted);font-size:14px;line-height:21px}.sl-decks .sd-commit-note svg{margin-top:1px}.sl-decks .sd-show-inspector{margin-left:8px}.sl-decks .sd-footer-link{margin-top:14px;width:100%}
.sl-decks .sd-modal-backdrop{position:absolute;inset:0;z-index:20;background:#18202e48;display:grid;place-items:center;padding:24px}.sl-decks .sd-dialog{background:white;border:1px solid var(--sd-line);border-radius:16px;box-shadow:0 16px 64px #18202e25;padding:28px;width:480px;max-width:100%}.sl-decks .sd-dialog-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:18px;gap:12px}.sl-decks .sd-dialog h2{font-family:'Instrument Sans',sans-serif;font-size:22px;letter-spacing:-.4px}.sl-decks .sd-dialog label{display:block;font-size:14px;margin-bottom:8px}.sl-decks .sd-dialog input{width:100%;padding:10px 12px;border:1px solid var(--sd-line);border-radius:8px;margin-bottom:18px;color:var(--sd-ink)}.sl-decks .sd-dialog p{color:var(--sd-muted);margin-bottom:16px}.sl-decks .sd-dialog code{display:block;background:#f4f6f9;border-radius:8px;padding:12px;overflow-wrap:anywhere;font-size:13px;margin-bottom:20px}.sl-decks .sd-dialog-actions{display:flex;justify-content:flex-end;gap:10px}.sl-decks .sd-dialog-actions .sd-primary{width:auto;padding:0 18px;height:36px}
@media(max-width:1080px){.sl-decks .sd-inspector{width:340px;padding-inline:22px}.sl-decks .sd-main{padding-inline:20px}.sl-decks .sd-deck{gap:12px}.sl-decks .sd-search input{width:165px}.sl-decks kbd{display:none}.sl-decks .sd-status{font-size:12px}.sl-decks .sd-picker{max-width:180px}}
@media(max-width:850px){.sl-decks{height:auto;min-height:100%;flex-direction:column}.sl-decks .sd-main{margin:12px;overflow:visible;flex:auto}.sl-decks .sd-inspector{width:auto;padding:0 36px 30px;overflow:visible}.sl-decks .sd-inspector-top{height:60px}.sl-decks .sd-weave{max-height:132px}.sl-decks .sd-search input{width:100%}.sl-decks .sd-toolbar .sd-button{padding:0 10px}.sl-decks .sd-deck{height:auto;min-height:80px}.sl-decks .sd-skill{flex-wrap:wrap}.sl-decks .sd-status{margin-left:auto}.sl-decks .sd-picker{max-width:190px}.sl-decks .sd-project>.sd-button{font-size:0;padding:0;width:36px;flex-shrink:0}.sl-decks .sd-project>.sd-button svg{width:18px}.sl-decks .sd-modal-backdrop{position:fixed}.sl-decks .sd-description{font-size:13px}.sl-decks .sd-main{padding-inline:16px}.sl-decks .sd-tab-group{gap:18px}.sl-decks .sd-tabs>.sd-button{padding-inline:9px;font-size:12px}.sl-decks .sd-search{gap:7px}.sl-decks .sd-search input{font-size:13px}.sl-decks .sd-toolbar{gap:8px}}
`;

const initializeProjects = (state) => {
  state.projectsDemo ||= {};
  const projects = state.projectsDemo;
  projects.projects ||= [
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
      skillIds: [
        "audit-readme",
        "skill-creator",
        "technical-writing",
        "unslop",
      ],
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
  projects.selectedProjectId ||= "skill-loom";
  return projects;
};

const initializeSkillCatalog = (projects) => {
  projects.skillCatalog ||= {};
  for (const [id, [description, source]] of Object.entries(SKILLS))
    projects.skillCatalog[id] ||= { id, name: id, description, source };
};

const sharedGlobalSkills = (state) => [
  ...(state.skills || []),
  ...(state.promotedSkills || []),
  ...(state.importedSkills || []),
];

const importGlobalSkills = (projects, skills) => {
  for (const skill of skills) {
    const id = skill.id || skill.name;
    if (!Object.hasOwn(projects.skillCatalog, id))
      projects.skillCatalog[id] = skill;
  }
};

const consumePendingDeck = (projects, flow, availableDecks) => {
  if (projects.pendingDeckId) {
    flow.selectedDeckId = availableDecks.some(
      (deck) => deck.id === projects.pendingDeckId
    )
      ? projects.pendingDeckId
      : "code-quality";
    flow.phase = "choose";
    flow.inspectorOpen = true;
    delete projects.pendingDeckId;
  }
};

const syncProjectFlow = (projects, flow) => {
  if (flow.projectId === projects.selectedProjectId) return;
  flow.projectId = projects.selectedProjectId;
  flow.phase = "choose";
  flow.selectedSkillIds = [];
  flow.addedSkillIds = [];
  flow.addedDeckName = "";
  flow.skippedCount = 0;
  flow.inspectorOpen = true;
};

const FOCUS_CONTROLS =
  "input[data-search], input[data-skill], select[data-project], button[data-action]";

const controlKey = (element) =>
  JSON.stringify(
    ["data-search", "data-skill", "data-project", "data-action", "data-id"].map(
      (attribute) => element.getAttribute(attribute)
    )
  );

export default function mount(root, ctx) {
  ctx.state ||= {};
  const state = ctx.state;
  const availableDecks = DECKS.map((deck) => ({
    ...deck,
    skills: [...(state.deckMembership?.[deck.name] || deck.skills)],
  }));
  const projects = initializeProjects(state);
  initializeSkillCatalog(projects);
  importGlobalSkills(projects, sharedGlobalSkills(state));
  state.decksDemo ||= {
    phase: "choose",
    selectedDeckId: "code-quality",
    selectedSkillIds: [],
    addedSkillIds: [],
    addedDeckName: "",
    inspectorOpen: true,
  };
  const flow = state.decksDemo;
  syncProjectFlow(projects, flow);
  consumePendingDeck(projects, flow, availableDecks);
  let query = "";
  let modal = null;
  let modalTrigger = null;
  let disposed = false;
  const selectedProject = () =>
    projects.projects.find(
      (project) => project.id === projects.selectedProjectId
    ) || projects.projects[0];
  const selectedDeck = () =>
    availableDecks.find((deck) => deck.id === flow.selectedDeckId) ||
    availableDecks[1];
  const newSkillIds = () =>
    selectedDeck().skills.filter(
      (id) => !selectedProject().skillIds.includes(id)
    );
  const selectedNewSkillIds = () =>
    flow.selectedSkillIds.filter((id) => newSkillIds().includes(id));
  const skillInfo = (id) =>
    projects.skillCatalog[id] || {
      id,
      name: id,
      description: "",
      source: "Demo catalog",
    };
  const matches = (text) => text.toLowerCase().includes(query.toLowerCase());
  const navigate = (page) => {
    if (typeof ctx.navigate === "function") ctx.navigate(page);
  };
  const metric = (name, value) =>
    `<div class="sd-metric"><span>${escapeHtml(name)}</span><span>${escapeHtml(value)}</span></div>`;

  const compactSkillRow = (skill, existing) =>
    `<div class="sd-compact-row"><span class="sd-mono">${escapeHtml(skill.name)}</span><span class="sd-status ${existing ? "" : "sd-blue"}">${existing ? "In project" : "New"}</span></div>`;

  const reviewSkillStatus = (existing, selected) =>
    existing ? "Already in project" : selected ? "Selected" : "Not selected";

  const skillStatus = (id, mode, existing, selected) =>
    mode === "review"
      ? reviewSkillStatus(existing, selected)
      : flow.addedSkillIds.includes(id)
        ? "Just added"
        : "In project";

  const skillCheckbox = (id, skill, selectable, selected) => {
    if (!selectable) return "";
    return `<input data-skill="${escapeHtml(id)}" type="checkbox" ${selected ? "checked" : ""} aria-label="Select ${escapeHtml(skill.name)}">`;
  };

  const skillStatusClass = (selected, status) =>
    selected || status === "Just added" ? "sd-blue" : "";

  const fullSkillRow = (id, skill, selectable, selected, status) => {
    const tag = selectable ? "label" : "div";
    return `<${tag} class="sd-skill ${selected ? "is-selected" : ""}">${skillCheckbox(id, skill, selectable, selected)}<span class="sd-skill-copy"><span class="sd-skill-name">${escapeHtml(skill.name)}</span><span class="sd-description">${escapeHtml(skill.description)}</span></span><span class="sd-status ${skillStatusClass(selected, status)}">${status}</span></${tag}>`;
  };

  const skillRow = (id, mode) => {
    const skill = skillInfo(id);
    const existing = selectedProject().skillIds.includes(id);
    if (mode === "compact") return compactSkillRow(skill, existing);
    const selectable = mode === "review" && !existing;
    const selected = selectable && flow.selectedSkillIds.includes(id);
    const status = skillStatus(id, mode, existing, selected);
    return fullSkillRow(id, skill, selectable, selected, status);
  };

  const chooseContent = () => {
    const deck = selectedDeck();
    const decks = availableDecks.filter((item) =>
      matches(`${item.name} ${item.description} ${item.skills.join(" ")}`)
    );
    const skills = deck.skills.filter((id) =>
      matches(`${id} ${skillInfo(id).description}`)
    );
    return `<div class="sd-section-heading"><span class="sd-label">Choose a deck / ${String(DECKS.length).padStart(2, "0")}</span><span>Skills</span></div><div aria-label="Choose a deck">${decks.map((item) => `<button class="sd-deck" data-action="select-deck" data-id="${item.id}" aria-pressed="${item.id === deck.id}"><span class="sd-deck-symbol">${icon("layers", 22)}</span><span class="sd-deck-copy"><span class="sd-deck-name">${item.name}</span><span class="sd-description">${item.description}</span></span><span class="sd-deck-count">${item.skills.length}</span>${item.id === deck.id ? `<span class="sd-selected-icon">${icon("check")}</span>` : '<span class="sd-radio"></span>'}</button>`).join("") || '<p class="sd-empty">No decks match your search.</p>'}</div><div class="sd-section-heading"><span class="sd-label">${deck.name} / ${String(deck.skills.length).padStart(2, "0")} skills</span></div>${skills.map((id) => skillRow(id, "compact")).join("") || '<p class="sd-empty">No skills match your search.</p>'}`;
  };

  const reviewContent = () =>
    `<div class="sd-section-heading"><span class="sd-label">${selectedDeck().name} / ${String(selectedDeck().skills.length).padStart(2, "0")} skills</span><span>${selectedNewSkillIds().length} selected</span></div>${
      selectedDeck()
        .skills.filter((id) => matches(`${id} ${skillInfo(id).description}`))
        .map((id) => skillRow(id, "review"))
        .join("") || '<p class="sd-empty">No skills match your search.</p>'
    }<p class="sd-note">Changing this selection won’t edit the deck.</p>`;

  const projectContent = () => {
    const project = selectedProject();
    const ids = [
      ...flow.addedSkillIds.filter((id) => project.skillIds.includes(id)),
      ...project.skillIds.filter((id) => !flow.addedSkillIds.includes(id)),
    ];
    return `<div class="sd-section-heading"><span class="sd-label">Project skills / ${String(project.skillIds.length).padStart(2, "0")}</span><span>Recently added</span></div>${
      ids
        .filter((id) => matches(`${id} ${skillInfo(id).description}`))
        .map((id) => skillRow(id, "project"))
        .join("") ||
      '<p class="sd-empty">No project skills match your search.</p>'
    }`;
  };

  const projectSummary = () =>
    flow.addedSkillIds.length
      ? `Added ${flow.addedSkillIds.length} skills from ${flow.addedDeckName}. The ${flow.skippedCount || 0} skills already in this project were left untouched.`
      : "Skills in this project stay separate from your global projection.";

  const inspectorSummary = (choosing, reviewing, project, existingCount) => {
    if (choosing)
      return `Only new skills will be added to ${project.name}. Existing files stay unchanged.`;
    if (reviewing)
      return `Only the selected skills will be copied. The ${existingCount} already in this project will be skipped.`;
    return projectSummary();
  };

  const inspectorLabel = (choosing, reviewing) =>
    choosing
      ? "Deck preview"
      : reviewing
        ? "Project changes"
        : projectResultLabel();

  const projectResultLabel = () =>
    flow.addedSkillIds.length ? "Project updated" : "Project skills";

  const inspectorListLabel = (reviewing) =>
    reviewing
      ? "Add to project"
      : flow.addedSkillIds.length
        ? "Added to project"
        : "Recent additions";

  const inspectorCopyRow = (id, reviewing) =>
    `<div class="sd-copy-row">${icon("check")}<span>${escapeHtml(skillInfo(id).name)}</span>${reviewing ? `<button class="sd-icon-button" data-action="remove-skill" data-id="${escapeHtml(id)}" aria-label="Remove ${escapeHtml(id)}">${icon("close", 16)}</button>` : ""}</div>`;

  const inspectorImpact = (
    choosing,
    reviewing,
    project,
    missing,
    existingCount,
    list
  ) => {
    if (choosing)
      return `<section class="sd-inspector-section"><span class="sd-label">Project impact</span>${metric("New skills", missing.length)}${metric("Already in project", existingCount)}${metric("Project skills", `${project.skillIds.length} → ${project.skillIds.length + missing.length}`)}</section>`;
    return `<section class="sd-inspector-section"><span class="sd-label">${inspectorListLabel(reviewing)} / ${String(list.length).padStart(2, "0")}</span><div class="sd-copy-list">${list.map((id) => inspectorCopyRow(id, reviewing)).join("") || '<p class="sd-muted">No skills selected.</p>'}</div></section>`;
  };

  const inspectorDestination = (choosing, reviewing, project, adding) =>
    `<section class="sd-inspector-section"><span class="sd-label">Destination</span><div class="sd-destination">${icon("folder")}<span>.agents/skills/</span></div>${choosing ? "" : metric("Project skills", reviewing ? `${project.skillIds.length} → ${project.skillIds.length + adding.length}` : project.skillIds.length)}${metric("Global projection", "Unchanged")}</section>`;

  const reviewDeckButton = (missing) =>
    `<button class="sd-primary" data-action="review" ${missing.length ? "" : "disabled"}>${missing.length ? `Review ${missing.length} new skills` : "All skills already in project"}</button>`;

  const applyDeckButton = (adding) =>
    `<button class="sd-primary" data-action="apply" ${adding.length ? "" : "disabled"}>${icon("plus", 16)} Add ${adding.length} ${adding.length === 1 ? "skill" : "skills"} to project</button>`;

  const inspectorAction = (choosing, reviewing, missing, adding) => {
    if (choosing) return reviewDeckButton(missing);
    if (reviewing) return applyDeckButton(adding);
    return `<button class="sd-primary" data-action="open-folder">${icon("arrow", 16)} Open project folder</button>`;
  };

  const inspectorCommitNote = (reviewing) =>
    reviewing || flow.addedSkillIds.length
      ? `<p class="sd-commit-note">${icon("branch", 20)}<span>Commit the new files to share these skills with collaborators.</span></p>`
      : "";

  const inspectorFooter = (choosing, reviewing) =>
    `${choosing ? "" : inspectorCommitNote(reviewing)}${!choosing && !reviewing ? '<button class="sd-button sd-footer-link" data-action="view-project">View in Projects</button>' : ""}`;

  const inspector = () => {
    const project = selectedProject();
    const deck = selectedDeck();
    const choosing = flow.phase === "choose";
    const reviewing = flow.phase === "review";
    const adding = selectedNewSkillIds();
    const missing = newSkillIds();
    const existingCount = deck.skills.length - missing.length;
    const list = reviewing ? adding : flow.addedSkillIds;
    const summary = inspectorSummary(
      choosing,
      reviewing,
      project,
      existingCount
    );
    const label = inspectorLabel(choosing, reviewing);
    return `<aside class="sd-inspector" aria-label="${label}"><div class="sd-inspector-top"><span class="sd-label">${label}</span><button class="sd-icon-button" data-action="close-inspector" aria-label="Close inspector">${icon("close")}</button></div>${weave()}<div class="sd-summary"><h2>${escapeHtml(choosing ? deck.name : project.name)}</h2><p>${escapeHtml(summary)}</p></div>${inspectorImpact(choosing, reviewing, project, missing, existingCount, list)}${inspectorDestination(choosing, reviewing, project, adding)}${inspectorAction(choosing, reviewing, missing, adding)}${inspectorFooter(choosing, reviewing)}</aside>`;
  };

  const dialog = () =>
    !modal
      ? ""
      : `<div class="sd-modal-backdrop" data-action="dismiss-backdrop"><section class="sd-dialog" role="dialog" aria-modal="true" aria-labelledby="sd-dialog-title"><div class="sd-dialog-head"><h2 id="sd-dialog-title">${modal === "add-project" ? "Add a demo project" : "Project folder"}</h2><button class="sd-icon-button" data-action="close-modal" aria-label="Close dialog">${icon("close")}</button></div>${modal === "add-project" ? '<form data-form="add-project"><label for="sd-project-name">Project name</label><input id="sd-project-name" name="name" placeholder="my-project" required maxlength="60" autocomplete="off"><p>This adds a project to the preview only.</p><div class="sd-dialog-actions"><button type="button" class="sd-button" data-action="close-modal">Cancel</button><button class="sd-primary" type="submit">Add project</button></div></form>' : `<p>This is a standalone preview. No folders or files are opened or changed.</p><code>${escapeHtml(selectedProject().path)}/.agents/skills/</code><div class="sd-dialog-actions"><button class="sd-button" data-action="close-modal">Close</button><button class="sd-primary" data-action="view-project">View in Projects</button></div>`}</section></div>`;

  const matchingControls = (key) =>
    [...root.querySelectorAll(FOCUS_CONTROLS)].filter(
      (element) => controlKey(element) === key
    );

  const rememberControl = (element) => {
    if (!root.contains(element)) return null;
    if (!element.matches(FOCUS_CONTROLS)) return null;
    const key = controlKey(element);
    return { key, index: matchingControls(key).indexOf(element) };
  };

  const captureFocus = () => {
    const active = root.ownerDocument.activeElement;
    const searchFocused = root.querySelector("[data-search]") === active;
    const cursor = root.querySelector("[data-search]")?.selectionStart;
    return { control: rememberControl(active), searchFocused, cursor };
  };

  const restoreSearchFocus = ({ searchFocused, cursor }) => {
    if (searchFocused) {
      const input = root.querySelector("[data-search]");
      input.focus();
      input.setSelectionRange?.(cursor, cursor);
    }
  };

  const focusControl = (control) => {
    if (!control) return false;
    const element = matchingControls(control.key)[control.index];
    if (!element || element.disabled) return false;
    element.focus();
    return true;
  };

  const fallbackFocusSelectors = () => {
    if (modal) return [".sd-dialog input", ".sd-dialog button"];
    if (flow.phase === "review")
      return ["input[data-skill]", '[data-action="change-deck"]'];
    return [
      '[data-action="show-inspector"]',
      '[data-action="view-project"]',
      '[data-action="review"]:not(:disabled)',
      "[data-project]",
    ];
  };

  const focusFallback = () => {
    const element = fallbackFocusSelectors()
      .map((selector) => root.querySelector(selector))
      .find(Boolean);
    element?.focus();
  };

  const restoreControlFocus = ({ control }) => {
    if (!control) return;
    if (!focusControl(control)) focusFallback();
  };

  const projectHeader = () =>
    `<header class="sd-toolbar"><label class="sd-search">${icon("search")}<input data-search type="search" aria-label="Search projects and skills" placeholder="Search projects and skills" value="${escapeHtml(query)}"><kbd>⌘ K</kbd></label><button class="sd-button" data-action="add-project">${icon("plus", 16)} Add project</button></header><div class="sd-title"><h1>Projects</h1><span class="sd-muted">${projects.projects.length}</span>${flow.inspectorOpen ? "" : '<button class="sd-button sd-show-inspector" data-action="show-inspector">Show preview</button>'}</div>`;

  const projectPicker = (project) =>
    `<section class="sd-project"><div class="sd-project-name"><span class="sd-folder">${icon("folder", 26)}</span><div><div style="display:flex;gap:8px;align-items:center"><select class="sd-picker" aria-label="Project" data-project>${projects.projects.map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === project.id ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("")}</select>${icon("chevron", 16)}</div><div class="sd-path">${escapeHtml(project.path)}</div></div></div><button class="sd-button" data-action="open-folder">${icon("arrow", 16)} Open folder</button></section>`;

  const deckNavigationLabel = (choosing, inProject) =>
    choosing ? "Browse all skills" : inProject ? "Use a deck" : "Change deck";

  const deckNavigation = (inProject) => {
    const choosing = flow.phase === "choose";
    return `<button class="sd-button" data-action="${choosing ? "browse-all" : "change-deck"}">${choosing ? "" : icon("layers", 17)}${deckNavigationLabel(choosing, inProject)}</button>`;
  };

  const projectTabs = (project, inProject) =>
    `<nav class="sd-tabs" aria-label="Project skill views"><div class="sd-tab-group" role="tablist"><button class="sd-tab" role="tab" aria-selected="${inProject}" data-action="project-tab">In project ${project.skillIds.length}</button><button class="sd-tab" role="tab" aria-selected="${!inProject}" data-action="add-tab">Add skills</button></div>${deckNavigation(inProject)}</nav>`;

  const skillContent = (inProject) => {
    if (inProject)
      return { label: "Project skills", content: projectContent() };
    if (flow.phase === "review")
      return { label: "Review deck skills", content: reviewContent() };
    return { label: "Choose a deck", content: chooseContent() };
  };

  const render = () => {
    if (disposed) return;
    const focus = captureFocus();
    const project = selectedProject();
    project.skillIds ||= [];
    const inProject = flow.phase === "project";
    const content = skillContent(inProject);
    root.innerHTML = `<style>${STYLES}</style><div class="sl-decks"><main class="sd-main">${projectHeader()}${projectPicker(project)}${projectTabs(project, inProject)}<section aria-label="${content.label}">${content.content}</section></main>${flow.inspectorOpen ? inspector() : ""}${dialog()}</div>`;
    restoreSearchFocus(focus);
    restoreControlFocus(focus);
  };

  const openModal = (name, trigger) => {
    modalTrigger = rememberControl(trigger);
    modal = name;
    render();
    root.querySelector(".sd-dialog input, .sd-dialog button")?.focus();
  };

  const closeModal = () => {
    const trigger = modalTrigger;
    modal = null;
    modalTrigger = null;
    render();
    if (!focusControl(trigger)) focusFallback();
  };

  const selectDeck = (button) => {
    flow.selectedDeckId = button.dataset.id;
    flow.selectedSkillIds = [];
    flow.inspectorOpen = true;
  };

  const reviewDeck = () => {
    flow.phase = "review";
    flow.selectedSkillIds = newSkillIds();
    flow.inspectorOpen = true;
    query = "";
  };

  const chooseDeck = () => {
    flow.phase = "choose";
    flow.inspectorOpen = true;
    query = "";
  };

  const showProjectSkills = () => {
    flow.phase = "project";
    query = "";
  };

  const removeSkill = (button) => {
    flow.selectedSkillIds = flow.selectedSkillIds.filter(
      (id) => id !== button.dataset.id
    );
  };

  const viewProject = () => {
    projects.view = "in-project";
    modal = null;
    return navigate("projects");
  };

  const applySkills = () => {
    const adding = selectedNewSkillIds();
    if (!adding.length) return;
    const project = selectedProject();
    flow.skippedCount = selectedDeck().skills.filter((id) =>
      project.skillIds.includes(id)
    ).length;
    project.skillIds = [...new Set([...project.skillIds, ...adding])];
    flow.addedSkillIds = [...adding];
    flow.addedDeckName = selectedDeck().name;
    flow.phase = "project";
    projects.view = "in-project";
    projects.pendingSkillIds = [];
    projects.recentlyAddedSkillIds = [...adding];
    flow.selectedSkillIds = [];
    query = "";
    render();
  };

  const immediateActions = new Map([
    ["add-project", (button) => openModal("add-project", button)],
    ["open-folder", (button) => openModal("folder", button)],
    ["close-modal", closeModal],
    ["dismiss-backdrop", closeModal],
    ["browse-all", () => navigate("global")],
    ["view-project", viewProject],
    ["apply", applySkills],
  ]);

  const updateActions = new Map([
    ["select-deck", selectDeck],
    ["review", reviewDeck],
    ["change-deck", chooseDeck],
    ["add-tab", chooseDeck],
    ["project-tab", showProjectSkills],
    [
      "close-inspector",
      () => {
        flow.inspectorOpen = false;
      },
    ],
    [
      "show-inspector",
      () => {
        flow.inspectorOpen = true;
      },
    ],
    ["remove-skill", removeSkill],
  ]);

  const dispatchAction = (button) => {
    const immediate = immediateActions.get(button.dataset.action);
    if (immediate) return immediate(button);
    updateActions.get(button.dataset.action)?.(button);
    render();
  };

  const actionButton = (event) => {
    const button = event.target.closest("[data-action]");
    if (!button || !root.contains(button)) return;
    return button;
  };

  const isBackdropChild = (event, button) =>
    button.dataset.action === "dismiss-backdrop" && event.target !== button;

  const onClick = (event) => {
    const button = actionButton(event);
    if (!button) return;
    if (isBackdropChild(event, button)) return;
    return dispatchAction(button);
  };

  const onChange = (event) => {
    if (event.target.matches("[data-skill]")) {
      const id = event.target.dataset.skill;
      flow.selectedSkillIds = event.target.checked
        ? [...new Set([...flow.selectedSkillIds, id])]
        : flow.selectedSkillIds.filter((selectedId) => selectedId !== id);
      render();
    }
    if (event.target.matches("[data-project]")) {
      projects.selectedProjectId = event.target.value;
      syncProjectFlow(projects, flow);
      render();
    }
  };
  const onInput = (event) => {
    if (event.target.matches("[data-search]")) {
      query = event.target.value;
      render();
    }
  };
  const addDemoProject = (name) => {
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-|-$/g, "") || "project";
    let id = slug;
    let suffix = 2;
    while (projects.projects.some((project) => project.id === id))
      id = `${slug}-${suffix++}`;
    projects.projects.push({ id, name, path: `~/repos/${slug}`, skillIds: [] });
    projects.selectedProjectId = id;
    syncProjectFlow(projects, flow);
    closeModal();
  };

  const onSubmit = (event) => {
    if (!event.target.matches('[data-form="add-project"]')) return;
    event.preventDefault();
    const name = new FormData(event.target).get("name").trim();
    if (!name) return;
    addDemoProject(name);
  };

  const isSearchShortcut = (event) =>
    (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";

  const handleSearchShortcut = (event) => {
    if (!isSearchShortcut(event)) return;
    event.preventDefault();
    if (modal) return;
    root.querySelector("[data-search]")?.focus();
  };

  const dismissModal = (event) => {
    event.preventDefault();
    closeModal();
  };

  const isBackwardWrap = (event, first) =>
    event.shiftKey && event.target === first;

  const isForwardWrap = (event, last) =>
    !event.shiftKey && event.target === last;

  const trapModalFocus = (event) => {
    const controls = [
      ...root.querySelectorAll(".sd-dialog button, .sd-dialog input"),
    ];
    const first = controls[0];
    const last = controls.at(-1);
    if (isBackwardWrap(event, first)) {
      event.preventDefault();
      last.focus();
    }
    if (isForwardWrap(event, last)) {
      event.preventDefault();
      first.focus();
    }
  };

  const onKeydown = (event) => {
    handleSearchShortcut(event);
    if (!modal) return;
    if (event.key === "Escape") dismissModal(event);
    if (event.key === "Tab") trapModalFocus(event);
  };
  root.addEventListener("click", onClick);
  root.addEventListener("change", onChange);
  root.addEventListener("input", onInput);
  root.addEventListener("submit", onSubmit);
  root.addEventListener("keydown", onKeydown);
  render();
  return () => {
    disposed = true;
    root.removeEventListener("click", onClick);
    root.removeEventListener("change", onChange);
    root.removeEventListener("input", onInput);
    root.removeEventListener("submit", onSubmit);
    root.removeEventListener("keydown", onKeydown);
    root.replaceChildren();
  };
}
