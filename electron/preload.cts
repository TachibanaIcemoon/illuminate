import { contextBridge, ipcRenderer } from "electron";
import type { AIProgress, IlluminateAPI, unifiedSkillsChannels } from "../src/shared/ipc.js";
import type { literatureChannels } from "../src/shared/literature/types.js";
import type { LibraryData } from "../src/shared/models.js";

const channels = {
  libraryLoad: "library:load",
  libraryRecoverIndex: "library:recover-index",
  librarySave: "library:save",
  libraryImportPDFs: "library:import-pdfs",
  libraryRemovePaper: "library:remove-paper",
  libraryRevealDataFolder: "library:reveal-data-folder",
  libraryChanged: "library:changed",
  pdfRead: "pdf:read",
  pdfAddHighlights: "pdf:add-highlights",
  pdfRemoveHighlights: "pdf:remove-highlights",
  pdfExport: "pdf:export",
  pdfOpen: "pdf:open",
  credentialsRead: "credentials:read",
  credentialsWrite: "credentials:write",
  settingsSave: "settings:save",
  aiGenerate: "ai:generate",
  voiceArm: "voice:arm",
  voiceLocalAvailable: "voice:local-available",
  voiceTranscribe: "voice:transcribe",
  voiceCancel: "voice:cancel",
  aiProgress: "ai:progress",
  aiCancel: "ai:cancel",
  researchSearch: "research:search",
  citationSearch: "citation:search",
  citationExpand: "citation:expand",
  researchGithubReadme: "research:github-readme",
  appVersion: "app:version",
  appView: "app:view-action",
  updateStatus: "update:status",
  updateAction: "update:action",
  updateChanged: "update:changed",
  appShowMenu: "app:show-menu",
  atomicPerform: "atomic:perform",
  atomicCapabilities: "atomic:capabilities",
  atomicCancel: "atomic:cancel",
  wavefunctionStatus: "wavefunction:status",
  wavefunctionConfigure: "wavefunction:configure",
  wavefunctionCalculate: "wavefunction:calculate",
  wavefunctionBader: "wavefunction:bader",
  wavefunctionCancel: "wavefunction:cancel",
} as const;

const literatureChannelMap = {
  campusStatus: "literature:campus-status",
  campusLogin: "literature:campus-login",
  campusLogout: "literature:campus-logout",
  saveCampusAccount: "literature:save-campus-account",
  enableCampusAccount: "literature:enable-campus-account",
  bindFudanUIS: "literature:bind-fudan-uis",
  forgetCampusAccount: "literature:forget-campus-account",
  signInCampusAccount: "literature:sign-in-campus-account",
  pickCampusLoginPage: "literature:pick-campus-login-page",
  revealTaskFile: "literature:reveal-task-file",
  environment: "literature:environment",
  saveAdapterSettings: "literature:save-adapter-settings",
  pickDownloadDirectory: "literature:pick-download-directory",
  pickCliExecutable: "literature:pick-cli-executable",
  setConfigKey: "literature:set-config-key",
  unsetConfigKey: "literature:unset-config-key",
  testConfigKey: "literature:test-config-key",
  checkUpdates: "literature:check-updates",
  installOrUpdateCli: "literature:install-or-update-cli",
  installSchoolExtension: "literature:install-school-extension",
  configureSchool: "literature:configure-school",
  listCarsiSchools: "literature:list-carsi-schools",
  testSchoolLogin: "literature:test-school-login",
  openExternalSettings: "literature:open-external-settings",
  failuresReport: "literature:failures-report",
  listRecords: "literature:list-records",
  searchHistory: "literature:search-history",
  clearSearchHistory: "literature:clear-search-history",
  search: "literature:search",
  publicLookup: "literature:public-lookup",
  publicFetchPdf: "literature:public-fetch-pdf",
  publicSnowball: "literature:public-snowball",
  publicVerifyBibliography: "literature:public-verify-bibliography",
  verifyDois: "literature:verify-dois",
  snippets: "literature:snippets",
  metrics: "literature:metrics",
  citations: "literature:citations",
  enqueueDownload: "literature:enqueue-download",
  cancelDownload: "literature:cancel-download",
  retryDownload: "literature:retry-download",
  listDownloads: "literature:list-downloads",
  onDownloadEvent: "literature:download-event",
  discoverOaSupplements: "literature:discover-oa-supplements",
  downloadOaSupplement: "literature:download-oa-supplement",
  attachSupplements: "literature:attach-supplements",
  revealFile: "literature:reveal-file",
  openInPreview: "literature:open-in-preview",
  zoteroStatus: "literature:zotero-status",
  zoteroOpen: "literature:zotero-open",
  zoteroAllow: "literature:zotero-allow",
  zoteroCollectionsAndTags: "literature:zotero-collections-tags",
  zoteroItems: "literature:zotero-items",
  zoteroItemDetail: "literature:zotero-item-detail",
  zoteroDuplicates: "literature:zotero-duplicates",
  zoteroExport: "literature:zotero-export",
  zoteroPreviewSave: "literature:zotero-preview-save",
  zoteroCommitSave: "literature:zotero-commit-save",
  zoteroPreviewEdit: "literature:zotero-preview-edit",
  zoteroCommitEdit: "literature:zotero-commit-edit",
  lookupZoteroPreviewSync: "literature:lookup-zotero-preview-sync",
  lookupZoteroCommitSync: "literature:lookup-zotero-commit-sync",
} as const satisfies typeof literatureChannels;

const unifiedSkillsChannelMap = {
  loadProjectSnapshot: "unified-skills:load-project-snapshot",
  saveDesign: "unified-skills:save-design",
  saveSpectrumResult: "unified-skills:save-spectrum-result",
  saveSeparation: "unified-skills:save-separation",
  saveCampaign: "unified-skills:save-campaign",
  saveTask: "unified-skills:save-task",
  saveExperiment: "unified-skills:save-experiment",
  probeOptimizationEngines: "unified-skills:probe-optimization-engines",
  runOptimizationCalculation: "unified-skills:run-optimization-calculation",
  migrateLegacyProjectData: "unified-skills:migrate-legacy-project-data",
} as const satisfies typeof unifiedSkillsChannels;

const api: IlluminateAPI = {
  voice: {
    localAvailable: () => ipcRenderer.invoke(channels.voiceLocalAvailable),
    arm: (id,engine) => ipcRenderer.invoke(channels.voiceArm, id, engine),
    transcribe: (id, pcm, engine) => ipcRenderer.invoke(channels.voiceTranscribe, id, pcm, engine),
    cancel: id => ipcRenderer.invoke(channels.voiceCancel, id),
  },
  unifiedSkills: {
    loadProjectSnapshot: (projectId) =>
      ipcRenderer.invoke(unifiedSkillsChannelMap.loadProjectSnapshot, projectId),
    saveDesign: (projectId, design) =>
      ipcRenderer.invoke(unifiedSkillsChannelMap.saveDesign, projectId, design),
    saveSpectrumResult: (projectId, result) =>
      ipcRenderer.invoke(unifiedSkillsChannelMap.saveSpectrumResult, projectId, result),
    saveSeparation: (projectId, separation) =>
      ipcRenderer.invoke(unifiedSkillsChannelMap.saveSeparation, projectId, separation),
    saveCampaign: (projectId, campaign) =>
      ipcRenderer.invoke(unifiedSkillsChannelMap.saveCampaign, projectId, campaign),
    saveTask: (projectId, task) =>
      ipcRenderer.invoke(unifiedSkillsChannelMap.saveTask, projectId, task),
    saveExperiment: (projectId, experiment) =>
      ipcRenderer.invoke(unifiedSkillsChannelMap.saveExperiment, projectId, experiment),
    probeOptimizationEngines: () =>
      ipcRenderer.invoke(unifiedSkillsChannelMap.probeOptimizationEngines),
    runOptimizationCalculation: (request) =>
      ipcRenderer.invoke(unifiedSkillsChannelMap.runOptimizationCalculation, request),
    migrateLegacyProjectData: (projectId) =>
      ipcRenderer.invoke(unifiedSkillsChannelMap.migrateLegacyProjectData, projectId),
  },
  literature: {
    environment: (options) => ipcRenderer.invoke(literatureChannelMap.environment, options),
    campusStatus: () => ipcRenderer.invoke(literatureChannelMap.campusStatus),
    campusLogin: (profile, doi) => ipcRenderer.invoke(literatureChannelMap.campusLogin, profile, doi),
    campusLogout: () => ipcRenderer.invoke(literatureChannelMap.campusLogout),
    saveCampusAccount: (input) => ipcRenderer.invoke(literatureChannelMap.saveCampusAccount, input),
    enableCampusAccount: (enabled) => ipcRenderer.invoke(literatureChannelMap.enableCampusAccount, enabled),
    bindFudanUIS: () => ipcRenderer.invoke(literatureChannelMap.bindFudanUIS),
    forgetCampusAccount: () => ipcRenderer.invoke(literatureChannelMap.forgetCampusAccount),
    signInCampusAccount: () => ipcRenderer.invoke(literatureChannelMap.signInCampusAccount),
    pickCampusLoginPage: portal => ipcRenderer.invoke(literatureChannelMap.pickCampusLoginPage, portal),
    revealTaskFile: id => ipcRenderer.invoke(literatureChannelMap.revealTaskFile,id),
    saveAdapterSettings: (patch) => ipcRenderer.invoke(literatureChannelMap.saveAdapterSettings, patch),
    pickDownloadDirectory: () => ipcRenderer.invoke(literatureChannelMap.pickDownloadDirectory),
    pickCliExecutable: () => ipcRenderer.invoke(literatureChannelMap.pickCliExecutable),
    setConfigKey: (key, value) => ipcRenderer.invoke(literatureChannelMap.setConfigKey, key, value),
    unsetConfigKey: (key) => ipcRenderer.invoke(literatureChannelMap.unsetConfigKey, key),
    testConfigKey: (key) => ipcRenderer.invoke(literatureChannelMap.testConfigKey, key),
    checkUpdates: () => ipcRenderer.invoke(literatureChannelMap.checkUpdates),
    installOrUpdateCli: (action) => ipcRenderer.invoke(literatureChannelMap.installOrUpdateCli, action),
    installSchoolExtension: (options) => ipcRenderer.invoke(literatureChannelMap.installSchoolExtension, options),
    configureSchool: (request) => ipcRenderer.invoke(literatureChannelMap.configureSchool, request),
    listCarsiSchools: (keyword) => ipcRenderer.invoke(literatureChannelMap.listCarsiSchools, keyword),
    testSchoolLogin: (doi) => ipcRenderer.invoke(literatureChannelMap.testSchoolLogin, doi),
    openExternalSettings: (page) => ipcRenderer.invoke(literatureChannelMap.openExternalSettings, page),
    failuresReport: () => ipcRenderer.invoke(literatureChannelMap.failuresReport),
    listRecords: () => ipcRenderer.invoke(literatureChannelMap.listRecords),
    searchHistory: () => ipcRenderer.invoke(literatureChannelMap.searchHistory),
    clearSearchHistory: () => ipcRenderer.invoke(literatureChannelMap.clearSearchHistory),
    search: (request) => ipcRenderer.invoke(literatureChannelMap.search, request),
    publicLookup: (request) => ipcRenderer.invoke(literatureChannelMap.publicLookup, request),
    publicFetchPdf: (request) => ipcRenderer.invoke(literatureChannelMap.publicFetchPdf, request),
    publicSnowball: (request) => ipcRenderer.invoke(literatureChannelMap.publicSnowball, request),
    publicVerifyBibliography: (request) =>
      ipcRenderer.invoke(literatureChannelMap.publicVerifyBibliography, request),
    verifyDois: (dois) => ipcRenderer.invoke(literatureChannelMap.verifyDois, dois),
    snippets: (request) => ipcRenderer.invoke(literatureChannelMap.snippets, request),
    metrics: (request) => ipcRenderer.invoke(literatureChannelMap.metrics, request),
    citations: (request) => ipcRenderer.invoke(literatureChannelMap.citations, request),
    enqueueDownload: (request) => ipcRenderer.invoke(literatureChannelMap.enqueueDownload, request),
    cancelDownload: (taskId) => ipcRenderer.invoke(literatureChannelMap.cancelDownload, taskId),
    retryDownload: (taskId, useEntitledAccess) => ipcRenderer.invoke(literatureChannelMap.retryDownload, taskId, useEntitledAccess),
    listDownloads: () => ipcRenderer.invoke(literatureChannelMap.listDownloads),
    onDownloadEvent: (listener) => {
      const callback = (_event: Electron.IpcRendererEvent, detail: Parameters<typeof listener>[0]) => listener(detail);
      ipcRenderer.on(literatureChannelMap.onDownloadEvent, callback);
      return () => ipcRenderer.removeListener(literatureChannelMap.onDownloadEvent, callback);
    },
    discoverOaSupplements: (recordId) => ipcRenderer.invoke(literatureChannelMap.discoverOaSupplements, recordId),
    downloadOaSupplement: (request) => ipcRenderer.invoke(literatureChannelMap.downloadOaSupplement, request),
    attachSupplements: (request) => ipcRenderer.invoke(literatureChannelMap.attachSupplements, request),
    revealFile: (filePath) => ipcRenderer.invoke(literatureChannelMap.revealFile, filePath),
    openInPreview: (request) => ipcRenderer.invoke(literatureChannelMap.openInPreview, request),
    zoteroStatus: () => ipcRenderer.invoke(literatureChannelMap.zoteroStatus),
    zoteroOpen: () => ipcRenderer.invoke(literatureChannelMap.zoteroOpen),
    zoteroAllow: () => ipcRenderer.invoke(literatureChannelMap.zoteroAllow),
    zoteroCollectionsAndTags: () => ipcRenderer.invoke(literatureChannelMap.zoteroCollectionsAndTags),
    zoteroItems: (options) => ipcRenderer.invoke(literatureChannelMap.zoteroItems, options),
    zoteroItemDetail: (item) => ipcRenderer.invoke(literatureChannelMap.zoteroItemDetail, item),
    zoteroDuplicates: (collection) => ipcRenderer.invoke(literatureChannelMap.zoteroDuplicates, collection),
    zoteroExport: (request) => ipcRenderer.invoke(literatureChannelMap.zoteroExport, request),
    zoteroPreviewSave: (request) => ipcRenderer.invoke(literatureChannelMap.zoteroPreviewSave, request),
    zoteroCommitSave: (approvalToken) => ipcRenderer.invoke(literatureChannelMap.zoteroCommitSave, approvalToken),
    zoteroPreviewEdit: (request) => ipcRenderer.invoke(literatureChannelMap.zoteroPreviewEdit, request),
    zoteroCommitEdit: (approvalToken) => ipcRenderer.invoke(literatureChannelMap.zoteroCommitEdit, approvalToken),
    lookupZoteroPreviewSync: (request) =>
      ipcRenderer.invoke(literatureChannelMap.lookupZoteroPreviewSync, request),
    lookupZoteroCommitSync: (approvalToken) =>
      ipcRenderer.invoke(literatureChannelMap.lookupZoteroCommitSync, approvalToken),
  },
  terminal: {
    profiles: () => ipcRenderer.invoke("terminal:profiles"),
    saveProfile: (profile) => ipcRenderer.invoke("terminal:save-profile", profile),
    removeProfile: (id) => ipcRenderer.invoke("terminal:remove-profile", id),
    selectKey: () => ipcRenderer.invoke("terminal:select-key"),
    open: (request) => ipcRenderer.invoke("terminal:open", request),
    input: (id, text) => ipcRenderer.invoke("terminal:input", id, text),
    resize: (id, columns, rows) => ipcRenderer.invoke("terminal:resize", id, columns, rows),
    close: (id) => ipcRenderer.invoke("terminal:close", id),
    focus: (active) => ipcRenderer.invoke("terminal:focus", active),
    onEvent: (listener) => {
      const callback = (_event: Electron.IpcRendererEvent, detail: Parameters<typeof listener>[0]) => listener(detail);
      ipcRenderer.on("terminal:event", callback);
      return () => ipcRenderer.removeListener("terminal:event", callback);
    },
    copy: (text) => ipcRenderer.invoke("terminal:copy", text),
    paste: () => ipcRenderer.invoke("terminal:paste"),
    listFiles: (id, path) => ipcRenderer.invoke("terminal:list-files", id, path),
    upload: (id, path) => ipcRenderer.invoke("terminal:upload", id, path),
    download: (id, file) => ipcRenderer.invoke("terminal:download", id, file),
    makeDirectory: (id, parent, name) => ipcRenderer.invoke("terminal:make-directory", id, parent, name),
    renameFile: (id, dir, from, to) => ipcRenderer.invoke("terminal:rename-file", id, dir, from, to),
    cancelTransfer: (id) => ipcRenderer.invoke("terminal:cancel-transfer", id),
    listSessions: () => ipcRenderer.invoke("terminal:list-sessions"),
    readOutput: (id, maxChars) => ipcRenderer.invoke("terminal:read-output", id, maxChars),
    execute: (request) => ipcRenderer.invoke("terminal:execute", request),
  },
  hplc: {
    list: () => ipcRenderer.invoke("hplc:list"),
    get: (id) => ipcRenderer.invoke("hplc:get", id),
    pick: (mode) => ipcRenderer.invoke("hplc:pick", mode),
    drop: (files) => ipcRenderer.invoke("hplc:drop", files),
    onProgress: (listener) => {
      const callback = (_event: Electron.IpcRendererEvent, progress: Parameters<typeof listener>[0]) => listener(progress);
      ipcRenderer.on("hplc:progress", callback);
      return () => ipcRenderer.removeListener("hplc:progress", callback);
    },
    save: (id, revision, config) => ipcRenderer.invoke("hplc:save", id, revision, config),
    calibration: (id, revision, input) => ipcRenderer.invoke("hplc:calibration", id, revision, input),
    useCurve: (id, revision, source, curve) => ipcRenderer.invoke("hplc:use-curve", id, revision, source, curve),
    export: (ids, kind, chart) => ipcRenderer.invoke("hplc:export", ids, kind, chart),
    original: (id, file) => ipcRenderer.invoke("hplc:original", id, file),
    referenceWorkbook: () => ipcRenderer.invoke("hplc:reference-workbook"),
    statisticsSettings: (id) => ipcRenderer.invoke("hplc:statistics-settings", id),
    saveStatisticsPreset: (value) => ipcRenderer.invoke("hplc:save-statistics-preset", value),
    selectStatisticsPreset: (id, preset) => ipcRenderer.invoke("hplc:select-statistics-preset", id, preset),
  },
  reaction: {
    list: () => ipcRenderer.invoke("reaction:list"),
    get: (projectId) => ipcRenderer.invoke("reaction:get", projectId),
    create: (input) => ipcRenderer.invoke("reaction:create", input),
    apply: (projectId, revision, command) => ipcRenderer.invoke("reaction:apply", projectId, revision, command),
    restore: (text) => ipcRenderer.invoke("reaction:restore", text),
    agent: (projectId, revision, request) => ipcRenderer.invoke("reaction:agent", projectId, revision, request),
    cancelAgent: (projectId) => ipcRenderer.invoke("reaction:cancel-agent", projectId),
    export: (name, kind, bytes) => ipcRenderer.invoke("reaction:export", name, kind, bytes),
  },
  projectFiles: {
    list: (projectID, directory) => ipcRenderer.invoke("project-files:list", projectID, directory),
    read: (projectID, path) => ipcRenderer.invoke("project-files:read", projectID, path),
    write: (projectID, path, bytes) => ipcRenderer.invoke("project-files:write", projectID, path, bytes),
    importFiles: (projectID) => ipcRenderer.invoke("project-files:import", projectID),
    reveal: (projectID) => ipcRenderer.invoke("project-files:reveal", projectID),
    getLocalFolder: (projectID) => ipcRenderer.invoke("project-files:get-local-folder", projectID),
    pickLocalFolder: (projectID) => ipcRenderer.invoke("project-files:pick-local-folder", projectID),
    unbindLocalFolder: (projectID) => ipcRenderer.invoke("project-files:unbind-local-folder", projectID),
    revealLocalFolder: (projectID) => ipcRenderer.invoke("project-files:reveal-local-folder", projectID),
    listLocal: (projectID, directory) => ipcRenderer.invoke("project-files:list-local", projectID, directory),
    readLocal: (projectID, relativePath) => ipcRenderer.invoke("project-files:read-local", projectID, relativePath),
    searchLocal: (projectID, request) => ipcRenderer.invoke("project-files:search-local", projectID, request),
    readLocalChunk: (projectID, path, offset, revision) => ipcRenderer.invoke("project-files:read-local-chunk", projectID, path, offset, revision),
    prepareLocalChange: (projectID, change) => ipcRenderer.invoke("project-files:prepare-change", projectID, change),
    resolveLocalChange: (projectID, ticket, apply) => ipcRenderer.invoke("project-files:resolve-change", projectID, ticket, apply),
  },
  ocr: {
    recognize: (request) => ipcRenderer.invoke("ocr:recognize", request),
    cancel: (jobID) => ipcRenderer.invoke("ocr:cancel", jobID),
  },
  atomic: {
    perform: (request) => ipcRenderer.invoke(channels.atomicPerform, request),
    capabilities: () => ipcRenderer.invoke(channels.atomicCapabilities),
    cancel: () => ipcRenderer.invoke(channels.atomicCancel),
  },
  wavefunction: {
    status: () => ipcRenderer.invoke(channels.wavefunctionStatus),
    configure: (tool) => ipcRenderer.invoke(channels.wavefunctionConfigure, tool),
    calculate: (request) => ipcRenderer.invoke(channels.wavefunctionCalculate, request),
    bader: (request) => ipcRenderer.invoke(channels.wavefunctionBader, request),
    cancel: (jobID) => ipcRenderer.invoke(channels.wavefunctionCancel, jobID),
  },
  library: {
    load: () => ipcRenderer.invoke(channels.libraryLoad),
    recoverIndex: () => ipcRenderer.invoke(channels.libraryRecoverIndex),
    save: (data) => ipcRenderer.invoke(channels.librarySave, data),
    importPDFs: () => ipcRenderer.invoke(channels.libraryImportPDFs),
    removePaper: (id) => ipcRenderer.invoke(channels.libraryRemovePaper, id),
    revealDataFolder: () => ipcRenderer.invoke(channels.libraryRevealDataFolder),
    onChanged: (listener) => {
      const wrapped = (_event: Electron.IpcRendererEvent, data: LibraryData) => listener(data);
      ipcRenderer.on(channels.libraryChanged, wrapped);
      return () => ipcRenderer.removeListener(channels.libraryChanged, wrapped);
    },
  },
  pdf: {
    read: (id) => ipcRenderer.invoke(channels.pdfRead, id),
    addHighlights: (id, highlights) => ipcRenderer.invoke(channels.pdfAddHighlights, id, highlights),
    removeHighlights: (id) => ipcRenderer.invoke(channels.pdfRemoveHighlights, id),
    export: (id) => ipcRenderer.invoke(channels.pdfExport, id),
    open: (id) => ipcRenderer.invoke(channels.pdfOpen, id),
  },
  credentials: {
    read: (provider) => ipcRenderer.invoke(channels.credentialsRead, provider),
    write: (provider, value) => ipcRenderer.invoke(channels.credentialsWrite, provider, value),
  },
  settings: {
    save: (preferences) => ipcRenderer.invoke(channels.settingsSave, preferences),
  },
  ai: {
    generate: async (system, messages, maxTokens, onProgress, responseFormat) => {
      const requestID = crypto.randomUUID();
      const listener = (_event: Electron.IpcRendererEvent, id: string, progress: AIProgress) => {
        if (id === requestID && progress && (progress.type === "text" || progress.type === "reasoning") && typeof progress.delta === "string")
          onProgress?.(progress);
      };
      if (onProgress) ipcRenderer.on(channels.aiProgress, listener);
      try {
        return await ipcRenderer.invoke(channels.aiGenerate, system, messages, maxTokens, onProgress ? requestID : undefined, responseFormat);
      } finally {
        if (onProgress) ipcRenderer.removeListener(channels.aiProgress, listener);
      }
    },
    cancel: () => ipcRenderer.invoke(channels.aiCancel),
  },
  research: {
    search: (topic) => ipcRenderer.invoke(channels.researchSearch, topic),
    githubReadme: (url) => ipcRenderer.invoke(channels.researchGithubReadme, url),
  },
  citations: {
    search: (query) => ipcRenderer.invoke(channels.citationSearch, query),
    expand: (identifier) => ipcRenderer.invoke(channels.citationExpand, identifier),
  },
  app: {
    platform: process.platform,
    version: () => ipcRenderer.invoke(channels.appVersion),
    view: action=>ipcRenderer.invoke(channels.appView,action),
    updateStatus: () => ipcRenderer.invoke(channels.updateStatus),
    updateAction: action => ipcRenderer.invoke(channels.updateAction,action),
    onUpdate: listener => {
      const callback=(_e:Electron.IpcRendererEvent,state:import("../src/shared/softwareUpdate.js").UpdateStatus,open:boolean)=>listener(state,open);
      ipcRenderer.on(channels.updateChanged,callback);
      return ()=>ipcRenderer.removeListener(channels.updateChanged,callback);
    },
    showMenu: (request) => ipcRenderer.invoke(channels.appShowMenu, request),
  },
};

contextBridge.exposeInMainWorld("illuminate", api);
