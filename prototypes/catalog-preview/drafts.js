const initialDrafts = [
  {
    id: "release-notes",
    name: "release-notes",
    category: "writing",
    description: "Write release notes from merged pull requests.",
    detail:
      "Turn merged pull requests into release notes grouped by feature, fix and breaking change.",
    title: "Release notes",
    intro: "Use this skill when preparing a release from a range of Git tags.",
    sections: [
      {
        title: "Collect changes",
        steps: [
          "Find the previous release tag and list all pull requests merged since then.",
          "Exclude internal chores and dependency bumps with no user impact.",
        ],
      },
      {
        title: "Write the notes",
        text: "Group entries under Features, Fixes and Breaking changes. Start each entry with what changed for the user and link to the pull request.",
      },
    ],
    example: "Fixes / Keep draft edits when switching projects. #214",
  },
  {
    id: "schema-review",
    name: "schema-review",
    category: "development",
    description: "Flag breaking changes in database migrations.",
    detail:
      "Review database migrations for breaking changes, data loss and a safe rollback path.",
    title: "Schema review",
    intro: "Use this skill before shipping a database migration.",
    sections: [
      {
        title: "Review the migration",
        steps: [
          "Compare the proposed schema with the current schema.",
          "Flag dropped columns, changed types and new constraints that affect existing data.",
        ],
      },
      {
        title: "Plan a safe rollout",
        text: "Separate schema changes from application changes. Describe backfill, validation and rollback steps before deployment.",
      },
    ],
    example:
      "Breaking / Renaming users.name requires a compatibility migration.",
  },
  {
    id: "ticket-brief",
    name: "ticket-brief",
    category: "imported",
    description: "Summarize a ticket before planning work.",
    detail:
      "Turn a ticket into a concise brief with its goal, constraints and acceptance criteria.",
    title: "Ticket brief",
    intro: "Use this skill when starting work on a new ticket.",
    sections: [
      {
        title: "Understand the request",
        steps: [
          "Read the ticket and its linked context.",
          "Identify the user problem, expected outcome and open questions.",
        ],
      },
      {
        title: "Write the brief",
        text: "Summarize the goal, scope and acceptance criteria. Keep assumptions separate from confirmed requirements.",
      },
    ],
    example: "Goal / Keep draft edits when a user switches projects.",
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

const icon = (name) => {
  const paths = {
    pencil: "M3 21l1-5L17 3l4 4-13 13zM14 6l4 4",
    search: "M19 19l-4-4M17 10a7 7 0 1 1-14 0a7 7 0 1 1 14 0",
    plus: "M12 5v14M5 12h14",
    close: "M5 5l14 14M19 5L5 19",
    arrow: "M7 17L17 7M7 7h10v10",
    check: "M5 12l4 4L19 6",
  };
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
};

const wovenThreads = () =>
  `<svg class="sld-woven" viewBox="0 0 360 132" aria-hidden="true"><rect width="360" height="132" rx="14" fill="#E6EFFF"/>${Array.from({ length: 32 }, (_, index) => `<path d="M0 ${24 + index * 2.7} C95 ${-38 + index * 5} 105 ${156 - index * 3} 178 ${86 - index * 1.8} S278 ${-14 + index * 4.6} 360 ${39 + index * 2}" fill="none" stroke="${index % 4 === 0 ? "#113F92" : "#3476DF"}" stroke-width="1.3"/>`).join("")}</svg>`;

const styles = `
.sl-drafts{--sld-ink:#18202e;--sld-muted:#59677b;--sld-line:#dde3eb;--sld-blue:#135fce;color:var(--sld-ink);background:#f5f6fb;font-family:"Instrument Sans",system-ui,sans-serif;font-size:14px;font-weight:450;line-height:1.5;display:grid;grid-template-columns:minmax(0,1fr) 418px;min-height:100%;width:100%;isolation:isolate;-webkit-font-smoothing:antialiased}
.sl-drafts *{box-sizing:border-box}.sl-drafts button,.sl-drafts input,.sl-drafts textarea,.sl-drafts select{font:inherit}.sl-drafts button{cursor:pointer}.sl-drafts button:disabled{cursor:default;opacity:.5}.sl-drafts button:focus-visible,.sl-drafts input:focus-visible,.sl-drafts textarea:focus-visible,.sl-drafts select:focus-visible{outline:2px solid var(--sld-blue);outline-offset:3px}.sl-drafts h1,.sl-drafts h2,.sl-drafts h3,.sl-drafts p{margin:0}.sl-drafts .sld-mono{font-family:"IBM Plex Mono",ui-monospace,monospace}.sl-drafts .sld-muted{color:var(--sld-muted)}
.sl-drafts .sld-browser{margin:12px 0;background:white;border:1px solid #dfe4eb;border-radius:16px;padding:0 24px 32px;min-width:0;align-self:stretch}.sl-drafts .sld-toolbar{display:flex;align-items:center;justify-content:space-between;gap:16px;height:76px;border-bottom:1px solid var(--sld-line)}.sl-drafts .sld-search{display:flex;align-items:center;gap:10px;color:var(--sld-muted);min-width:0;flex:1}.sl-drafts .sld-search input{min-width:0;width:100%;max-width:235px;border:0;padding:7px 0;color:var(--sld-ink);background:none;font-size:15px}.sl-drafts .sld-search input::placeholder{color:var(--sld-muted);opacity:1}.sl-drafts kbd{font:11px/16px "IBM Plex Mono",ui-monospace,monospace;white-space:nowrap;border:1px solid var(--sld-line);border-radius:4px;padding:2px 5px}.sl-drafts .sld-primary{border:1px solid var(--sld-ink);border-radius:8px;background:var(--sld-ink);color:white;display:inline-flex;gap:6px;align-items:center;justify-content:center;padding:8px 12px;font-size:14px;font-weight:600;min-height:36px;white-space:nowrap}.sl-drafts .sld-primary:hover{background:#29374b}.sl-drafts .sld-heading{height:80px;display:flex;align-items:center;gap:14px}.sl-drafts h1{font-family:"Fraunces",Georgia,serif;font-size:32px;font-weight:500;letter-spacing:-1px;line-height:45px}.sl-drafts .sld-count{font:15px "IBM Plex Mono",ui-monospace,monospace;color:var(--sld-muted)}
.sl-drafts .sld-columns{height:38px;display:flex;align-items:center;justify-content:space-between;padding:0 16px;color:var(--sld-muted);font:11px/18px "IBM Plex Mono",ui-monospace,monospace}.sl-drafts .sld-sort{font:inherit;border:0;padding:8px 0;color:inherit;background:none}.sl-drafts .sld-row{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;text-align:left;min-height:68px;padding:10px 16px;border:0;border-bottom:1px solid var(--sld-line);background:white;color:var(--sld-ink)}.sl-drafts .sld-row:hover{background:#f4f7fc}.sl-drafts .sld-row[aria-pressed="true"]{background:#e6efff;border-color:transparent;border-radius:10px}.sl-drafts .sld-row[aria-pressed="true"] .sld-name{color:#144eab}.sl-drafts .sld-summary{display:flex;align-items:center;gap:14px;min-width:0}.sl-drafts .sld-draft-icon{width:34px;height:34px;background:#f3f6fa;border-radius:9px;display:grid;place-items:center;flex-shrink:0;color:var(--sld-muted)}.sl-drafts .sld-row[aria-pressed="true"] .sld-draft-icon{background:var(--sld-blue);color:white}.sl-drafts .sld-name{display:block;font:500 15px/22px "IBM Plex Mono",ui-monospace,monospace;overflow-wrap:anywhere}.sl-drafts .sld-description{display:block;color:var(--sld-muted);font-size:14px;line-height:21px}.sl-drafts .sld-category{font:13px/20px "IBM Plex Mono",ui-monospace,monospace;color:var(--sld-muted);flex-shrink:0}.sl-drafts .sld-pathbar{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:68px;padding-top:8px}.sl-drafts .sld-path{font:11px/18px "IBM Plex Mono",ui-monospace,monospace;color:var(--sld-muted);overflow-wrap:anywhere}.sl-drafts .sld-link{color:var(--sld-blue);background:none;border:0;padding:7px 0;white-space:nowrap;font-weight:600;font-size:14px}.sl-drafts .sld-link:hover{text-decoration:underline}.sl-drafts .sld-document{border:1px solid #dfe4eb;border-radius:12px;padding:22px;font-size:15px;line-height:23px}.sl-drafts .sld-document h2{font-family:"Fraunces",Georgia,serif;font-size:26px;font-weight:500;line-height:36px;margin-bottom:10px}.sl-drafts .sld-document h3{font-size:17px;line-height:25px;margin:12px 0 10px;font-weight:650}.sl-drafts .sld-document ol{padding-left:15px;margin:10px 0}.sl-drafts .sld-document li{padding-left:0;margin-bottom:10px}.sl-drafts .sld-example{background:#f5f6fb;border-radius:7px;padding:14px;margin-top:12px;font:13px/20px "IBM Plex Mono",ui-monospace,monospace;color:var(--sld-muted)}
.sl-drafts .sld-inspector{padding:0 28px 32px;min-width:0}.sl-drafts .sld-inspector-header{height:88px;display:flex;align-items:center;justify-content:space-between}.sl-drafts .sld-eyebrow{font:500 11px/18px "IBM Plex Mono",ui-monospace,monospace;color:var(--sld-muted);letter-spacing:1.4px}.sl-drafts .sld-icon-button{display:grid;place-items:center;border:0;border-radius:6px;color:var(--sld-muted);background:none;padding:4px}.sl-drafts .sld-icon-button:hover{background:#e6eaf2}.sl-drafts .sld-woven{display:block;width:100%;height:auto;aspect-ratio:360/132;border-radius:14px}.sl-drafts .sld-selected{padding:24px 0;display:grid;gap:10px}.sl-drafts .sld-selected h2{font:500 24px/34px "IBM Plex Mono",ui-monospace,monospace;letter-spacing:-.8px;overflow-wrap:anywhere}.sl-drafts .sld-selected p{color:var(--sld-muted);font-size:16px;line-height:24px}.sl-drafts .sld-destination{padding:22px 0;border-top:1px solid var(--sld-line);display:grid;gap:15px}.sl-drafts .sld-section-label{font:500 11px/18px "IBM Plex Mono",ui-monospace,monospace;color:var(--sld-muted)}.sl-drafts .sld-metadata{display:flex;align-items:baseline;justify-content:space-between;gap:16px}.sl-drafts .sld-metadata>span:first-child{color:var(--sld-muted)}.sl-drafts .sld-folder{font:13px/20px "IBM Plex Mono",ui-monospace,monospace;text-align:right;overflow-wrap:anywhere}.sl-drafts .sld-projection{border:0;border-top:1px solid var(--sld-line);padding:22px 0 0;margin:0;min-width:0}.sl-drafts .sld-projection-title{margin-bottom:14px}.sl-drafts .sld-option{display:flex;align-items:flex-start;gap:12px;border:1px solid #dfe4eb;border-radius:10px;background:white;padding:14px 15px;margin-bottom:14px;cursor:pointer;min-height:80px}.sl-drafts .sld-option:has(input:checked){background:#e6efff;border-color:var(--sld-blue)}.sl-drafts .sld-option input{margin:2px 0 0;width:16px;height:16px;accent-color:var(--sld-blue);flex-shrink:0}.sl-drafts .sld-option strong{display:block;font-size:15px;font-weight:650;margin-bottom:3px}.sl-drafts .sld-option:has(input:checked) strong{color:var(--sld-blue)}.sl-drafts .sld-option small{display:block;font-size:14px;color:var(--sld-muted);line-height:21px}.sl-drafts .sld-promote{width:100%;min-height:46px;margin-top:8px}.sl-drafts .sld-note{font-size:13px;line-height:20px;text-align:center;color:var(--sld-muted);margin-top:14px}.sl-drafts .sld-empty{text-align:center;padding:64px 16px;color:var(--sld-muted)}.sl-drafts .sld-empty h2{font-family:"Fraunces",Georgia,serif;font-size:24px;font-weight:500;color:var(--sld-ink);margin-bottom:8px}.sl-drafts .sld-inspector-empty{padding-top:88px}.sl-drafts .sld-banner{display:flex;gap:10px;align-items:center;padding:12px 14px;margin-top:16px;background:#e6efff;border:1px solid #bed3f7;border-radius:8px;color:#144eab}.sl-drafts .sld-banner .sld-link{margin-left:auto}
.sl-drafts dialog{width:min(600px,calc(100vw - 40px));max-height:calc(100vh - 64px);padding:26px;border:1px solid var(--sld-line);border-radius:16px;box-shadow:0 24px 80px #18202e26;color:var(--sld-ink);background:white}.sl-drafts dialog::backdrop{background:#18202e55;backdrop-filter:blur(3px)}.sl-drafts .sld-dialog-header{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-bottom:8px}.sl-drafts .sld-dialog-header h2{font-family:"Fraunces",Georgia,serif;font-size:26px;font-weight:500}.sl-drafts .sld-form{display:grid;gap:16px;margin-top:22px}.sl-drafts .sld-field{display:grid;gap:6px;font-weight:600}.sl-drafts .sld-field input,.sl-drafts .sld-field textarea,.sl-drafts .sld-field select{width:100%;padding:10px 12px;border:1px solid #cbd3df;border-radius:7px;color:var(--sld-ink);background:white;font-weight:400}.sl-drafts .sld-field textarea{min-height:96px;resize:vertical}.sl-drafts .sld-dialog-actions{display:flex;justify-content:flex-end;gap:12px;margin-top:8px}.sl-drafts .sld-secondary{border:1px solid var(--sld-line);background:white;border-radius:8px;padding:8px 14px;color:var(--sld-ink)}.sl-drafts .sld-code{white-space:pre-wrap;overflow-wrap:anywhere;padding:18px;background:#f5f6fb;border-radius:8px;font:12px/21px "IBM Plex Mono",ui-monospace,monospace;margin:20px 0 0}.sl-drafts .sld-form-error{color:#ae3028;font-size:13px}.sl-drafts .sld-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
@media(max-width:1150px){.sl-drafts{grid-template-columns:minmax(0,1fr) 350px}.sl-drafts .sld-inspector{padding-inline:20px}.sl-drafts .sld-category{max-width:110px;overflow-wrap:anywhere}.sl-drafts .sld-search kbd{display:none}.sl-drafts .sld-description{font-size:13px}.sl-drafts .sld-browser{padding-inline:20px}}
@media(max-width:850px){.sl-drafts{grid-template-columns:1fr}.sl-drafts .sld-browser{margin:12px}.sl-drafts .sld-inspector{padding:0 28px 30px}.sl-drafts .sld-inspector-header{height:60px}.sl-drafts .sld-woven{max-height:160px}.sl-drafts .sld-inspector-empty{padding:20px}.sl-drafts .sld-option{min-height:70px}}
@media(max-width:480px){.sl-drafts .sld-browser{padding-inline:14px}.sl-drafts .sld-toolbar{gap:8px}.sl-drafts .sld-search{gap:6px}.sl-drafts .sld-search input{font-size:12px}.sl-drafts .sld-primary{font-size:12px;padding-inline:8px}.sl-drafts .sld-row{padding-inline:8px}.sl-drafts .sld-summary{gap:8px}.sl-drafts .sld-category{font-size:10px;max-width:82px}.sl-drafts .sld-name{font-size:13px}.sl-drafts .sld-description{font-size:12px;line-height:18px}.sl-drafts .sld-pathbar{align-items:flex-start;padding-block:16px;min-height:60px}.sl-drafts .sld-document{padding:16px}.sl-drafts .sld-document h2{font-size:24px}.sl-drafts .sld-path{font-size:10px}.sl-drafts .sld-inspector{padding-inline:26px}}
`;

const renderDocument = (draft) =>
  `<h2>${escapeHtml(draft.title)}</h2><p class="sld-muted">${escapeHtml(draft.intro)}</p>${draft.sections.map((section) => `<h3>${escapeHtml(section.title)}</h3>${section.steps ? `<ol>${section.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}</ol>` : `<p>${escapeHtml(section.text)}</p>`}`).join("")}<div class="sld-example">${escapeHtml(draft.example)}</div>`;

const toMarkdown = (draft) =>
  `---\nname: ${draft.name}\ndescription: ${JSON.stringify(draft.description)}\n---\n\n# ${draft.title}\n\n${draft.intro}\n\n${draft.sections.map((section) => `## ${section.title}\n\n${section.steps ? section.steps.map((step, index) => `${index + 1}. ${step}`).join("\n") : section.text}`).join("\n\n")}\n\n${draft.example}\n`;

export default function mount(root, ctx) {
  const sharedState = ctx.state;
  sharedState.draftsDemo ??= {
    items: structuredClone(initialDrafts),
    selectedId: "release-notes",
    projection: "active",
  };
  sharedState.promotedSkills ??= [];
  const demo = sharedState.draftsDemo;
  const controller = new AbortController();
  let query = "";
  let sortDirection = null;
  let inspectorOpen = true;
  let promotionMessage = "";
  let promotionError = "";
  let dialogOpener = null;
  const instance = document.createElement("section");
  instance.className = "sl-drafts";
  instance.setAttribute("aria-label", "Draft skills");
  root.replaceChildren(instance);

  const visibleDrafts = () => {
    const normalizedQuery = query.trim().toLowerCase();
    const drafts = demo.items.filter((draft) =>
      `${draft.name} ${draft.description} ${draft.category}`
        .toLowerCase()
        .includes(normalizedQuery)
    );
    return sortDirection
      ? drafts.sort(
          (left, right) => sortDirection * left.name.localeCompare(right.name)
        )
      : drafts;
  };

  const selectedDraft = () =>
    demo.items.find((draft) => draft.id === demo.selectedId);

  const notifyChange = () =>
    root.dispatchEvent(
      new CustomEvent("drafts:change", {
        bubbles: true,
        detail: {
          drafts: demo.items,
          promotion: sharedState.draftPromotion ?? null,
        },
      })
    );

  const emptyInspector = () =>
    `<aside class="sld-inspector sld-inspector-empty"><div class="sld-empty"><h2>${demo.items.length ? "Select a draft" : "Ready for something new"}</h2><p>${demo.items.length ? "Choose a skill to review its content and promotion settings." : "New drafts will appear here for review."}</p></div></aside>`;

  const renderInspector = (draft) => {
    if (!draft || !inspectorOpen) return emptyInspector();
    return `<aside class="sld-inspector" aria-label="Draft details"><div class="sld-inspector-header"><span class="sld-eyebrow">DRAFT DETAILS</span><button class="sld-icon-button" data-action="close-inspector" aria-label="Close draft details">${icon("close")}</button></div>${wovenThreads()}<div class="sld-selected"><h2>${escapeHtml(draft.name)}</h2><p>${escapeHtml(draft.detail)}</p></div><div class="sld-destination"><h3 class="sld-section-label">AFTER PROMOTION</h3><div class="sld-metadata"><span>Source</span><span>Custom</span></div><div class="sld-metadata"><span>Folder</span><span class="sld-folder">skills/${escapeHtml(draft.category)}/${escapeHtml(draft.name)}</span></div></div><fieldset class="sld-projection" aria-label="Global projection"><div class="sld-section-label sld-projection-title">GLOBAL PROJECTION</div>${["active", "off"].map((projection) => `<label class="sld-option"><input type="radio" name="draft-projection" value="${projection}" ${demo.projection === projection ? "checked" : ""}/><span><strong>${projection === "active" ? "Active" : "Off"}</strong><small>${projection === "active" ? "Make available to agents on this Mac." : "Save in Global skills without enabling it."}</small></span></label>`).join("")}</fieldset><button class="sld-primary sld-promote" data-action="promote">${demo.projection === "active" ? "Promote and activate" : "Promote to Global skills"}</button>${promotionErrorMarkup()}<div class="sld-note">Leaves Drafts. Project files stay unchanged.</div></aside>`;
  };

  const promotionErrorMarkup = () =>
    promotionError
      ? `<p class="sld-form-error" role="alert" data-promotion-error tabindex="-1">${escapeHtml(promotionError)}</p>`
      : "";
  const promotionConflicts = (draft) =>
    [
      ...(sharedState.skills ?? []),
      ...(sharedState.importedSkills ?? []),
      ...sharedState.promotedSkills,
    ].some((skill) => skill.name === draft.name);
  const reportPromotionConflict = (draft) => {
    promotionError = `${draft.name} already exists in Global skills. Your draft is unchanged; choose a different name for a new draft.`;
    render();
    instance.querySelector("[data-promotion-error]")?.focus();
  };

  const promotionBanner = () =>
    promotionMessage
      ? `<div class="sld-banner" role="status">${icon("check")}<span>${escapeHtml(promotionMessage)}</span><button class="sld-link" data-action="global">View in Global skills ${icon("arrow")}</button></div>`
      : "";
  const sortHeading = () =>
    `<div class="sld-columns"><button class="sld-sort" data-action="sort" aria-label="${sortDirection === 1 ? "Sort skills descending" : "Sort skills ascending"}">SKILL ${sortDirection === -1 ? "↓" : "↑"}</button><span>CATEGORY</span></div>`;
  const emptyDraftCopy = () =>
    query
      ? {
          title: "No drafts found",
          text: "Try a different name or category.",
          action: "clear-search",
          button: "Clear search",
        }
      : {
          title: "All drafts reviewed",
          text: "Promoted skills are saved in Global skills.",
          action: "add",
          button: "Create a new draft",
        };
  const emptyDraftsMarkup = () => {
    const copy = emptyDraftCopy();
    return `<div class="sld-empty"><h2>${copy.title}</h2><p>${copy.text}</p><button class="sld-link" data-action="${copy.action}">${copy.button}</button></div>`;
  };
  const renderDraftList = (visible) =>
    visible
      .map(
        (item) =>
          `<button class="sld-row" data-draft="${escapeHtml(item.id)}" aria-pressed="${item.id === demo.selectedId && inspectorOpen}"><span class="sld-summary"><span class="sld-draft-icon">${icon("pencil")}</span><span><span class="sld-name">${escapeHtml(item.name)}</span><span class="sld-description">${escapeHtml(item.description)}</span></span></span><span class="sld-category">${escapeHtml(item.category)}</span></button>`
      )
      .join("") || emptyDraftsMarkup();

  const render = () => {
    const draft = selectedDraft();
    const visible = visibleDrafts();
    instance.innerHTML = `<style>${styles}</style><div class="sld-browser"><div class="sld-toolbar"><label class="sld-search">${icon("search")}<span class="sld-sr-only">Search drafts or categories</span><input type="search" data-role="search" placeholder="Search drafts or categories" value="${escapeHtml(query)}" autocomplete="off"/><kbd>⌘ K</kbd></label><button class="sld-primary" data-action="add">${icon("plus")} Add skill</button></div><div class="sld-heading"><h1>Drafts</h1><span class="sld-count" aria-label="${demo.items.length} drafts">${demo.items.length}</span></div>${promotionBanner()}${sortHeading()}<div class="sld-list" aria-label="Draft skills">${renderDraftList(visible)}</div>${draft ? `<div class="sld-pathbar"><span class="sld-path">drafts/skills/${escapeHtml(draft.category)}/${escapeHtml(draft.name)}/SKILL.md</span><button class="sld-link" data-action="open-file">Open file ↗</button></div><article class="sld-document" aria-label="Skill document">${renderDocument(draft)}</article>` : ""}</div>${renderInspector(draft)}<dialog aria-labelledby="sld-dialog-title"></dialog>`;
  };

  const openDialog = (content) => {
    dialogOpener = document.activeElement;
    const dialog = instance.querySelector("dialog");
    dialog.innerHTML = content;
    dialog.showModal();
    dialog.addEventListener(
      "close",
      () => dialogOpener?.isConnected && dialogOpener.focus(),
      { once: true, signal: controller.signal }
    );
  };

  const closeDialog = () => instance.querySelector("dialog").close();

  const nextDraftId = () => demo.items[0]?.id ?? null;
  const selectDraft = (id) => {
    promotionError = "";
    demo.selectedId = id;
    inspectorOpen = true;
    demo.projection = "active";
    render();
    instance.querySelector(`[data-draft="${CSS.escape(id)}"]`)?.focus();
  };
  const draftButtonFor = (event) => {
    const button = event.target.closest("button");
    return button && instance.contains(button) ? button : null;
  };
  const draftFormError = (name, description, duplicate) => {
    if (duplicate) return "A skill with this name already exists in the demo.";
    if (!name || !description) return "Enter a skill name and description.";
    return "";
  };
  const isSearchShortcut = (event) =>
    (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";

  const actions = {
    add: () =>
      openDialog(
        `<div class="sld-dialog-header"><h2 id="sld-dialog-title">Create a draft</h2><button class="sld-icon-button" data-action="close-dialog" aria-label="Close dialog">${icon("close")}</button></div><p class="sld-muted">Start a local demo draft. Review it before adding it to Global skills.</p><form class="sld-form" data-role="create-draft"><label class="sld-field">Skill name<input name="name" placeholder="my-new-skill" pattern="[a-z0-9]+(-[a-z0-9]+)*" maxlength="64" required title="Use lowercase letters, numbers and single hyphens." autofocus/></label><label class="sld-field">Category<select name="category"><option value="writing">writing</option><option value="development">development</option><option value="imported">imported</option></select></label><label class="sld-field">Description<textarea name="description" placeholder="What should this skill help you do?" maxlength="240" required></textarea></label><p class="sld-form-error" role="alert"></p><div class="sld-dialog-actions"><button type="button" class="sld-secondary" data-action="close-dialog">Cancel</button><button type="submit" class="sld-primary">Create draft</button></div></form>`
      ),
    "close-dialog": closeDialog,
    "close-inspector": () => {
      const isNarrow =
        document.defaultView.matchMedia("(max-width: 850px)").matches;
      inspectorOpen = false;
      if (
        isNarrow &&
        !visibleDrafts().some((draft) => draft.id === demo.selectedId)
      )
        query = "";
      render();
      const selectedRow = instance.querySelector(
        `[data-draft="${CSS.escape(demo.selectedId)}"]`
      );
      if (isNarrow) {
        selectedRow?.focus({ preventScroll: true });
        selectedRow?.scrollIntoView({
          block: "center",
          inline: "nearest",
          behavior: "instant",
        });
      } else {
        selectedRow?.focus();
      }
    },
    "clear-search": () => {
      query = "";
      render();
      instance.querySelector('[data-role="search"]').focus();
    },
    sort: () => {
      sortDirection = sortDirection === 1 ? -1 : 1;
      render();
      instance.querySelector('[data-action="sort"]').focus();
    },
    global: () => ctx.navigate("global"),
    "open-file": () => {
      const draft = selectedDraft();
      if (draft)
        openDialog(
          `<div class="sld-dialog-header"><h2 id="sld-dialog-title">SKILL.md</h2><button class="sld-icon-button" data-action="close-dialog" aria-label="Close dialog">${icon("close")}</button></div><p class="sld-path">drafts/skills/${escapeHtml(draft.category)}/${escapeHtml(draft.name)}/SKILL.md</p><p class="sld-muted">Read-only demo file preview. No local file is opened.</p><pre class="sld-code">${escapeHtml(toMarkdown(draft))}</pre>`
        );
    },
    promote: () => {
      const draft = selectedDraft();
      if (!draft) return;
      if (promotionConflicts(draft)) {
        reportPromotionConflict(draft);
        return;
      }
      const promoted = {
        ...structuredClone(draft),
        source: "Custom",
        projection: demo.projection,
        folder: `skills/${draft.category}/${draft.name}`,
      };
      sharedState.promotedSkills = [
        ...sharedState.promotedSkills.filter((skill) => skill.id !== draft.id),
        promoted,
      ];
      sharedState.draftPromotion = promoted;
      sharedState.selectedSkill = draft.id;
      demo.items = demo.items.filter((item) => item.id !== draft.id);
      demo.selectedId = nextDraftId();
      promotionMessage = `${draft.name} ${demo.projection === "active" ? "promoted and activated." : "promoted with projection off."}`;
      demo.projection = "active";
      notifyChange();
      render();
      ctx.navigate("global");
    },
  };

  instance.addEventListener(
    "click",
    (event) => {
      const button = draftButtonFor(event);
      if (!button) return;
      if (button.dataset.draft) {
        selectDraft(button.dataset.draft);
        return;
      }
      actions[button.dataset.action]?.();
    },
    { signal: controller.signal }
  );

  instance.addEventListener(
    "input",
    (event) => {
      if (event.target.dataset.role !== "search") return;
      query = event.target.value;
      render();
      instance.querySelector('[data-role="search"]').focus();
    },
    { signal: controller.signal }
  );

  instance.addEventListener(
    "change",
    (event) => {
      if (event.target.name !== "draft-projection") return;
      demo.projection = event.target.value;
      const promoteButton = instance.querySelector('[data-action="promote"]');
      promoteButton.textContent =
        demo.projection === "active"
          ? "Promote and activate"
          : "Promote to Global skills";
    },
    { signal: controller.signal }
  );

  instance.addEventListener(
    "submit",
    (event) => {
      if (event.target.dataset.role !== "create-draft") return;
      event.preventDefault();
      const form = event.target;
      const values = new FormData(form);
      const name = String(values.get("name")).trim();
      const description = String(values.get("description")).trim();
      const category = String(values.get("category"));
      const duplicate = [...demo.items, ...sharedState.promotedSkills].some(
        (skill) => skill.name === name
      );
      const error = draftFormError(name, description, duplicate);
      if (error) {
        form.querySelector('[role="alert"]').textContent = error;
        return;
      }
      demo.items.push({
        id: name,
        name,
        category,
        description,
        detail: description,
        title: name.split("-").join(" "),
        intro: description,
        sections: [
          {
            title: "Instructions",
            text: "Describe the steps this skill should follow. This is a new demo draft, ready for review.",
          },
        ],
        example: "Review this draft before promoting it to Global skills.",
      });
      demo.selectedId = name;
      promotionError = "";
      demo.projection = "active";
      query = "";
      inspectorOpen = true;
      closeDialog();
      notifyChange();
      render();
      instance.querySelector(`[data-draft="${CSS.escape(name)}"]`)?.focus();
    },
    { signal: controller.signal }
  );

  document.addEventListener(
    "keydown",
    (event) => {
      if (
        isSearchShortcut(event) &&
        instance.isConnected &&
        !instance.querySelector("dialog[open]")
      ) {
        event.preventDefault();
        instance.querySelector('[data-role="search"]').focus();
      }
    },
    { signal: controller.signal }
  );

  render();
  return () => {
    controller.abort();
    instance.remove();
  };
}
