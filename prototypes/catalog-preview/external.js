const REPOSITORIES = {
  "anthropics/skills": [
    {
      name: "doc-coauthoring",
      description: "Draft and refine documentation collaboratively.",
      detail:
        "Draft and refine documentation collaboratively with a structured review process.",
    },
    { name: "docx", description: "Create and edit Word documents." },
    {
      name: "pdf",
      description: "Extract text, merge files and fill PDF forms.",
    },
    { name: "pptx", description: "Build and edit presentation documents." },
    { name: "xlsx", description: "Read and transform spreadsheet documents." },
    {
      name: "frontend-design",
      description: "Design interfaces for a specific product.",
    },
  ],
  "mattpocock/skills": [
    {
      name: "code-review",
      description: "Review code changes for correctness and clarity.",
    },
    {
      name: "diagnosing-bugs",
      description: "Trace a bug to its root cause before changing code.",
    },
    {
      name: "domain-modeling",
      description: "Model a domain with explicit types and boundaries.",
    },
    {
      name: "grilling",
      description: "Work through the open questions in a plan.",
    },
    {
      name: "prototype",
      description: "Try a design decision with a small working prototype.",
    },
    {
      name: "tdd",
      description: "Build behavior through a test-first development loop.",
    },
  ],
};

const INITIAL_SKILLS = [
  ...REPOSITORIES["mattpocock/skills"],
  { name: "pr", description: "Write a clear pull request." },
  {
    name: "research",
    description: "Research a question using primary sources.",
  },
  {
    name: "writing-for-agents",
    description: "Write instructions that an agent can follow.",
  },
  {
    name: "wizard",
    description: "Turn a goal into a concrete implementation plan.",
  },
  { ...REPOSITORIES["anthropics/skills"][5], source: "anthropics/skills" },
  {
    name: "improve-react",
    description: "Review React components and improve their structure.",
    source: "millionco/react-doctor",
  },
].map((skill, index) => ({
  ...skill,
  source: skill.source || "mattpocock/skills",
  state: "active",
  added: index < 3 ? "2 days ago" : "Last week",
  branch: "main",
}));

const ICONS = {
  search: '<circle cx="10.8" cy="10.8" r="6.6"/><path d="m16 16 4.5 4.5"/>',
  branch:
    '<circle cx="6" cy="5" r="2.3"/><circle cx="18" cy="5" r="2.3"/><circle cx="6" cy="20" r="2.3"/><path d="M6 7.5v10M18 7.5c0 7-12 2-12 10"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  close: '<path d="m5 5 14 14M19 5 5 19"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  arrow: '<path d="M5 19 19 5M6 5h13v13"/>',
  file: '<path d="M5 2h9l5 5v15H5zM14 2v6h5M9 12h6M9 16h4"/>',
  box: '<path d="m12 2 9 5v11l-9 5-9-5V7zM3 7l9 5 9-5M12 12v11M7 4.8l9 5"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3v.1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  left: '<path d="m14 6-6 6 6 6"/>',
  right: '<path d="m10 6 6 6-6 6"/>',
};

const icon = (name) =>
  `<svg class="ext-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.file}</svg>`;
const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]
  );
const weave = () =>
  `<div class="ext-weave" aria-hidden="true"><svg viewBox="0 0 360 132" preserveAspectRatio="none"><rect width="360" height="132" rx="14" fill="#E6EFFF"/>${Array.from({ length: 33 }, (_, index) => `<path d="M0 ${108 - index * 2} C90 ${75 - index * 4} 145 ${10 + index * 4} 200 ${49 + index * 2} S320 ${113 - index * 4} 360 ${78 - index * 2}" fill="none" stroke="${index % 4 === 0 ? "#113F92" : "#3476DF"}" stroke-width="1.3"/>`).join("")}</svg></div>`;

const STYLES = `
.sl-external{--ext-ink:#18202e;--ext-muted:#59677b;--ext-line:#dde3eb;--ext-blue:#135fce;--ext-bg:#f5f6fb;color:var(--ext-ink);font-family:"Instrument Sans",system-ui,sans-serif;font-size:14px;font-weight:450;line-height:1.5;background:var(--ext-bg);height:100%;min-height:700px;container-type:inline-size;container-name:external;isolation:isolate}
.sl-external *{box-sizing:border-box}.sl-external button,.sl-external input,.sl-external select{font:inherit}.sl-external button{cursor:pointer}.sl-external button:disabled{cursor:default;opacity:.45}.sl-external input{min-width:0}.sl-external button,.sl-external input,.sl-external select{outline-offset:3px}.sl-external :focus-visible{outline:2px solid var(--ext-blue)}.sl-external .ext-layout{height:100%;min-height:700px;display:grid;grid-template-columns:minmax(0,1fr) 34.72%}.sl-external .ext-main{min-width:0;margin:12px 0;border:1px solid #dfe4eb;border-radius:16px;background:white;padding:0 24px;overflow:auto}.sl-external .ext-toolbar{height:76px;display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:1px solid var(--ext-line)}.sl-external .ext-search{display:flex;align-items:center;gap:10px;min-width:0;color:var(--ext-muted)}.sl-external .ext-search input{border:0;background:transparent;width:100%;color:var(--ext-ink);padding:7px 0;outline-offset:0;font-size:15px}.sl-external input::placeholder{color:var(--ext-muted);opacity:1}.sl-external .ext-toolbar .ext-search{flex:1}.sl-external .ext-key{flex-shrink:0;font:11px "IBM Plex Mono",monospace;border:1px solid var(--ext-line);border-radius:4px;padding:2px 5px;white-space:nowrap}.sl-external .ext-icon{height:18px;width:18px;flex-shrink:0;vertical-align:middle}.sl-external .ext-button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:36px;padding:7px 14px;border:1px solid var(--ext-line);border-radius:8px;background:white;color:var(--ext-ink);font-size:14px;font-weight:600;line-height:20px;white-space:nowrap;text-decoration:none}.sl-external .ext-button:hover:not(:disabled){background:#f7f9fc;border-color:#bbc8d9}.sl-external .ext-button.ext-primary{background:var(--ext-ink);border-color:var(--ext-ink);color:white}.sl-external .ext-button.ext-primary:hover:not(:disabled){background:#2e3a4e}.sl-external .ext-button .ext-icon{width:16px;height:16px}.sl-external .ext-title{display:flex;align-items:center;gap:14px;height:80px}.sl-external .ext-title h1{font-family:"Fraunces",Georgia,serif;font-size:32px;font-weight:500;line-height:45px;letter-spacing:-1px;margin:0}.sl-external .ext-mono{font-family:"IBM Plex Mono",ui-monospace,monospace}.sl-external .ext-count{font-size:15px;color:var(--ext-muted)}.sl-external .ext-import-box{padding:18px;border:1px solid var(--ext-line);background:#f7f9fc;border-radius:12px}.sl-external .ext-import-box h2{font-size:16px;font-weight:650;line-height:23px;margin:0 0 12px}.sl-external .ext-source-form{display:flex;gap:10px;align-items:center}.sl-external .ext-source-input{height:38px;display:flex;align-items:center;gap:10px;padding:0 12px;background:white;border:1px solid var(--ext-line);border-radius:8px;flex:1;min-width:0;color:var(--ext-muted)}.sl-external .ext-source-input input{width:100%;border:0;background:transparent;font:14px "IBM Plex Mono",monospace;color:var(--ext-ink);height:32px}.sl-external .ext-source-input:focus-within{outline:2px solid var(--ext-blue);outline-offset:2px}.sl-external .ext-source-input input:focus{outline:0}.sl-external .ext-error{margin:10px 0 0;color:#b53131;font-size:13px}.sl-external .ext-results-heading{height:72px;display:flex;align-items:center;justify-content:space-between;gap:12px}.sl-external .ext-results-heading h2{font-size:17px;font-weight:600;margin:0}.sl-external .ext-results-label{display:flex;align-items:center;gap:10px}.sl-external .ext-small{font-size:12px;color:var(--ext-muted)}.sl-external .ext-filter{width:220px;border:1px solid var(--ext-line);border-radius:8px;height:35px;padding:0 10px;flex-shrink:0}.sl-external .ext-filter input{font-size:14px;padding:0;outline:0}.sl-external .ext-filter:focus-within{outline:2px solid var(--ext-blue);outline-offset:2px}.sl-external .ext-preview-row{min-height:69px;display:flex;align-items:center;gap:16px;padding:13px 16px;border-bottom:1px solid var(--ext-line);cursor:pointer;position:relative}.sl-external .ext-preview-row:hover{background:#f7f9fc}.sl-external .ext-preview-row.is-selected{background:#e6efff;border-radius:10px;border-bottom-color:transparent;color:#174d9c}.sl-external .ext-preview-row.is-conflict{background:#fff4dc;border-radius:10px;border-bottom-color:transparent;color:#90540a}.sl-external .ext-preview-row.is-installed{cursor:default}.sl-external .ext-preview-row.is-skipped{color:var(--ext-muted)}.sl-external .ext-preview-row input{appearance:none;width:18px;height:18px;border:1px solid #b6c1cc;border-radius:5px;background:white;margin:0;flex-shrink:0;cursor:pointer}.sl-external .ext-preview-row input:checked{background:var(--ext-blue);border-color:var(--ext-blue);background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 18 18'%3E%3Cpath d='m4 9 3 3 7-7' fill='none' stroke='white' stroke-width='1.2'/%3E%3C/svg%3E")}.sl-external .ext-row-copy{flex:1;min-width:0}.sl-external .ext-skill-name{font:500 14px/20px "IBM Plex Mono",monospace;overflow-wrap:anywhere}.sl-external .ext-description{color:var(--ext-muted);font-size:14px;line-height:20px;margin-top:2px}.sl-external .ext-status{color:var(--ext-muted);font-size:14px;white-space:nowrap;margin-left:8px}.sl-external .is-selected .ext-status{color:var(--ext-blue);font-weight:600}.sl-external .is-conflict .ext-status{color:#90540a;font-weight:600}.sl-external .ext-selection-footer{min-height:62px;display:flex;align-items:center;justify-content:space-between;gap:12px}.sl-external .ext-link{border:0;padding:4px 0;background:transparent;color:var(--ext-blue);font-size:14px;font-weight:600;display:inline-flex;align-items:center;gap:8px}.sl-external .ext-link:hover{text-decoration:underline}.sl-external .ext-inspector{min-width:0;padding:0 28px 28px;overflow:auto}.sl-external .ext-inspector-heading{height:88px;display:flex;align-items:center;justify-content:space-between;gap:10px}.sl-external .ext-eyebrow{font:500 11px/16px "IBM Plex Mono",monospace;letter-spacing:1.2px;color:var(--ext-muted)}.sl-external .ext-icon-button{padding:4px;border:0;background:transparent;color:var(--ext-muted);border-radius:5px;display:inline-flex;align-items:center;justify-content:center}.sl-external .ext-icon-button:hover{background:#e6ebf2;color:var(--ext-ink)}.sl-external .ext-icon-button .ext-icon{width:16px;height:16px}.sl-external .ext-weave{height:132px;border-radius:14px;overflow:hidden}.sl-external .ext-weave svg{height:100%;width:100%;display:block}.sl-external .ext-summary{padding:24px 0;display:flex;flex-direction:column;gap:10px}.sl-external .ext-summary h2{font:500 23px/32px "IBM Plex Mono",monospace;letter-spacing:-.8px;margin:0;overflow-wrap:anywhere}.sl-external .ext-summary p{font-size:16px;line-height:24px;color:var(--ext-muted);margin:0}.sl-external .ext-inspector-section{border-top:1px solid var(--ext-line);padding:22px 0;display:flex;flex-direction:column;gap:16px}.sl-external .ext-inspector-section h3{margin:0;font-weight:500}.sl-external .ext-selected-list{display:flex;flex-direction:column;gap:13px}.sl-external .ext-selected-item{display:flex;align-items:center;gap:10px;min-width:0}.sl-external .ext-selected-item>.ext-icon{color:var(--ext-blue)}.sl-external .ext-selected-item>span{flex:1;font-size:14px;overflow-wrap:anywhere}.sl-external .ext-data-row{display:flex;align-items:start;justify-content:space-between;gap:12px;font-size:14px}.sl-external .ext-data-row>span:first-child{color:var(--ext-muted)}.sl-external .ext-data-row>span:last-child{font:500 13px/20px "IBM Plex Mono",monospace;text-align:right;overflow-wrap:anywhere;min-width:0}.sl-external .ext-inspector-actions{display:flex;flex-direction:column;gap:10px}.sl-external .ext-inspector-actions>.ext-button{min-height:44px;font-size:15px;white-space:normal}.sl-external .ext-notice{display:flex;gap:12px;background:#fff4dc;border-radius:12px;padding:18px;color:#90540a;align-items:flex-start}.sl-external .ext-notice>.ext-icon{margin-top:2px}.sl-external .ext-notice strong{display:block;font-size:16px;font-weight:650;margin-bottom:7px}.sl-external .ext-notice p{margin:0;color:var(--ext-ink);font-size:15px;line-height:22px}.sl-external .ext-notice.ext-danger{background:#ffeded;color:#b53131}.sl-external .ext-conflict-info{margin-top:0}.sl-external .ext-empty{color:var(--ext-muted);padding:32px 16px;text-align:center}.sl-external .ext-closed{padding-top:88px}.sl-external .ext-closed p{margin:18px 0;color:var(--ext-muted)}.sl-external .ext-demo-tools{border-top:1px solid var(--ext-line);margin-top:28px;padding-top:12px;color:var(--ext-muted);font-size:12px}.sl-external .ext-demo-tools summary{cursor:pointer;list-style-position:inside}.sl-external .ext-demo-options{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.sl-external .ext-demo-options .ext-button{font-size:12px;min-height:30px;padding:4px 8px}.sl-external .ext-success{display:flex;align-items:center;gap:10px;padding:16px;background:#e5f5f0;border-radius:11px;font-size:14px}.sl-external .ext-success .ext-success-check{display:flex;align-items:center;justify-content:center;border-radius:50%;width:28px;height:28px;background:#18745c;color:white;flex-shrink:0}.sl-external .ext-success strong{font-size:15px;color:#145945;display:block}.sl-external .ext-success p{margin:3px 0 0;font-size:14px}.sl-external .ext-success>div:nth-child(2){flex:1}.sl-external .ext-list-tools{display:flex;justify-content:space-between;align-items:center;gap:12px;height:64px}.sl-external .ext-sort{border:0;background:transparent;font-weight:600;color:var(--ext-ink);max-width:160px;padding:5px 0}.sl-external .ext-columns,.sl-external .ext-list-row{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr) 100px;gap:14px;align-items:center;width:100%;text-align:left}.sl-external .ext-columns{height:38px;padding:0 16px}.sl-external .ext-columns>span{font:500 11px "IBM Plex Mono",monospace;letter-spacing:1.2px;color:var(--ext-muted)}.sl-external .ext-list-row{min-height:64px;border:0;border-bottom:1px solid var(--ext-line);background:transparent;padding:13px 16px;color:var(--ext-ink);font-size:14px}.sl-external .ext-list-row:hover{background:#f7f9fc}.sl-external .ext-list-row[aria-pressed="true"]{border-radius:10px;background:#e6efff;border-bottom-color:transparent;color:var(--ext-blue)}.sl-external .ext-list-name{display:flex;align-items:center;gap:12px;min-width:0}.sl-external .ext-list-name .ext-icon{width:18px;height:18px;color:var(--ext-muted)}.sl-external .ext-list-name .ext-skill-name{white-space:normal}.sl-external .ext-source-cell{font:13px "IBM Plex Mono",monospace;color:var(--ext-muted);overflow-wrap:anywhere}.sl-external .ext-added-cell{color:var(--ext-muted);font-size:14px}.sl-external .ext-new{font:600 11px/18px "Instrument Sans",system-ui,sans-serif;color:var(--ext-blue);background:#f1f6ff;border-radius:4px;padding:0 6px;flex-shrink:0}.sl-external .ext-pagination{min-height:65px;display:flex;justify-content:space-between;align-items:center;gap:12px;color:var(--ext-muted)}.sl-external .ext-page-controls{display:flex;align-items:center;gap:16px}.sl-external .ext-active{display:flex;align-items:center;gap:10px;color:var(--ext-blue);font-weight:600;font-size:15px}.sl-external .ext-update-note{font-size:13px;padding:10px 0;color:#18745c;border-bottom:1px solid var(--ext-line)}.sl-external .ext-dialog-backdrop{position:fixed;inset:0;z-index:60;background:#18202e55;display:flex;align-items:center;justify-content:center;padding:24px;backdrop-filter:blur(2px)}.sl-external .ext-dialog{width:min(700px,100%);max-height:85vh;overflow:auto;background:white;border:1px solid var(--ext-line);border-radius:16px;padding:24px;box-shadow:0 20px 80px #18202e33}.sl-external .ext-dialog-header{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:12px}.sl-external .ext-dialog h2{font:500 22px/1.4 "IBM Plex Mono",monospace;margin:0;overflow-wrap:anywhere}.sl-external .ext-dialog p{color:var(--ext-muted);margin:0 0 18px}.sl-external .ext-file-tree{border:1px solid var(--ext-line);border-radius:10px;overflow:hidden}.sl-external .ext-file-tree button{padding:13px 16px;display:flex;gap:12px;border:0;border-bottom:1px solid var(--ext-line);width:100%;text-align:left;background:#f7f9fc;color:var(--ext-ink)}.sl-external .ext-file-tree button:last-child{border:0}.sl-external .ext-file-tree button:hover{background:#e6efff}.sl-external .ext-dialog pre{font:13px/1.8 "IBM Plex Mono",monospace;white-space:pre-wrap;overflow-wrap:anywhere;background:#f7f9fc;border:1px solid var(--ext-line);border-radius:10px;padding:20px;color:var(--ext-ink)}
@container external (max-width:920px){.sl-external .ext-layout{grid-template-columns:minmax(0,1fr) 320px}.sl-external .ext-main{padding:0 18px}.sl-external .ext-inspector{padding:0 20px 24px}.sl-external .ext-key{display:none}.sl-external .ext-toolbar .ext-search input{font-size:13px}.sl-external .ext-filter{width:170px}.sl-external .ext-results-heading h2{font-size:15px}.sl-external .ext-results-label{gap:7px}.sl-external .ext-status{font-size:12px}.sl-external .ext-preview-row{gap:12px;padding-inline:10px}.sl-external .ext-columns,.sl-external .ext-list-row{grid-template-columns:minmax(0,1.5fr) minmax(0,1fr) 70px;gap:10px;padding-inline:10px}.sl-external .ext-source-cell,.sl-external .ext-added-cell{font-size:12px}.sl-external .ext-new{display:none}}
@container external (max-width:720px){.sl-external .ext-layout{height:auto;display:block;min-height:0}.sl-external .ext-main{margin:8px;border-radius:12px;padding:0 16px}.sl-external .ext-inspector{padding:0 24px 24px}.sl-external .ext-inspector-heading{height:60px}.sl-external .ext-closed{padding-top:24px}.sl-external .ext-toolbar{height:64px;gap:8px}.sl-external .ext-toolbar .ext-button{font-size:12px;padding-inline:9px}.sl-external .ext-title{height:70px}.sl-external .ext-results-heading{height:auto;padding:18px 0 12px;flex-wrap:wrap}.sl-external .ext-filter{width:100%}.sl-external .ext-status{margin-left:0}.sl-external .ext-description{font-size:13px}.sl-external .ext-preview-row{padding-inline:8px;gap:10px}.sl-external .ext-inspector .ext-weave{max-width:500px}.sl-external .ext-selection-footer{flex-wrap:wrap;padding:12px 0}.sl-external .ext-columns,.sl-external .ext-list-row{grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:10px}.sl-external .ext-added-cell,.sl-external .ext-columns>span:last-child{display:none}.sl-external .ext-dialog-backdrop{padding:12px}.sl-external .ext-dialog{padding:18px}.sl-external .ext-dialog h2{font-size:18px}}
`;

export default function mount(root, ctx) {
  const shared = ctx.state;
  shared.external ||= {
    source: "anthropics/skills",
    sourceInput: "anthropics/skills",
    view: "preview",
    phase: "review",
    selected: ["doc-coauthoring", "pdf"],
    installed: INITIAL_SKILLS.map((skill) => ({ ...skill })),
    inspected: "doc-coauthoring",
    conflict: false,
    query: "",
    filter: "",
    page: 1,
    sort: "recent",
    inspectorOpen: true,
    newNames: [],
    notice: "",
    sourceError: "",
    success: "",
  };
  shared.importedSkills ||= [];
  const state = shared.external;
  const controller = new AbortController();
  const signal = controller.signal;
  let destroyed = false;
  let modal = null;
  let modalOpener = null;
  let announcement = "";

  const repositorySkills = () => REPOSITORIES[state.source] || [];
  const isInstalled = (name) =>
    state.installed.some((skill) => skill.name === name);
  const sharedCatalog = () => [
    ...(shared.skills || []),
    ...(shared.promotedSkills || []),
    ...(shared.importedSkills || []),
  ];
  const canonicalId = (skill) => skill.id || skill.name;
  const matchesSkill = (candidate, skill) =>
    canonicalId(candidate) === canonicalId(skill) ||
    candidate.name === skill.name;
  const currentSharedSkill = (skill) =>
    sharedCatalog().find((candidate) => matchesSkill(candidate, skill));
  const isDemoConflict = (skill) => skill.name === "docx" && state.conflict;
  const isNameConflict = (skill) => {
    if (isInstalled(skill.name)) return false;
    return isDemoConflict(skill) || Boolean(currentSharedSkill(skill));
  };
  const conflictedSkills = () => repositorySkills().filter(isNameConflict);
  const conflictNames = (skills) =>
    skills.map((skill) => skill.name).join(" and ");
  const isImportable = (skill) =>
    !isInstalled(skill.name) && skill.name !== "docx" && !isNameConflict(skill);
  const selectedSkills = () =>
    repositorySkills().filter(
      (skill) => state.selected.includes(skill.name) && isImportable(skill)
    );
  const localProjection = (skill) =>
    skill.projection || skill.state || "active";
  const confirmedProjection = (skill) => {
    const current = currentSharedSkill(skill);
    return String(
      current ? current.projection || "off" : localProjection(skill)
    ).toLowerCase();
  };
  const projectionDetails = (skill) => {
    const projections = {
      active: {
        label: "Active",
        icon: "check",
        description: "Available to agents on this Mac.",
      },
      off: {
        label: "Off",
        icon: "close",
        description: "Not projected to agents on this Mac.",
      },
      archive: {
        label: "Archive",
        icon: "box",
        description: "Archived and not available to agents on this Mac.",
      },
    };
    return (
      projections[confirmedProjection(skill)] || {
        label: "Unknown",
        icon: "alert",
        description: "The current projection could not be confirmed.",
      }
    );
  };
  const rowData = (label, value) =>
    `<div class="ext-data-row"><span>${escapeHtml(label)}</span><span>${escapeHtml(value)}</span></div>`;
  const button = (action, label, iconName, primary = false, disabled = false) =>
    `<button type="button" class="ext-button${primary ? " ext-primary" : ""}" data-action="${action}"${disabled ? " disabled" : ""}>${iconName ? icon(iconName) : ""}${escapeHtml(label)}</button>`;
  const toolbar = () =>
    `<div class="ext-toolbar"><label class="ext-search">${icon("search")}<input aria-label="Search external skills or sources" data-field="query" value="${escapeHtml(state.query)}" placeholder="Search external skills or sources" autocomplete="off"><kbd class="ext-key">⌘ K</kbd></label>${state.view === "list" ? button("start-import", "Import skills", "plus", true) : button("check-updates", "Check updates", "branch")}</div>${state.notice ? `<div role="status" class="ext-update-note">${escapeHtml(state.notice)}</div>` : ""}<div class="ext-title"><h1>External</h1><span class="ext-mono ext-count" aria-label="${state.installed.length} external skills">${state.installed.length}</span></div>`;

  const isPreviewSelected = (skill, installed, conflict) =>
    state.selected.includes(skill.name) && !installed && !conflict;

  const availableStatus = (selected) => (selected ? "Selected" : "Available");

  const previewStatus = (installed, skipped, conflict, selected) =>
    installed
      ? "Installed"
      : skipped
        ? "Skipped"
        : conflict
          ? "Name conflict"
          : availableStatus(selected);

  const checkboxLabel = (skill, installed, conflict) =>
    installed
      ? `${skill.name}, already installed`
      : conflict
        ? `${skill.name}, local copy preserved`
        : `Select ${skill.name}`;

  const previewCheckbox = (skill, selected, installed, conflict) =>
    `<input type="checkbox" data-skill="${escapeHtml(skill.name)}" aria-label="${escapeHtml(checkboxLabel(skill, installed, conflict))}"${selected ? " checked" : ""}${installed || conflict ? " disabled hidden" : ""}>`;

  const previewSelectionClasses = (selected, conflict, skipped) =>
    `${selected ? " is-selected" : ""}${conflict && !skipped ? " is-conflict" : ""}`;

  const previewStatusIcon = (installed, skipped, conflict) =>
    installed
      ? icon("check")
      : skipped
        ? icon("close")
        : conflict
          ? icon("alert")
          : "";

  const previewInstalledClasses = (installed, skipped) =>
    `${installed ? " is-installed" : ""}${skipped ? " is-skipped" : ""}`;

  const skippedDescription = (skill) =>
    confirmedProjection(skill) === "active"
      ? "Kept your active custom skill."
      : "Kept your existing skill.";

  const previewRow = (skill) => {
    const installed = isInstalled(skill.name);
    const conflict = isNameConflict(skill);
    const skipped = conflict && state.phase === "failed";
    const selected = isPreviewSelected(skill, installed, conflict);
    const status = previewStatus(installed, skipped, conflict, selected);
    return `<label class="ext-preview-row${previewSelectionClasses(selected, conflict, skipped)}${previewInstalledClasses(installed, skipped)}">${previewStatusIcon(installed, skipped, conflict)}${previewCheckbox(skill, selected, installed, conflict)}<span class="ext-row-copy"><span class="ext-skill-name">${escapeHtml(skill.name)}</span><span class="ext-description" style="display:block">${escapeHtml(skipped ? skippedDescription(skill) : skill.description)}</span></span><span class="ext-status">${status}</span></label>`;
  };

  const conflictSummary = () => {
    const count = conflictedSkills().length;
    if (!count) return "";
    if (state.phase === "failed") return " · 0 imported";
    return ` · ${count} conflict${count === 1 ? "" : "s"} skipped`;
  };

  const selectionFooter = () =>
    `<div class="ext-selection-footer"><span class="ext-small ext-mono">${selectedSkills().length} selected${conflictSummary()}</span><button class="ext-link" data-action="clear-selection">Clear selection</button></div>${!state.inspectorOpen ? button("open-inspector", `Review selection (${selectedSkills().length})`, "right") : ""}`;

  const previewRows = () => {
    const query = state.query.trim().toLowerCase();
    const filter = state.filter.trim().toLowerCase();
    const visible = repositorySkills().filter(
      (skill) =>
        `${skill.name} ${state.source}`.toLowerCase().includes(query) &&
        skill.name.toLowerCase().includes(filter)
    );
    return `<div class="ext-results-heading"><div class="ext-results-label"><h2>Repository preview</h2><span class="ext-small ext-mono">${visible.length} shown</span></div><label class="ext-search ext-filter">${icon("search")}<input aria-label="Filter by skill name" data-field="filter" value="${escapeHtml(state.filter)}" placeholder="Filter by skill name" autocomplete="off"></label></div><div aria-label="Repository skills">${
      visible.length
        ? visible.map(previewRow).join("")
        : '<div class="ext-empty">No skills match your search. Try a different name.</div>'
    }</div>${selectionFooter()}`;
  };

  const preview = () =>
    `<section class="ext-import-box" aria-labelledby="ext-import-title"><h2 id="ext-import-title">Import from GitHub</h2><form class="ext-source-form"><label class="ext-source-input">${icon("branch")}<input aria-label="GitHub repository" data-field="sourceInput" value="${escapeHtml(state.sourceInput)}" placeholder="owner/repository" spellcheck="false" autocomplete="off"${state.sourceError ? ' aria-invalid="true" aria-describedby="ext-source-error"' : ""}></label><button type="submit" class="ext-button ext-primary">${icon("search")}Preview</button></form>${state.sourceError ? `<p id="ext-source-error" class="ext-error" role="alert">${escapeHtml(state.sourceError)}</p>` : ""}</section>${previewRows()}`;

  const importSuccess = () =>
    state.success
      ? `<div class="ext-success" role="status"><span class="ext-success-check">${icon("check")}</span><div><strong>${state.newNames.length} ${state.newNames.length === 1 ? "skill" : "skills"} imported</strong><p>${escapeHtml(state.success)}</p></div><button class="ext-icon-button" data-action="dismiss-success" aria-label="Dismiss import success">${icon("close")}</button></div>`
      : "";

  const importedListTools = () =>
    `<div class="ext-list-tools"><select class="ext-sort" aria-label="Sort external skills" data-field="sort"><option value="recent"${state.sort === "recent" ? " selected" : ""}>Recently added</option><option value="name"${state.sort === "name" ? " selected" : ""}>Name A–Z</option></select>${button("check-updates", "Check updates", "branch")}</div>`;

  const importedPagination = (filtered, start, pages) =>
    `<div class="ext-pagination"><span class="ext-small ext-mono">${filtered.length ? `${start + 1}–${Math.min(start + 7, filtered.length)}` : "0"} of ${filtered.length}</span><div class="ext-page-controls"><span>Page ${state.page} of ${pages}</span><button class="ext-icon-button" data-action="previous-page" aria-label="Previous page"${state.page === 1 ? " disabled" : ""}>${icon("left")}</button><button class="ext-icon-button" data-action="next-page" aria-label="Next page"${state.page === pages ? " disabled" : ""}>${icon("right")}</button></div></div>`;

  const importedList = () => {
    const query = state.query.trim().toLowerCase();
    const filtered = state.installed.filter((skill) =>
      `${skill.name} ${skill.source}`.toLowerCase().includes(query)
    );
    if (state.sort === "name")
      filtered.sort((first, second) => first.name.localeCompare(second.name));
    const pages = Math.max(1, Math.ceil(filtered.length / 7));
    state.page = Math.max(1, Math.min(state.page, pages));
    const start = (state.page - 1) * 7;
    const visible = filtered.slice(start, start + 7);
    return `${importSuccess()}${importedListTools()}<div class="ext-columns" aria-hidden="true"><span>SKILL</span><span>SOURCE</span><span>ADDED</span></div><div aria-label="Installed external skills">${visible.length ? visible.map((skill) => `<button class="ext-list-row" data-inspect="${escapeHtml(skill.name)}" aria-pressed="${state.inspected === skill.name && state.inspectorOpen}"><span class="ext-list-name">${icon("box")}<span class="ext-skill-name">${escapeHtml(skill.name)}</span>${state.newNames.includes(skill.name) ? '<span class="ext-new">New</span>' : ""}</span><span class="ext-source-cell">${escapeHtml(skill.source)}</span><span class="ext-added-cell">${escapeHtml(skill.added)}</span></button>`).join("") : '<div class="ext-empty">No external skills match your search.</div>'}</div>${importedPagination(filtered, start, pages)}`;
  };

  const demoTools = () =>
    `<details class="ext-demo-tools"><summary>Demo scenarios</summary><div class="ext-demo-options">${button("demo-conflict", "Name conflict")}${button("demo-failed", "Import failed")}${button("demo-reset", "Reset preview")}</div></details>`;

  const selectionHeading = (failed, conflict) =>
    failed ? "NOT IMPORTED" : conflict ? "READY TO IMPORT" : "SELECTED SKILLS";

  const reviewSummary = (failed) =>
    `<div class="ext-summary"><h2>${escapeHtml(state.source)}</h2><p>${failed ? "Check your connection and try again. Your selection is saved." : "Review the upstream files before adding these skills to your local catalog."}</p></div>`;

  const reviewStatus = (failed, conflicts) => {
    if (failed) return " / FAILED";
    if (!conflicts.length) return "";
    return ` / ${conflicts.length} CONFLICT${conflicts.length === 1 ? "" : "S"}`;
  };

  const localSkillAttribute = (skill) =>
    skill.name === "docx"
      ? ""
      : ` data-local-skill="${escapeHtml(skill.name)}"`;

  const conflictNotice = (skill) =>
    `<div class="ext-notice" role="status">${icon("alert")}<div><strong>“${escapeHtml(skill.name)}” already exists</strong><p>Your custom skill will stay intact. The incoming copy is excluded from this import.</p></div></div><section class="ext-inspector-section ext-conflict-info"><h3 class="ext-eyebrow">NAME CONFLICT</h3>${rowData(`Local: ${projectionDetails(skill).label}`, `my-skills / ${skill.name}`)}${rowData("Skip incoming", `${state.source} / ${skill.name}`)}<button class="ext-link" data-action="view-local"${localSkillAttribute(skill)}>${icon("file")}View local skill</button></section>`;

  const reviewNotice = (failed, conflicts, summary) =>
    failed
      ? `<div class="ext-notice ext-danger" role="alert">${icon("alert")}<div><strong>Import failed</strong><p>GitHub timed out while fetching the files. Nothing was added to your catalog.</p></div></div>${summary}`
      : conflicts.length
        ? conflicts.map(conflictNotice).join("")
        : weave() + summary;

  const selectedSkillMarkup = (selection) =>
    selection.length
      ? selection
          .map(
            (skill) =>
              `<div class="ext-selected-item">${icon("check")}<span class="ext-mono">${escapeHtml(skill.name)}</span><button class="ext-icon-button" data-remove="${escapeHtml(skill.name)}" aria-label="Remove ${escapeHtml(skill.name)} from selection">${icon("close")}</button></div>`
          )
          .join("")
      : '<span class="ext-small">Select skills in the repository preview.</span>';

  const reviewDetails = (failed) =>
    `<section class="ext-inspector-section"><h3 class="ext-eyebrow">${failed ? "ATTEMPT" : "IMPORT"} DETAILS</h3>${failed ? rowData("Destination", "my-skills") : rowData("Source", "GitHub")}${rowData("Branch", "main")}${failed ? rowData("Error", "ETIMEDOUT") : rowData("Destination", "my-skills")}</section>`;

  const skillNoun = (count) => (count === 1 ? "skill" : "skills");

  const importButtonLabel = (failed, conflicts, selection) =>
    failed
      ? `Retry import of ${selection.length} ${skillNoun(selection.length)}`
      : `Import ${selection.length} ${skillNoun(selection.length)}${conflicts.length ? ` and skip ${conflictNames(conflicts)}` : ""}`;

  const reviewInspector = () => {
    const failed = state.phase === "failed";
    const conflicts = conflictedSkills();
    const conflict = conflicts.length > 0 && !failed;
    const selection = selectedSkills();
    const selectedLabel = selectionHeading(failed, conflict);
    const summary = reviewSummary(failed);
    return `<div class="ext-inspector-heading"><span class="ext-eyebrow">IMPORT REVIEW${reviewStatus(failed, conflicts)}</span><button class="ext-icon-button" data-action="close-inspector" aria-label="Close import review">${icon("close")}</button></div>${reviewNotice(failed, conflicts, summary)}<section class="ext-inspector-section"><h3 class="ext-eyebrow">${selectedLabel} / ${String(selection.length).padStart(2, "0")}</h3><div class="ext-selected-list">${selectedSkillMarkup(selection)}</div></section>${reviewDetails(failed)}<div class="ext-inspector-actions">${failed ? button("change-source", "Change source", "branch") : button("review-source", "Review source on GitHub", "arrow")}${button("import", importButtonLabel(failed, conflicts, selection), "download", true, selection.length === 0)}</div>${demoTools()}`;
  };

  const skillProjectionMarkup = (skill) => {
    const projection = projectionDetails(skill);
    return `<div class="ext-active">${icon(projection.icon)}${escapeHtml(projection.label)}</div><span class="ext-description">${escapeHtml(projection.description)}</span>`;
  };

  const skillInspector = () => {
    const skill = state.installed.find(
      (candidate) => candidate.name === state.inspected
    );
    if (!skill)
      return '<div class="ext-closed"><p>Select an external skill to inspect it.</p></div>';
    return `<div class="ext-inspector-heading"><span class="ext-eyebrow">EXTERNAL SKILL</span><button class="ext-icon-button" data-action="close-inspector" aria-label="Close skill inspector">${icon("close")}</button></div>${weave()}<div class="ext-summary"><h2>${escapeHtml(skill.name)}</h2><p>${escapeHtml(skill.detail || skill.description)}</p></div><section class="ext-inspector-section"><h3 class="ext-eyebrow">SOURCE</h3>${rowData("Repository", skill.source)}${rowData("Branch", skill.branch)}${rowData("Added", skill.added)}</section><section class="ext-inspector-section"><h3 class="ext-eyebrow">GLOBAL PROJECTION</h3>${skillProjectionMarkup(skill)}</section><div class="ext-inspector-actions">${button("review-source", "View source on GitHub", "arrow")}${button("open-skill", "Open SKILL.md", "file", true)}</div>${demoTools()}`;
  };

  const sourceFiles = (source) =>
    REPOSITORIES[source] ||
    state.installed.filter((candidate) => candidate.source === source);

  const sourceBody = (skill, files, source) =>
    skill
      ? `<pre>${escapeHtml(`---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n\n# ${skill.name}\n\n${skill.detail || skill.description}\n\n## Workflow\n\n1. Clarify the goal and required inputs.\n2. Inspect the relevant files and constraints.\n3. Complete the work and verify the result.\n\nThis is read-only demo content. No local files are read or modified.`)}</pre>`
      : `<div class="ext-file-tree">${files.map((candidate) => `<button data-file="${escapeHtml(candidate.name)}" data-repository="${escapeHtml(source)}">${icon("file")}<span class="ext-mono">${escapeHtml(candidate.name)}/SKILL.md</span></button>`).join("")}</div>`;

  const modalMarkup = () => {
    if (!modal) return "";
    const source = modal.source || state.source;
    const skill = modal.skill;
    const files = sourceFiles(source);
    const body = sourceBody(skill, files, source);
    return `<div class="ext-dialog-backdrop"><section class="ext-dialog" role="dialog" aria-modal="true" aria-labelledby="ext-dialog-title" tabindex="-1"><div class="ext-dialog-header"><h2 id="ext-dialog-title">${escapeHtml(skill ? `${skill.name} / SKILL.md` : source)}</h2><button class="ext-icon-button" data-action="close-modal" aria-label="Close source preview">${icon("close")}</button></div><p>Demo source preview. No GitHub connection or external action.</p>${body}</section></div>`;
  };

  const inspectorMarkup = () =>
    state.inspectorOpen
      ? state.view === "list"
        ? skillInspector()
        : reviewInspector()
      : `<div class="ext-closed"><span class="ext-eyebrow">EXTERNAL</span><p>${state.view === "list" ? "Choose a skill to inspect its source." : "Review your selection before importing."}</p>${button("open-inspector", "Open inspector", "left")}</div>`;

  const focusedField = (active, preserveFocus) =>
    preserveFocus && root.contains(active) ? active.dataset.field : null;

  const selectionCursor = (active, field) =>
    field && typeof active.selectionStart === "number"
      ? active.selectionStart
      : null;

  const restoreCursor = (input, cursor) => {
    if (cursor !== null && input?.setSelectionRange)
      input.setSelectionRange(cursor, cursor);
  };

  const restoreFieldFocus = (field, cursor) => {
    if (!field) return;
    const input = root.querySelector(`[data-field="${field}"]`);
    input?.focus();
    restoreCursor(input, cursor);
  };

  const render = (preserveFocus = false) => {
    if (destroyed) return;
    const active = document.activeElement;
    const field = focusedField(active, preserveFocus);
    const cursor = selectionCursor(active, field);
    root.innerHTML = `<style>${STYLES}</style><div class="sl-external"><div class="ext-layout"><main class="ext-main" aria-label="External skills">${toolbar()}${state.view === "list" ? importedList() : preview()}</main><aside class="ext-inspector" aria-label="External inspector">${inspectorMarkup()}</aside></div><div role="status" aria-live="polite" style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">${escapeHtml(announcement)}</div>${modalMarkup()}</div>`;
    restoreFieldFocus(field, cursor);
  };

  const showModal = (nextModal) => {
    modalOpener = document.activeElement;
    modal = nextModal;
    render();
    root.querySelector('[data-action="close-modal"]')?.focus();
  };

  const resetPreview = () => {
    state.view = "preview";
    state.phase = "review";
    state.source = "anthropics/skills";
    state.sourceInput = state.source;
    state.selected = ["doc-coauthoring", "pdf"].filter(
      (name) => !isInstalled(name)
    );
    state.conflict = false;
    state.inspectorOpen = true;
    state.query = "";
    state.filter = "";
    state.sourceError = "";
    state.notice = "";
    state.failNextImport = false;
  };

  const failImport = () => {
    state.failNextImport = false;
    state.phase = "failed";
    state.inspectorOpen = true;
    announcement = "Import failed. Nothing was added. Your selection is saved.";
  };

  const appendSharedImports = (additions) => {
    for (const skill of additions)
      if (
        !shared.importedSkills.some(
          (candidate) => candidate.name === skill.name
        )
      )
        shared.importedSkills.push({ ...skill });
  };

  const completeImport = (additions) => {
    const preserved = conflictedSkills();
    state.installed.unshift(...additions);
    appendSharedImports(additions);
    state.newNames = additions.map((skill) => skill.name);
    state.success = `Added ${state.newNames.join(" and ")} to my-skills.${preservedSkillsNotice(preserved)}`;
    state.view = "list";
    state.phase = "complete";
    state.selected = [];
    state.inspected = additions[0].name;
    state.inspectorOpen = true;
    state.page = 1;
    state.query = "";
    state.filter = "";
    state.sort = "recent";
    state.notice = "";
    announcement = `${additions.length} ${skillNoun(additions.length)} imported into the demo catalog.`;
    root.dispatchEvent(
      new CustomEvent("skill-loom:demo-change", {
        bubbles: true,
        detail: { page: "external", importedSkills: additions },
      })
    );
  };

  const preservedSkillsNotice = (skills) =>
    skills.length
      ? ` Your local ${conflictNames(skills)} ${skills.length === 1 ? "was" : "were"} kept.`
      : "";

  const importSelection = () => {
    const selection = selectedSkills();
    if (!selection.length) return;
    if (state.failNextImport) {
      failImport();
      return;
    }
    const additions = selection.map((skill) => ({
      ...skill,
      id: skill.name,
      source: state.source,
      repository: state.source,
      category: "external",
      projection: "active",
      state: "active",
      external: true,
      added: "Just now",
      branch: "main",
    }));
    completeImport(additions);
  };

  const actions = {
    "clear-selection": () => {
      state.selected = [];
      announcement = "Selection cleared.";
    },
    "close-inspector": () => {
      state.inspectorOpen = false;
    },
    "open-inspector": () => {
      state.inspectorOpen = true;
    },
    "check-updates": () => {
      state.notice = `All ${state.installed.length} external skills are up to date. Demo check only.`;
      announcement = state.notice;
    },
    "start-import": resetPreview,
    "dismiss-success": () => {
      state.success = "";
    },
    "previous-page": () => {
      state.page = Math.max(1, state.page - 1);
    },
    "next-page": () => {
      state.page += 1;
    },
    "change-source": () => {
      state.phase = "review";
      state.sourceError = "";
    },
    import: importSelection,
    "review-source": () => {
      const skill = state.installed.find(
        (candidate) => candidate.name === state.inspected
      );
      showModal({
        source: state.view === "list" && skill ? skill.source : state.source,
      });
    },
    "open-skill": () => {
      const skill = state.installed.find(
        (candidate) => candidate.name === state.inspected
      );
      if (skill) showModal({ source: skill.source, skill });
    },
    "close-modal": () => {
      modal = null;
    },
    "view-local": (target) => {
      state.requestedGlobalSkill = target?.dataset.localSkill || "docx";
      ctx.navigate("global");
    },
    "demo-conflict": () => {
      if (state.view !== "preview" || state.source !== "anthropics/skills")
        resetPreview();
      state.conflict = true;
      state.phase = "review";
      state.inspectorOpen = true;
    },
    "demo-failed": () => {
      if (state.view !== "preview") resetPreview();
      if (!selectedSkills().length) return;
      state.failNextImport = true;
      state.inspectorOpen = true;
      importSelection();
    },
    "demo-reset": resetPreview,
  };

  const changeSort = (target) => {
    if (target.dataset.field !== "sort") return false;
    state.sort = target.value;
    state.page = 1;
    render();
    return true;
  };

  const announceConflict = (name) => {
    if (name === "docx") state.conflict = true;
    state.phase = "review";
    announcement = `Name conflict. Your custom ${name} will be preserved.`;
  };

  const updateSelection = (name, checked) => {
    if (name === "docx" || isNameConflict({ name })) announceConflict(name);
    else
      state.selected = checked
        ? [...new Set([...state.selected, name])]
        : state.selected.filter((candidate) => candidate !== name);
  };

  const focusSkillCheckbox = (name) => {
    root.querySelector(`[data-skill="${name}"]:not([disabled])`)?.focus();
  };

  const changeSkillSelection = (target) => {
    const name = target.dataset.skill;
    if (!name || isInstalled(name)) return;
    updateSelection(name, target.checked);
    state.inspectorOpen = true;
    render();
    focusSkillCheckbox(name);
  };

  const sourceValidationError = (source) => {
    if (!/^[\w.-]+\/[\w.-]+$/.test(source))
      return "Enter a GitHub repository as owner/repository.";
    if (!Object.hasOwn(REPOSITORIES, source))
      return "This demo includes anthropics/skills and mattpocock/skills. Try either source.";
    return "";
  };

  const previewSource = (source) => {
    if (state.source !== source) {
      state.source = source;
      state.selected = [];
      state.conflict = false;
    }
    state.sourceInput = source;
    state.sourceError = "";
    state.phase = "review";
    state.filter = "";
    state.query = "";
    state.inspectorOpen = true;
    announcement = `${repositorySkills().length} skills in the demo repository preview.`;
  };

  const focusSourceInput = () => {
    root.querySelector('[data-field="sourceInput"]')?.focus();
  };

  const isClickableButton = (target) => {
    if (!target || !root.contains(target) || target.disabled) return false;
    return true;
  };

  const removeSelectedSkill = (target) => {
    if (!target.dataset.remove) return false;
    state.selected = state.selected.filter(
      (name) => name !== target.dataset.remove
    );
    render();
    return true;
  };

  const inspectInstalledSkill = (target) => {
    if (!target.dataset.inspect) return false;
    state.inspected = target.dataset.inspect;
    state.inspectorOpen = true;
    render();
    return true;
  };

  const previewSourceFile = (target) => {
    if (!target.dataset.file) return false;
    const source = target.dataset.repository;
    const skill = (REPOSITORIES[source] || state.installed).find(
      (candidate) => candidate.name === target.dataset.file
    );
    if (skill) showModal({ source, skill });
    return true;
  };

  const handleSkillClick = (target) => {
    if (removeSelectedSkill(target)) return true;
    if (inspectInstalledSkill(target)) return true;
    return previewSourceFile(target);
  };

  const actionManagesRendering = (action) =>
    action === "view-local" ||
    action === "review-source" ||
    action === "open-skill";

  const restoreModalOpener = (openerAction) => {
    root
      .querySelector(`[data-action="${openerAction || "review-source"}"]`)
      ?.focus();
  };

  const restoreActionFocus = (action, hadModal, openerAction) => {
    if (hadModal && !modal) restoreModalOpener(openerAction);
    if (action === "change-source") focusSourceInput();
  };

  const runAction = (action, target) => {
    const hadModal = Boolean(modal);
    const openerAction = modalOpener?.dataset.action;
    actions[action](target);
    if (actionManagesRendering(action)) return;
    render();
    restoreActionFocus(action, hadModal, openerAction);
  };

  const handleActionClick = (target) => {
    const action = target.dataset.action;
    if (!action || !actions[action]) return;
    runAction(action, target);
  };

  const wrapBackwardTab = (event, first, last) => {
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
      return true;
    }
    return false;
  };

  const wrapForwardTab = (event, first, last) => {
    if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  const trapModalFocus = (event) => {
    const focusable = [
      ...root.querySelectorAll(
        '.ext-dialog button:not(:disabled), .ext-dialog [tabindex="0"]'
      ),
    ];
    const first = focusable[0];
    const last = focusable.at(-1);
    if (wrapBackwardTab(event, first, last)) return;
    wrapForwardTab(event, first, last);
  };

  const closeModalFromKeyboard = (event) => {
    event.preventDefault();
    modal = null;
    render();
    restoreModalOpener(modalOpener?.dataset.action);
  };

  const handleModalKeydown = (event) => {
    if (event.key === "Escape") closeModalFromKeyboard(event);
    if (event.key === "Tab") trapModalFocus(event);
  };

  const isSearchShortcut = (event) =>
    (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";

  root.addEventListener(
    "input",
    (event) => {
      const field = event.target.dataset.field;
      if (!["sourceInput", "query", "filter"].includes(field)) return;
      state[field] = event.target.value;
      if (field === "query") state.page = 1;
      if (field !== "sourceInput") render(true);
    },
    { signal }
  );

  root.addEventListener(
    "change",
    (event) => {
      const target = event.target;
      if (changeSort(target)) return;
      changeSkillSelection(target);
    },
    { signal }
  );

  root.addEventListener(
    "submit",
    (event) => {
      if (!event.target.matches(".ext-source-form")) return;
      event.preventDefault();
      const source = state.sourceInput
        .trim()
        .replace(/^https:\/\/github\.com\//, "")
        .replace(/\.git\/?$/, "")
        .replace(/\/$/, "");
      state.sourceError = sourceValidationError(source);
      if (!state.sourceError) previewSource(source);
      render();
      if (state.sourceError) focusSourceInput();
    },
    { signal }
  );

  root.addEventListener(
    "click",
    (event) => {
      const target = event.target.closest("button");
      if (!isClickableButton(target)) return;
      if (handleSkillClick(target)) return;
      handleActionClick(target);
    },
    { signal }
  );

  root.addEventListener(
    "keydown",
    (event) => {
      if (modal) {
        handleModalKeydown(event);
        return;
      }
      if (isSearchShortcut(event)) {
        event.preventDefault();
        root.querySelector('[data-field="query"]')?.focus();
      }
    },
    { signal }
  );

  render();
  return () => {
    destroyed = true;
    controller.abort();
    root.replaceChildren();
  };
}
