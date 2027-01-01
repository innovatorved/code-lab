import * as _bundledScm from '../scm';
const root =
  typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : {};
const _wbComponents = (root && root.CodeLabWorkbenchComponents) || {};
const CL_ICONS = Object.assign({}, _wbComponents.CL_ICONS || {});
const _sharedHtmlMod = (root && root.CodeLabHtml) || {};
const escapeHtml = (v) =>
  _sharedHtmlMod.escapeHtml ? _sharedHtmlMod.escapeHtml(v) : String(v ?? '');
const html = (...args) => (_sharedHtmlMod.html ? _sharedHtmlMod.html(...args) : '');
const raw = (v) => (_sharedHtmlMod.raw ? _sharedHtmlMod.raw(v) : String(v ?? ''));
const isSafeHtml = (v) => (_sharedHtmlMod.isSafeHtml ? _sharedHtmlMod.isSafeHtml(v) : false);
const STORAGE_PREFIX = 'codelab_ws_';
function _getShellMod() {
  return (root && root.CodeLabShell) || {};
}
const createPosixShell = (...a) => (_getShellMod().createPosixShell || root.createPosixShell)(...a);
const parseGitHubRepoUrl = (...a) =>
  (_getShellMod().parseGitHubRepoUrl || root.parseGitHubRepoUrl)(...a);
const cloneGitHubRepository = (...a) =>
  (_getShellMod().cloneGitHubRepository || root.cloneGitHubRepository)(...a);
const shellSetGitHubToken = (...a) => (_getShellMod().setGitHubToken || root.setGitHubToken)(...a);
const shellGetGitHubToken = (...a) => (_getShellMod().getGitHubToken || root.getGitHubToken)(...a);
const shellClearGitHubToken = (...a) =>
  (_getShellMod().clearGitHubToken || root.clearGitHubToken)(...a);
const shellFetchGitHubRemote = (...a) =>
  (_getShellMod().fetchGitHubRemote || root.fetchGitHubRemote)(...a);
const shellPullGitHubRemote = (...a) =>
  (_getShellMod().pullGitHubRemote || root.pullGitHubRemote)(...a);
const shellPushGitHubRemote = (...a) =>
  (_getShellMod().pushGitHubRemote || root.pushGitHubRemote)(...a);
const shellCreateGitHubPullRequest = (...a) =>
  (_getShellMod().createGitHubPullRequest || root.createGitHubPullRequest)(...a);
const GitHubCloneError = _getShellMod().GitHubCloneError || root.GitHubCloneError || Error;
void _bundledScm;
const CodeLabShell = _getShellMod();
const ensureDecorativeSvgAriaHidden = (...args) =>
  _wbComponents && typeof _wbComponents.ensureDecorativeSvgAriaHidden === 'function'
    ? _wbComponents.ensureDecorativeSvgAriaHidden(...args)
    : String(args[0] ?? '');
const renderIconButton = (...args) =>
  _wbComponents && typeof _wbComponents.renderIconButton === 'function'
    ? _wbComponents.renderIconButton(...args)
    : '';
const renderToggleButton = (...args) =>
  _wbComponents && typeof _wbComponents.renderToggleButton === 'function'
    ? _wbComponents.renderToggleButton(...args)
    : '';
const syncToggleButtonState = (...args) =>
  _wbComponents && typeof _wbComponents.syncToggleButtonState === 'function'
    ? _wbComponents.syncToggleButtonState(...args)
    : undefined;
const renderLabeledButton = (...args) =>
  _wbComponents && typeof _wbComponents.renderLabeledButton === 'function'
    ? _wbComponents.renderLabeledButton(...args)
    : '';
const SCM_PANEL_METHODS = {
  _getGitState() {
    const scmMod = root.CodeLabScm;
    if (this.shell && this.shell.gitState) {
      return this.shell.gitState;
    }
    if (!this._gitState && scmMod && typeof scmMod.createGitState === 'function') {
      this._gitState = scmMod.createGitState(this.files || {});
    }
    return this._gitState || null;
  },
  _hasActiveGitRepository(gitState = void 0) {
    const gs =
      gitState !== void 0
        ? gitState
        : typeof this._getGitState === 'function'
          ? this._getGitState()
          : this.shell && this.shell.gitState;
    return Boolean(
      gs &&
      (gs.initialized ||
        (Array.isArray(gs.commits) && gs.commits.length > 0) ||
        (gs.staged && gs.staged.size > 0))
    );
  },
  getGitStatus() {
    const scmMod = root.CodeLabScm;
    if (!scmMod || typeof scmMod.computeGitStatus !== 'function') {
      return [];
    }
    const gs = this._getGitState();
    if (!this._hasActiveGitRepository(gs)) {
      return [];
    }
    const res = scmMod.computeGitStatus(this.files || {}, '/workspace', gs);
    return res && Array.isArray(res.entries) ? res.entries : Array.isArray(res) ? res : [];
  },
  stageGitFile(relPath, opts = {}) {
    if (!relPath) return false;
    const gs = this._getGitState();
    if (!gs) return false;
    const scmMod = root.CodeLabScm;
    const skipSave = Boolean(opts && opts.skipSave);
    const currentContent = Object.hasOwn(this.files, relPath) ? this.files[relPath] : null;
    if (
      !opts?.force &&
      typeof currentContent === 'string' &&
      scmMod &&
      typeof scmMod.hasMergeConflictMarkers === 'function' &&
      scmMod.hasMergeConflictMarkers(currentContent)
    ) {
      this._showToast(
        `"${relPath}" still contains unresolved merge conflict markers. Resolve them before staging.`,
        'warning'
      );
      return false;
    }
    if (scmMod && typeof scmMod.stageFile === 'function') {
      scmMod.stageFile(gs, relPath, currentContent);
    } else if (gs.staged instanceof Map) {
      gs.staged.set(relPath, currentContent);
    }
    if (!skipSave) this._saveState();
    return true;
  },
  unstageGitFile(relPath) {
    if (!relPath) return false;
    const gs = this._getGitState();
    if (!gs) return false;
    const scmMod = root.CodeLabScm;
    if (scmMod && typeof scmMod.unstageFile === 'function') {
      scmMod.unstageFile(gs, relPath);
    }
    if (gs.staged && typeof gs.staged.delete === 'function') {
      gs.staged.delete(relPath);
    }
    this._saveState();
    return true;
  },
  stageAllGitFiles() {
    const entries = this.getGitStatus();
    for (const entry of entries) {
      if (!entry.staged) {
        this.stageGitFile(entry.path, { skipSave: true });
      }
    }
    this._saveState();
    return true;
  },
  unstageAllGitFiles() {
    const gs = this._getGitState();
    if (!gs) return false;
    const scmMod = root.CodeLabScm;
    if (scmMod && typeof scmMod.unstageAll === 'function') {
      scmMod.unstageAll(gs);
    }
    if (gs.staged && typeof gs.staged.clear === 'function') {
      gs.staged.clear();
    }
    this._saveState();
    return true;
  },
  discardGitFile(relPath) {
    if (!relPath) return false;
    const cleanRel = String(relPath).replace(/^\/+/, '');
    const gs = this._getGitState();
    const scmMod = root.CodeLabScm;
    let ok = false;
    if (scmMod && typeof scmMod.discardChanges === 'function') {
      ok = scmMod.discardChanges(
        this.shell || { gitState: gs, cwd: '/workspace' },
        cleanRel,
        this.files
      );
    } else if (gs) {
      const headMap = gs.headFiles || gs.headSnapshot || {};
      if (Object.hasOwn(headMap, cleanRel)) {
        this.files[cleanRel] = headMap[cleanRel];
        ok = true;
      } else if (Object.hasOwn(this.files, cleanRel)) {
        delete this.files[cleanRel];
        ok = true;
      }
      this.unstageGitFile(cleanRel);
    }
    if (ok) {
      if (!Object.hasOwn(this.files, cleanRel)) {
        if (Array.isArray(this.openTabs)) {
          this.openTabs = this.openTabs.filter((t) => t !== cleanRel);
        }
        if (this._dirtyFiles) this._dirtyFiles.delete(cleanRel);
        if (this._savedSnapshot) delete this._savedSnapshot[cleanRel];
        if (this.models && this.models.has(cleanRel)) {
          const m = this.models.get(cleanRel);
          if (m && typeof m.dispose === 'function') {
            try {
              m.dispose();
            } catch (_err) {
              void _err;
            }
          }
          this.models.delete(cleanRel);
        }
        this._vfsDeleteFile(cleanRel);
        if (this.activeFile === cleanRel) {
          this.activeFile = (this.openTabs && this.openTabs[0]) || null;
          if (this.activeTab === cleanRel) this.activeTab = this.activeFile;
        }
      } else {
        const restored = String(this.files[cleanRel] ?? '');
        if (this._dirtyFiles) this._dirtyFiles.delete(cleanRel);
        if (this._savedSnapshot) this._savedSnapshot[cleanRel] = restored;
        if (this.kernel && this.kernel.fs && typeof this.kernel.fs.writeFile === 'function') {
          try {
            this.kernel.fs.writeFile(`/workspace/${cleanRel}`, restored);
          } catch (_err) {
            void _err;
          }
        }
        if (
          cleanRel === '.codelab/settings.json' ||
          cleanRel === '.codelab/tasks.json' ||
          cleanRel === '.codelab/keybindings.json'
        ) {
          this._syncDotCodelabConfig({ isInitialMount: false });
        } else {
          this._lintFile(cleanRel);
        }
      }
      if (this._dirtyFiles && this._dirtyFiles.size === 0) {
        this.saveStatusState = 'saved';
      }
      if (this._activeScmDiffFile === cleanRel) {
        this._activeScmDiffFile = null;
      }
      this._syncFilesToShellVfs({ pruneExtraneous: true, keepGitDir: true });
      this._syncAllModels();
      if (
        this.activeFile === cleanRel &&
        this.container &&
        !this.editor &&
        Object.hasOwn(this.files, cleanRel)
      ) {
        const fb = this.container.querySelector('#cl-fallback-editor');
        if (fb) fb.value = this.files[cleanRel];
        const sqlTa = this.container.querySelector('#cl-sql-editor-host .cl-sql-textarea');
        if (sqlTa) sqlTa.value = this.files[cleanRel];
      }
      this._saveState();
      this._syncActiveFileToView();
      if (this.activeSidebarView === 'scm') {
        this._renderScmSidebar();
      }
      this._updateStatusBar();
    }
    return ok;
  },
  _confirmDiscardGitFile(relPath, triggerEl) {
    if (!relPath || !this.container) return;
    const slot = this.container.querySelector('#cl-modal-slot');
    if (!slot) {
      this.discardGitFile(relPath);
      return;
    }
    const cleanRel = String(relPath).replace(/^\/+/, '');
    const gs = this._getGitState();
    const headMap = (gs && (gs.headFiles || gs.headSnapshot)) || {};
    const isUntracked = !Object.hasOwn(headMap, cleanRel);
    const desc = isUntracked
      ? `Are you sure you want to delete untracked file "${cleanRel}"? This action cannot be undone.`
      : `Are you sure you want to discard all working-tree changes in "${cleanRel}" and restore HEAD?`;
    this._openConfirmDialog({
      title: 'Discard Changes',
      description: desc,
      confirmLabel: 'Discard Changes',
      idPrefix: 'cl-discard',
      triggerEl,
      restoreFocusOnConfirm: false,
      onConfirm: () => {
        this.discardGitFile(cleanRel);
      },
      focusAfterConfirm: () => {
        const scmRoot = this.container
          ? this.container.querySelector('#cl-sidebar-scm #cl-scm-commit-input, #cl-sidebar-scm')
          : null;
        if (scmRoot && typeof scmRoot.focus === 'function') {
          scmRoot.focus();
        }
      }
    });
  },
  commitGitChanges(message, options = {}) {
    const isAmend = Boolean(options && options.amend);
    const gs = this._getGitState();
    if (!gs) return null;
    let msg = typeof message === 'string' ? message.trim() : '';
    if (isAmend && !msg && Array.isArray(gs.commits) && gs.commits.length > 0) {
      msg = String(gs.commits[0].message || '').trim();
    }
    if (!msg) return null;
    if (isAmend && (!Array.isArray(gs.commits) || gs.commits.length === 0)) {
      this._showToast('Amend failed: no commits to amend.', 'error');
      return null;
    }
    const scmMod = root.CodeLabScm;
    if (scmMod && typeof scmMod.hasMergeConflictMarkers === 'function') {
      const stagedConflicted = [];
      const stagedMap =
        gs.stagedFiles instanceof Map
          ? gs.stagedFiles
          : gs.staged instanceof Map
            ? gs.staged
            : null;
      if (stagedMap) {
        for (const [p, val] of stagedMap.entries()) {
          if (typeof val === 'string' && scmMod.hasMergeConflictMarkers(val)) {
            stagedConflicted.push(p);
          }
        }
      } else if (gs.staged instanceof Set) {
        for (const p of gs.staged) {
          const val = Object.hasOwn(this.files, p) ? this.files[p] : '';
          if (typeof val === 'string' && scmMod.hasMergeConflictMarkers(val)) {
            stagedConflicted.push(p);
          }
        }
      }
      if (stagedConflicted.length > 0) {
        this._showToast(
          `Cannot commit: unresolved merge conflict markers remain in ${stagedConflicted.join(', ')}.`,
          'warning'
        );
        return null;
      }
    }
    let committedHash = null;
    if (
      scmMod &&
      typeof scmMod.commitChanges === 'function' &&
      (gs.stagedFiles instanceof Map ||
        gs.staged instanceof Map ||
        (this.shell && this.shell.gitState === gs))
    ) {
      try {
        committedHash = scmMod.commitChanges(gs, msg, void 0, { amend: isAmend });
        this._syncGitHeadState(gs);
      } catch (err) {
        const errMsg = err && err.message ? String(err.message) : 'Failed to commit changes';
        this._showToast(`Commit failed: ${errMsg}`, 'error');
        return null;
      }
    } else if (gs.staged instanceof Set) {
      if (!isAmend && gs.staged.size === 0) return null;
      const nextHead = { ...(gs.headFiles || gs.headSnapshot || {}) };
      for (const relPath of gs.staged) {
        if (Object.hasOwn(this.files, relPath)) {
          nextHead[relPath] = this.files[relPath];
        } else {
          delete nextHead[relPath];
        }
      }
      const synced = this._syncGitHeadState(gs, nextHead);
      const prevCommit = isAmend && Array.isArray(gs.commits) ? gs.commits[0] : null;
      const parentHashes = isAmend
        ? Array.isArray(prevCommit?.parents)
          ? [...prevCommit.parents]
          : Array.isArray(gs.commits) && gs.commits.length > 1
            ? [gs.commits[1].hash]
            : []
        : gs.headCommit
          ? [gs.headCommit]
          : [];
      const hash =
        scmMod && typeof scmMod.computeShortCommitHash === 'function'
          ? scmMod.computeShortCommitHash(
              `${gs.branch || 'main'}:${isAmend ? 'amend:' : ''}${msg}:${Date.now()}`
            )
          : Math.random().toString(16).slice(2, 9);
      if (!Array.isArray(gs.commits)) gs.commits = [];
      const record = {
        hash,
        author: 'CodeLab Developer <dev@codelab.internal>',
        date: /* @__PURE__ */ new Date().toUTCString(),
        timestamp: Date.now(),
        message: msg,
        files: { ...synced },
        parents: parentHashes
      };
      if (isAmend && gs.commits.length > 0) {
        gs.commits[0] = record;
      } else {
        gs.commits.unshift(record);
      }
      gs.headCommit = hash;
      gs.staged.clear();
      committedHash = hash;
    } else if (scmMod && typeof scmMod.commitChanges === 'function') {
      try {
        committedHash = scmMod.commitChanges(gs, msg, void 0, { amend: isAmend });
        this._syncGitHeadState(gs);
      } catch (err) {
        const errMsg = err && err.message ? String(err.message) : 'Failed to commit changes';
        this._showToast(`Commit failed: ${errMsg}`, 'error');
        return null;
      }
    }
    if (committedHash) {
      const curBranch = gs.branch || 'main';
      if (scmMod && typeof scmMod.saveBranchTip === 'function') {
        scmMod.saveBranchTip(gs, curBranch);
      } else {
        if (!gs.branchHeads || typeof gs.branchHeads !== 'object') gs.branchHeads = {};
        const headCopy = { ...(gs.headFiles || gs.headSnapshot || {}) };
        gs.branchHeads[curBranch] = {
          headCommit: gs.headCommit || committedHash,
          headFiles: headCopy,
          headSnapshot: { ...headCopy },
          commits: Array.isArray(gs.commits) ? gs.commits.slice() : []
        };
      }
      if (this.shell && this.shell.vfs && typeof this.shell.vfs.writeFileSync === 'function') {
        try {
          if (typeof this.shell.vfs.mkdirSync === 'function') {
            this.shell.vfs.mkdirSync('/workspace/.git/refs/heads', { recursive: true });
          }
          this.shell.vfs.writeFileSync(
            `/workspace/.git/refs/heads/${curBranch}`,
            `${committedHash}
`
          );
          if (
            typeof this.shell.vfs.existsSync === 'function' &&
            this.shell.vfs.existsSync('/workspace/.git/MERGE_HEAD') &&
            typeof this.shell.vfs.unlinkSync === 'function'
          ) {
            this.shell.vfs.unlinkSync('/workspace/.git/MERGE_HEAD');
          }
        } catch (_err) {
          void _err;
        }
        if (scmMod && typeof scmMod.syncToIsoGitRepo === 'function') {
          Promise.resolve(scmMod.syncToIsoGitRepo(this.shell.vfs, gs, '/workspace')).catch((_e) => {
            void _e;
          });
        }
      }
      if (this._activeScmDiffFile) {
        const remaining = this.getGitStatus();
        if (!remaining.some((e) => e && e.path === this._activeScmDiffFile)) {
          this._activeScmDiffFile = null;
          this._syncActiveFileToView();
        } else {
          this._syncActiveFileToView();
        }
      }
      this._updateEditorGitGutter();
      this._updateEditorGitBlame({ force: true });
      this._renderFileLists();
      this._syncFilesToShellVfs({ keepGitDir: true });
      this._saveState();
    }
    return committedHash;
  },
  listGitBranches() {
    const gs = this._getGitState();
    if (!gs) return [];
    const cur = gs.branch || 'main';
    if (!(gs.branches instanceof Set)) {
      gs.branches = new Set(Array.isArray(gs.branches) ? gs.branches : [cur]);
    }
    gs.branches.add(cur);
    return Array.from(gs.branches).map((name) => ({
      name,
      current: name === cur
    }));
  },
  _submitNewGitBranch(rawName) {
    const trimmed = String(rawName || '').trim();
    const cleanName = trimmed.replace(/\s+/g, '-');
    let errMsg = '';
    if (!cleanName) {
      errMsg = 'Branch name cannot be empty.';
    } else if (cleanName.startsWith('-') || cleanName.includes('..')) {
      errMsg = 'Invalid branch name: cannot start with "-" or contain "..".';
    } else if (!this.createGitBranch(trimmed, true)) {
      errMsg = `Could not create branch "${cleanName}".`;
    }
    if (errMsg) {
      this._scmNewBranchDraft = String(rawName || '');
      this._scmBranchError = errMsg;
      this._showToast(errMsg, 'error');
      this._renderScmSidebar();
      const bInp = this.container ? this.container.querySelector('#cl-scm-new-branch-input') : null;
      if (bInp && typeof bInp.focus === 'function') bInp.focus();
      return false;
    }
    this._scmCreatingBranch = false;
    this._scmBranchError = '';
    this._scmNewBranchDraft = '';
    this._renderScmSidebar();
    this._updateStatusBar();
    return true;
  },
  createGitBranch(name, checkout = true) {
    const cleanName = String(name || '')
      .trim()
      .replace(/\s+/g, '-');
    if (!cleanName || cleanName.startsWith('-') || cleanName.includes('..')) return false;
    const gs = this._getGitState();
    if (!gs) return false;
    const scmMod = root.CodeLabScm;
    if (!(gs.branches instanceof Set)) {
      gs.branches = new Set(Array.isArray(gs.branches) ? gs.branches : [gs.branch || 'main']);
    }
    if (!gs.branchHeads || typeof gs.branchHeads !== 'object') gs.branchHeads = {};
    const curBranch = gs.branch || 'main';
    if (scmMod && typeof scmMod.saveBranchTip === 'function') {
      scmMod.saveBranchTip(gs, curBranch);
    } else {
      const curHeadCopy = { ...(gs.headFiles || gs.headSnapshot || {}) };
      gs.branchHeads[curBranch] = {
        headCommit: gs.headCommit || '',
        headFiles: curHeadCopy,
        headSnapshot: { ...curHeadCopy },
        commits: Array.isArray(gs.commits) ? gs.commits.slice() : []
      };
    }
    gs.branches.add(cleanName);
    if (!gs.branchHeads[cleanName]) {
      if (scmMod && typeof scmMod.saveBranchTip === 'function') {
        scmMod.saveBranchTip(gs, cleanName);
      } else {
        const newHeadCopy = { ...(gs.headFiles || gs.headSnapshot || {}) };
        gs.branchHeads[cleanName] = {
          headCommit: gs.headCommit || '',
          headFiles: newHeadCopy,
          headSnapshot: { ...newHeadCopy },
          commits: Array.isArray(gs.commits) ? gs.commits.slice() : []
        };
      }
    }
    if (this.shell && this.shell.vfs && typeof this.shell.vfs.writeFileSync === 'function') {
      try {
        if (typeof this.shell.vfs.mkdirSync === 'function') {
          this.shell.vfs.mkdirSync('/workspace/.git/refs/heads', { recursive: true });
        }
        if (gs.headCommit) {
          this.shell.vfs.writeFileSync(
            `/workspace/.git/refs/heads/${cleanName}`,
            `${gs.headCommit}
`
          );
        }
      } catch (_err) {
        void _err;
      }
      if (!checkout && scmMod && typeof scmMod.syncToIsoGitRepo === 'function') {
        Promise.resolve(scmMod.syncToIsoGitRepo(this.shell.vfs, gs, '/workspace')).catch((_e) => {
          void _e;
        });
      }
    }
    if (checkout) {
      return this.checkoutGitBranch(cleanName);
    }
    this._saveState();
    this._renderScmSidebar();
    this._updateStatusBar();
    return true;
  },
  checkoutGitBranch(name) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return false;
    const gs = this._getGitState();
    if (!gs) return false;
    const scmMod = root.CodeLabScm;
    if (!(gs.branches instanceof Set)) {
      gs.branches = new Set(Array.isArray(gs.branches) ? gs.branches : [gs.branch || 'main']);
    }
    if (!gs.branches.has(cleanName)) return false;
    let switchedViaScm = false;
    if (scmMod && typeof scmMod.checkoutBranch === 'function') {
      const res = scmMod.checkoutBranch(
        this.shell || { gitState: gs, cwd: '/workspace' },
        cleanName,
        { workspaceFiles: this.files }
      );
      if (res && res.ok) {
        switchedViaScm = true;
      } else if (res && !res.ok && res.error) {
        this._showToast(res.error, 'error');
        return false;
      }
    }
    if (!switchedViaScm) {
      if (!gs.branchHeads || typeof gs.branchHeads !== 'object') gs.branchHeads = {};
      const prevBranch = gs.branch || 'main';
      if (prevBranch !== cleanName) {
        const prevHead = { ...(gs.headFiles || gs.headSnapshot || {}) };
        gs.branchHeads[prevBranch] = {
          headCommit: gs.headCommit || '',
          headFiles: prevHead,
          headSnapshot: { ...prevHead },
          commits: Array.isArray(gs.commits) ? gs.commits.slice() : []
        };
        const targetInfo = gs.branchHeads[cleanName];
        if (targetInfo && typeof targetInfo === 'object') {
          const nextHead = { ...(targetInfo.headFiles || targetInfo.headSnapshot || {}) };
          const allTracked = /* @__PURE__ */ new Set([
            ...Object.keys(prevHead),
            ...Object.keys(nextHead)
          ]);
          for (const rel of allTracked) {
            const inPrev = Object.hasOwn(prevHead, rel);
            const inNext = Object.hasOwn(nextHead, rel);
            const inLive = Object.hasOwn(this.files, rel);
            const isStaged =
              gs.staged instanceof Map
                ? gs.staged.has(rel)
                : gs.staged instanceof Set
                  ? gs.staged.has(rel)
                  : false;
            const isDirty =
              isStaged ||
              (inPrev && (!inLive || this.files[rel] !== prevHead[rel])) ||
              (!inPrev && inLive && (!inNext || this.files[rel] !== nextHead[rel]));
            if (isDirty) continue;
            if (inNext) {
              this.files[rel] = nextHead[rel];
            } else if (inPrev) {
              delete this.files[rel];
            }
          }
          gs.headCommit = targetInfo.headCommit || '';
          this._syncGitHeadState(gs, nextHead);
          gs.commits = Array.isArray(targetInfo.commits) ? targetInfo.commits.slice() : [];
        }
      }
      gs.branch = cleanName;
    }
    if (this.shell && this.shell.vfs && typeof this.shell.vfs.writeFileSync === 'function') {
      try {
        if (typeof this.shell.vfs.mkdirSync === 'function') {
          this.shell.vfs.mkdirSync('/workspace/.git/refs/heads', { recursive: true });
        }
        this.shell.vfs.writeFileSync(
          '/workspace/.git/HEAD',
          `ref: refs/heads/${cleanName}
`
        );
      } catch (_err) {
        void _err;
      }
      if (!switchedViaScm && scmMod && typeof scmMod.syncToIsoGitRepo === 'function') {
        Promise.resolve(scmMod.syncToIsoGitRepo(this.shell.vfs, gs, '/workspace')).catch((_e) => {
          void _e;
        });
      }
    }
    if (Array.isArray(this.openTabs)) {
      this.openTabs = this.openTabs.filter((t) => Object.hasOwn(this.files, t));
    }
    if (this.activeFile && !Object.hasOwn(this.files, this.activeFile)) {
      this.activeFile = this.openTabs[0] || this._pickDefaultFile() || null;
      if (this.activeTab !== '__settings__' && this.activeTab !== '__welcome__') {
        this.activeTab = this.activeFile;
      }
    }
    this._syncFilesToShellVfs({ pruneExtraneous: true, keepGitDir: true });
    this._syncAllModels();
    this._renderFileLists();
    this._saveState();
    if (this.activeSidebarView === 'scm') {
      this._renderScmSidebar();
    }
    this._syncActiveFileToView();
    this._updateEditorGitGutter();
    this._updateStatusBar();
    return true;
  },
  _syncWorkspaceAfterGitMutation() {
    if (Array.isArray(this.openTabs)) {
      this.openTabs = this.openTabs.filter((t) => Object.hasOwn(this.files, t));
    }
    if (this.models && typeof this.models.entries === 'function') {
      const modelEntries = Array.from(this.models.entries());
      for (const [fname, model] of modelEntries) {
        if (!Object.hasOwn(this.files, fname)) {
          if (model && typeof model.dispose === 'function') {
            try {
              model.dispose();
            } catch (_err) {
              void _err;
            }
          }
          this.models.delete(fname);
        }
      }
    }
    if (this.activeFile && !Object.hasOwn(this.files, this.activeFile)) {
      this.activeFile = (this.openTabs && this.openTabs[0]) || this._pickDefaultFile() || null;
      if (this.activeTab !== '__settings__' && this.activeTab !== '__welcome__') {
        this.activeTab = this.activeFile;
      }
    }
    if (this.kernel && this.kernel.fs && typeof this.kernel.fs.writeFile === 'function') {
      for (const [rel, text] of Object.entries(this.files || {})) {
        try {
          this.kernel.fs.writeFile(`/workspace/${rel}`, String(text ?? ''));
        } catch (_err) {
          void _err;
        }
      }
    }
    this._syncFilesToShellVfs({ pruneExtraneous: true, keepGitDir: true });
    this._syncAllModels();
    if (
      this.activeFile &&
      this.container &&
      !this.editor &&
      Object.hasOwn(this.files, this.activeFile)
    ) {
      const fb = this.container.querySelector('#cl-fallback-editor');
      if (fb) fb.value = this.files[this.activeFile];
      const sqlTa = this.container.querySelector('#cl-sql-editor-host .cl-sql-textarea');
      if (sqlTa) sqlTa.value = this.files[this.activeFile];
    }
    this._renderFileLists();
    this._saveState({ flushFiles: true });
    this._syncActiveFileToView();
    this._updateEditorGitGutter();
    this._updateEditorConflictDecorations();
    this._renderConflictBanner();
    if (this.activeSidebarView === 'scm') {
      this._renderScmSidebar();
    }
    this._updateStatusBar();
  },
  listGitStashes() {
    const gs = this._getGitState();
    if (!gs || !Array.isArray(gs.stashes)) return [];
    return gs.stashes.map((s, index) => ({
      index,
      id: s.id,
      branch: String(s.branch || gs.branch || 'main'),
      headCommit: String(s.headCommit || ''),
      message: String(s.message || `stash@{${index}}`),
      timestamp: Number(s.timestamp || 0)
    }));
  },
  stashGitChanges(message, includeUntracked = false) {
    const gs = this._getGitState();
    const scmMod = root.CodeLabScm;
    if (!gs || !scmMod || typeof scmMod.stashPush !== 'function') {
      return { ok: false, created: false, label: 'Git stash is unavailable.' };
    }
    this._syncFilesToShellVfs({ keepGitDir: true });
    const res = scmMod.stashPush(
      this.shell || { gitState: gs, cwd: '/workspace' },
      typeof message === 'string' && message.trim() ? message.trim() : void 0,
      Boolean(includeUntracked),
      this.files
    );
    if (!res.ok) {
      this._showToast(res.label || 'Failed to stash changes.', 'error');
      return res;
    }
    if (!res.created) {
      this._showToast(res.label || 'No local changes to save.', 'info');
      this._renderScmSidebar();
      return res;
    }
    this._scmStashesCollapsed = false;
    this._syncWorkspaceAfterGitMutation();
    this._showToast(res.label || 'Stashed working directory changes.', 'success');
    return res;
  },
  applyGitStash(stashIndex = 0, dropAfter = false) {
    const gs = this._getGitState();
    const scmMod = root.CodeLabScm;
    if (!gs || !scmMod || typeof scmMod.stashApply !== 'function') {
      return { ok: false, error: 'Git stash is unavailable.' };
    }
    this._syncFilesToShellVfs({ keepGitDir: true });
    const res = scmMod.stashApply(
      this.shell || { gitState: gs, cwd: '/workspace' },
      Number(stashIndex) || 0,
      Boolean(dropAfter),
      this.files
    );
    if (res.conflicts && res.conflicts.length > 0) {
      this._syncWorkspaceAfterGitMutation();
      this._scmRemoteNotice = {
        kind: 'error',
        message: `Stash conflict in ${res.conflicts.join(', ')}. Resolve conflicts in Merge Changes; stash entry was kept.`
      };
      this._showToast(
        `Stash conflict in ${res.conflicts.length} file(s). Stash entry kept.`,
        'warning'
      );
      const firstConflict = res.conflicts[0];
      if (firstConflict && Object.hasOwn(this.files, firstConflict)) {
        this.closeScmDiff();
        this.openFile(firstConflict);
      }
      this._renderScmSidebar();
      this._updateStatusBar();
      return res;
    }
    if (!res.ok) {
      this._scmRemoteNotice = {
        kind: 'error',
        message: res.error || 'Failed to apply stash.'
      };
      this._showToast(res.error || 'Failed to apply stash.', 'error');
      this._renderScmSidebar();
      return res;
    }
    this._syncWorkspaceAfterGitMutation();
    this._showToast(
      res.message || (dropAfter ? `Popped stash@{${stashIndex}}` : `Applied stash@{${stashIndex}}`),
      'success'
    );
    return res;
  },
  dropGitStash(stashIndex = 0) {
    const gs = this._getGitState();
    const scmMod = root.CodeLabScm;
    if (!gs) return { ok: false, error: 'Not a git repository.' };
    const idx = Number(stashIndex) || 0;
    const res =
      scmMod && typeof scmMod.stashDrop === 'function'
        ? scmMod.stashDrop(this.shell || { gitState: gs, cwd: '/workspace' }, idx)
        : Array.isArray(gs.stashes) && idx >= 0 && idx < gs.stashes.length
          ? (gs.stashes.splice(idx, 1), { ok: true, message: `Dropped stash@{${idx}}` })
          : { ok: false, error: `error: stash@{${idx}} is not a valid reference` };
    if (!res.ok) {
      this._showToast(res.error || 'Failed to drop stash.', 'error');
      return res;
    }
    this._saveState();
    this._renderScmSidebar();
    this._updateStatusBar();
    this._showToast(res.message || `Dropped stash@{${idx}}`, 'info');
    return res;
  },
  _confirmDropGitStash(stashIndex, triggerEl) {
    const stashes = this.listGitStashes();
    const idx = Number(stashIndex) || 0;
    const entry = stashes[idx];
    if (!entry) return;
    if (!this.container || !this.container.querySelector('#cl-modal-slot')) {
      this.dropGitStash(idx);
      return;
    }
    this._openConfirmDialog({
      title: 'Drop Stash',
      description: `Are you sure you want to permanently drop stash@{${idx}} ("${entry.message}")? This action cannot be undone.`,
      confirmLabel: 'Drop Stash',
      idPrefix: 'cl-drop-stash',
      danger: true,
      triggerEl,
      onConfirm: () => {
        this.dropGitStash(idx);
      }
    });
  },
  mergeGitBranch(sourceBranch, opts = {}) {
    const gs = this._getGitState();
    const scmMod = root.CodeLabScm;
    const cleanSource = String(sourceBranch || '').trim();
    if (!gs || !cleanSource || !scmMod || typeof scmMod.mergeBranch !== 'function') {
      return { ok: false, fastForward: false, conflicts: [], message: 'Merge unavailable.' };
    }
    this._syncFilesToShellVfs({ keepGitDir: true });
    const res = scmMod.mergeBranch(
      this.shell || { gitState: gs, cwd: '/workspace' },
      cleanSource,
      this.files,
      opts
    );
    this._scmMergingBranch = false;
    this._syncWorkspaceAfterGitMutation();
    if (res.conflicts && res.conflicts.length > 0) {
      this._scmRemoteNotice = {
        kind: 'error',
        message: `Merge conflict in ${res.conflicts.join(', ')}. Resolve conflicts in Merge Changes and commit.`
      };
      this._showToast(`Merge conflict in ${res.conflicts.length} file(s).`, 'warning');
      const firstConflict = res.conflicts[0];
      if (firstConflict && Object.hasOwn(this.files, firstConflict)) {
        this.closeScmDiff();
        this.openFile(firstConflict);
      }
    } else if (res.ok) {
      this._scmRemoteNotice = {
        kind: 'success',
        message: res.message || `Merged '${cleanSource}' into '${gs.branch}'.`
      };
      this._showToast(res.message || `Merged '${cleanSource}' into '${gs.branch}'.`, 'success');
    } else {
      this._scmRemoteNotice = {
        kind: 'error',
        message: res.message || `Could not merge '${cleanSource}'.`
      };
      this._showToast(res.message || `Could not merge '${cleanSource}'.`, 'error');
    }
    this._renderScmSidebar();
    this._updateStatusBar();
    return res;
  },
  deleteGitBranch(branchName) {
    const gs = this._getGitState();
    const scmMod = root.CodeLabScm;
    const cleanName = String(branchName || '').trim();
    if (!gs || !cleanName) return false;
    const res =
      scmMod && typeof scmMod.deleteBranch === 'function'
        ? scmMod.deleteBranch(this.shell || { gitState: gs, cwd: '/workspace' }, cleanName)
        : cleanName === gs.branch
          ? { ok: false, error: `error: Cannot delete branch '${cleanName}' checked out` }
          : (gs.branches?.delete?.(cleanName),
            gs.branchHeads && delete gs.branchHeads[cleanName],
            { ok: true, message: `Deleted branch ${cleanName}.` });
    if (!res.ok) {
      this._showToast(res.error || `Cannot delete branch '${cleanName}'.`, 'error');
      return false;
    }
    this._scmDeletingBranch = false;
    this._saveState();
    this._renderScmSidebar();
    this._updateStatusBar();
    this._showToast(res.message || `Deleted branch ${cleanName}.`, 'info');
    return true;
  },
  _confirmDeleteGitBranch(branchName, triggerEl) {
    const cleanName = String(branchName || '').trim();
    const gs = this._getGitState();
    if (!cleanName || !gs) return;
    if (cleanName === gs.branch) {
      this._showToast(`Cannot delete currently checked-out branch "${cleanName}".`, 'error');
      return;
    }
    if (!this.container || !this.container.querySelector('#cl-modal-slot')) {
      this.deleteGitBranch(cleanName);
      return;
    }
    this._openConfirmDialog({
      title: 'Delete Branch',
      description: `Are you sure you want to delete local branch "${cleanName}"? This action cannot be undone.`,
      confirmLabel: 'Delete Branch',
      idPrefix: 'cl-delete-branch',
      danger: true,
      triggerEl,
      onConfirm: () => {
        this.deleteGitBranch(cleanName);
      }
    });
  },
  openCommitFileDiff(commitHash, relPath) {
    const gs = this._getGitState();
    const scmMod = root.CodeLabScm;
    const cleanHash = String(commitHash || '').trim();
    const cleanPath = String(relPath || '')
      .trim()
      .replace(/^\/+/, '');
    if (!gs || !cleanHash || !cleanPath) return false;
    const details =
      scmMod && typeof scmMod.getCommitDetails === 'function'
        ? scmMod.getCommitDetails(gs, cleanHash)
        : null;
    const fileEntry =
      details && details.ok ? details.files.find((f) => f.path === cleanPath) : null;
    if (!fileEntry) return false;
    const shortCommit = cleanHash.slice(0, 7);
    const shortParent = details && details.parentHash ? details.parentHash.slice(0, 7) : null;
    return this.openScmDiff(cleanPath, {
      commitHash: cleanHash,
      leftText: fileEntry.oldText,
      rightText: fileEntry.newText,
      leftLabel: shortParent ? `${shortParent}:${cleanPath}` : `(empty)`,
      rightLabel: `${shortCommit}:${cleanPath}`,
      readOnly: true
    });
  },
  _listConflictedFiles() {
    const scmMod = root.CodeLabScm;
    if (!scmMod || typeof scmMod.hasMergeConflictMarkers !== 'function') return [];
    const conflicted = [];
    for (const [rel, text] of Object.entries(this.files || {})) {
      if (typeof text === 'string' && scmMod.hasMergeConflictMarkers(text)) {
        conflicted.push(rel);
      }
    }
    return conflicted.sort();
  },
  _openConflictCompareDiff(relPath, blockIndex = 0) {
    const scmMod = root.CodeLabScm;
    if (!relPath || !scmMod || typeof scmMod.parseMergeConflicts !== 'function') return false;
    const content = Object.hasOwn(this.files, relPath) ? String(this.files[relPath] ?? '') : '';
    const blocks = scmMod.parseMergeConflicts(content);
    const block = blocks[blockIndex] || blocks[0];
    if (!block) return false;
    return this.openScmDiff(relPath, {
      leftText: block.currentText,
      rightText: block.incomingText,
      leftLabel: `Current (${block.currentLabel})`,
      rightLabel: `Incoming (${block.incomingLabel})`,
      readOnly: true
    });
  },
  resolveConflictInFile(relPath, blockIndex, choice) {
    const scmMod = root.CodeLabScm;
    if (!relPath || !scmMod || typeof scmMod.resolveMergeConflictBlock !== 'function') {
      return false;
    }
    if (!Object.hasOwn(this.files, relPath)) return false;
    const current = String(this.files[relPath] ?? '');
    const resolved = scmMod.resolveMergeConflictBlock(current, Number(blockIndex) || 0, choice);
    if (resolved === current) return false;
    this.files[relPath] = resolved;
    const model = this.models && this.models.get(relPath);
    if (model && typeof model.getValue === 'function' && model.getValue() !== resolved) {
      if (
        typeof model.pushEditOperations === 'function' &&
        typeof model.getFullModelRange === 'function'
      ) {
        model.pushEditOperations(
          [],
          [{ range: model.getFullModelRange(), text: resolved }],
          () => null
        );
      } else if (typeof model.setValue === 'function') {
        model.setValue(resolved);
      }
    }
    if (this.activeFile === relPath && this.container && !this.editor) {
      const fb = this.container.querySelector('#cl-fallback-editor');
      if (fb) fb.value = resolved;
    }
    this._notifyCodeChange(relPath, resolved);
    this._updateEditorGitGutter();
    this._updateEditorConflictDecorations();
    this._renderConflictBanner();
    if (this.activeSidebarView === 'scm') {
      this._renderScmSidebar();
    }
    this._updateStatusBar();
    this._saveState({ flushFiles: true });
    return true;
  },
  resolveAllConflictsInFile(relPath, choice) {
    const scmMod = root.CodeLabScm;
    if (!relPath || !scmMod || typeof scmMod.resolveAllMergeConflicts !== 'function') {
      return false;
    }
    if (!Object.hasOwn(this.files, relPath)) return false;
    const current = String(this.files[relPath] ?? '');
    const resolved = scmMod.resolveAllMergeConflicts(current, choice);
    if (resolved === current) return false;
    this.files[relPath] = resolved;
    const model = this.models && this.models.get(relPath);
    if (model && typeof model.getValue === 'function' && model.getValue() !== resolved) {
      if (
        typeof model.pushEditOperations === 'function' &&
        typeof model.getFullModelRange === 'function'
      ) {
        model.pushEditOperations(
          [],
          [{ range: model.getFullModelRange(), text: resolved }],
          () => null
        );
      } else if (typeof model.setValue === 'function') {
        model.setValue(resolved);
      }
    }
    if (this.activeFile === relPath && this.container && !this.editor) {
      const fb = this.container.querySelector('#cl-fallback-editor');
      if (fb) fb.value = resolved;
    }
    this._notifyCodeChange(relPath, resolved);
    this._updateEditorGitGutter();
    this._updateEditorConflictDecorations();
    this._renderConflictBanner();
    if (this.activeSidebarView === 'scm') {
      this._renderScmSidebar();
    }
    this._updateStatusBar();
    this._saveState({ flushFiles: true });
    return true;
  },
  _registerMergeConflictCodeLens(m) {
    if (
      !m ||
      !m.languages ||
      typeof m.languages.registerCodeLensProvider !== 'function' ||
      !m.editor ||
      typeof m.editor.registerCommand !== 'function'
    ) {
      return;
    }
    if (this._conflictCodeLensDisposable) return;
    const suffix = String(this.instanceId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
    const cmdCurrent = `codelab.merge.acceptCurrent.${suffix}`;
    const cmdIncoming = `codelab.merge.acceptIncoming.${suffix}`;
    const cmdBoth = `codelab.merge.acceptBoth.${suffix}`;
    const cmdCompare = `codelab.merge.compare.${suffix}`;
    const disposables = [];
    disposables.push(
      m.editor.registerCommand(cmdCurrent, (_accessor, relPath, blockIndex) => {
        if (!this._destroyed && relPath) {
          this.resolveConflictInFile(relPath, blockIndex, 'current');
        }
      })
    );
    disposables.push(
      m.editor.registerCommand(cmdIncoming, (_accessor, relPath, blockIndex) => {
        if (!this._destroyed && relPath) {
          this.resolveConflictInFile(relPath, blockIndex, 'incoming');
        }
      })
    );
    disposables.push(
      m.editor.registerCommand(cmdBoth, (_accessor, relPath, blockIndex) => {
        if (!this._destroyed && relPath) {
          this.resolveConflictInFile(relPath, blockIndex, 'both');
        }
      })
    );
    disposables.push(
      m.editor.registerCommand(cmdCompare, (_accessor, relPath, blockIndex) => {
        if (!this._destroyed && relPath) {
          this._openConflictCompareDiff(relPath, blockIndex);
        }
      })
    );
    this._conflictCommandDisposables = disposables;
    const langIds =
      typeof m.languages.getLanguages === 'function'
        ? Array.from(
            /* @__PURE__ */ new Set([
              '*',
              'plaintext',
              ...m.languages
                .getLanguages()
                .map((l) => (l && typeof l.id === 'string' ? l.id : ''))
                .filter(Boolean)
            ])
          )
        : '*';
    this._conflictCodeLensDisposable = m.languages.registerCodeLensProvider(langIds, {
      provideCodeLenses: (model) => {
        if (this._destroyed) return { lenses: [], dispose() {} };
        const relPath = this._findRelPathForMonacoModel(model);
        if (!relPath) return { lenses: [], dispose() {} };
        const scmMod = root.CodeLabScm;
        if (!scmMod || typeof scmMod.parseMergeConflicts !== 'function') {
          return { lenses: [], dispose() {} };
        }
        const blocks = scmMod.parseMergeConflicts(model.getValue());
        if (!blocks || blocks.length === 0) return { lenses: [], dispose() {} };
        const RangeCtor = m.Range;
        const lenses = [];
        for (const block of blocks) {
          const range =
            typeof RangeCtor === 'function'
              ? new RangeCtor(block.startLine, 1, block.startLine, 1)
              : {
                  startLineNumber: block.startLine,
                  startColumn: 1,
                  endLineNumber: block.startLine,
                  endColumn: 1
                };
          lenses.push(
            {
              range,
              command: {
                id: cmdCurrent,
                title: 'Accept Current Change',
                arguments: [relPath, block.index]
              }
            },
            {
              range,
              command: {
                id: cmdIncoming,
                title: 'Accept Incoming Change',
                arguments: [relPath, block.index]
              }
            },
            {
              range,
              command: {
                id: cmdBoth,
                title: 'Accept Both Changes',
                arguments: [relPath, block.index]
              }
            },
            {
              range,
              command: {
                id: cmdCompare,
                title: 'Compare Changes',
                arguments: [relPath, block.index]
              }
            }
          );
        }
        return { lenses, dispose() {} };
      },
      resolveCodeLens: (_model, codeLens) => codeLens
    });
  },
  _updateEditorConflictDecorations() {
    if (!this._conflictCodeLensDisposable) {
      this._registerMergeConflictCodeLens(this.monaco);
    }
    if (!this.editor || !this.monaco) return;
    const clearDecorations = () => {
      if (this._conflictDecorations && typeof this._conflictDecorations.clear === 'function') {
        try {
          this._conflictDecorations.clear();
        } catch (_err) {
          void _err;
        }
      }
    };
    if (
      !this.activeFile ||
      this.activeTab === '__settings__' ||
      this.activeTab === '__welcome__' ||
      this._activeScmDiffFile
    ) {
      clearDecorations();
      return;
    }
    const scmMod = root.CodeLabScm;
    const RangeCtor = this.monaco.Range;
    if (
      !scmMod ||
      typeof scmMod.parseMergeConflicts !== 'function' ||
      typeof RangeCtor !== 'function'
    ) {
      clearDecorations();
      return;
    }
    const content = Object.hasOwn(this.files, this.activeFile)
      ? String(this.files[this.activeFile] ?? '')
      : '';
    const blocks = scmMod.parseMergeConflicts(content);
    if (!blocks || blocks.length === 0) {
      clearDecorations();
      return;
    }
    const decorations = [];
    for (const block of blocks) {
      decorations.push({
        range: new RangeCtor(block.startLine, 1, block.startLine, 1),
        options: { isWholeLine: true, className: 'codelab-conflict-current-header' }
      });
      if (block.separatorLine - 1 >= block.startLine + 1) {
        decorations.push({
          range: new RangeCtor(block.startLine + 1, 1, block.separatorLine - 1, 1),
          options: { isWholeLine: true, className: 'codelab-conflict-current-content' }
        });
      }
      decorations.push({
        range: new RangeCtor(block.separatorLine, 1, block.separatorLine, 1),
        options: { isWholeLine: true, className: 'codelab-conflict-splitter' }
      });
      if (block.endLine - 1 >= block.separatorLine + 1) {
        decorations.push({
          range: new RangeCtor(block.separatorLine + 1, 1, block.endLine - 1, 1),
          options: { isWholeLine: true, className: 'codelab-conflict-incoming-content' }
        });
      }
      decorations.push({
        range: new RangeCtor(block.endLine, 1, block.endLine, 1),
        options: { isWholeLine: true, className: 'codelab-conflict-incoming-header' }
      });
    }
    if (typeof this.editor.createDecorationsCollection === 'function') {
      if (!this._conflictDecorations) {
        this._conflictDecorations = this.editor.createDecorationsCollection(decorations);
      } else {
        this._conflictDecorations.set(decorations);
      }
    }
  },
  _renderConflictBanner() {
    if (!this.container) return;
    const bannerEl = this.container.querySelector('#cl-conflict-banner');
    if (!bannerEl) return;
    const scmMod = root.CodeLabScm;
    const primaryFile = this.activeFile;
    if (
      !primaryFile ||
      this._activeScmDiffFile ||
      this.activeTab === '__settings__' ||
      this.activeTab === '__welcome__' ||
      !scmMod ||
      typeof scmMod.parseMergeConflicts !== 'function' ||
      !Object.hasOwn(this.files, primaryFile)
    ) {
      bannerEl.hidden = true;
      bannerEl.style.display = 'none';
      bannerEl.innerHTML = '';
      return;
    }
    const blocks = scmMod.parseMergeConflicts(String(this.files[primaryFile] ?? ''));
    if (!blocks || blocks.length === 0) {
      bannerEl.hidden = true;
      bannerEl.style.display = 'none';
      bannerEl.innerHTML = '';
      return;
    }
    bannerEl.hidden = false;
    bannerEl.style.display = 'flex';
    bannerEl.innerHTML = `
      <span class="codelab-conflict-banner__label">
        <strong>Merge Conflict</strong> (${blocks.length} conflict${blocks.length === 1 ? '' : 's'} in ${escapeHtml(primaryFile)})
      </span>
      <div class="codelab-conflict-banner__actions">
        <button type="button" class="codelab-btn codelab-scm-mini-btn" data-cl-action="scm-conflict-resolve-all" data-scm-path="${escapeHtml(primaryFile)}" data-conflict-choice="current">Accept Current</button>
        <button type="button" class="codelab-btn codelab-scm-mini-btn" data-cl-action="scm-conflict-resolve-all" data-scm-path="${escapeHtml(primaryFile)}" data-conflict-choice="incoming">Accept Incoming</button>
        <button type="button" class="codelab-btn codelab-scm-mini-btn" data-cl-action="scm-conflict-resolve-all" data-scm-path="${escapeHtml(primaryFile)}" data-conflict-choice="both">Accept Both</button>
        <button type="button" class="codelab-btn codelab-scm-mini-btn" data-cl-action="scm-conflict-compare-file" data-scm-path="${escapeHtml(primaryFile)}">Compare</button>
      </div>
    `;
  },
  getGitLog(limit = 20, opts = null) {
    const gs = this._getGitState();
    if (!gs || !Array.isArray(gs.commits)) return [];
    const max = Math.max(1, Number(limit) || 20);
    const offset = opts && Number(opts.offset) > 0 ? Math.floor(Number(opts.offset)) : 0;
    const rawQuery = opts && typeof opts.query === 'string' ? opts.query.trim().toLowerCase() : '';
    const source = rawQuery
      ? gs.commits.filter((c) => {
          const hash = String((c && c.hash) || '').toLowerCase();
          const msg = String((c && c.message) || '').toLowerCase();
          const author = String((c && c.author) || '').toLowerCase();
          return hash.includes(rawQuery) || msg.includes(rawQuery) || author.includes(rawQuery);
        })
      : gs.commits;
    return source.slice(offset, offset + max).map((c) => ({
      hash: String(c.hash || ''),
      message: String(c.message || ''),
      author: String(c.author || 'CodeLab Developer <dev@codelab.internal>'),
      date: String(c.date || ''),
      timestamp: Number(c.timestamp || 0)
    }));
  },
  openScmDiff(relPath, opts = {}) {
    const cleanRel = String(relPath || '')
      .trim()
      .replace(/^\/+/, '');
    if (!cleanRel) return false;
    this._captureInlineDiffTrigger();
    this._dismissActiveInlineDiffs({ skipSync: true, restoreFocus: false });
    if (this.activeTab === '__settings__' || this.activeTab === '__welcome__') {
      this.activeTab = this.activeFile || null;
    }
    this._activeScmDiffFile = cleanRel;
    this._activeScmDiffStaged = Boolean(opts && opts.staged);
    this._activeScmDiffOptions = opts && typeof opts === 'object' ? { ...opts } : null;
    this._syncActiveFileToView();
    return true;
  },
  closeScmDiff(opts = {}) {
    if (!this._activeScmDiffFile) return false;
    this._activeScmDiffFile = null;
    this._activeScmDiffStaged = false;
    this._activeScmDiffOptions = null;
    if (this._scmDiffManager && typeof this._scmDiffManager.closeInlineDiff === 'function') {
      try {
        this._scmDiffManager.closeInlineDiff({ skipSync: true, restoreFocus: false });
      } catch (_err) {
        void _err;
      }
    }
    this._syncActiveFileToView();
    if (opts && opts.restoreFocus === false) {
      this._clearInlineDiffReturnFocus();
    } else {
      this._restoreInlineDiffFocus();
    }
    return true;
  },
  _renderInlineScmDiff(hostEl) {
    if (!hostEl || !this._activeScmDiffFile) return;
    const focusCtrl = this._getInlineDiffFocusController();
    focusCtrl?.captureTrigger(hostEl);
    const focusSnapshot = focusCtrl ? focusCtrl.captureRenderFocus(hostEl) : null;
    const relPath = this._activeScmDiffFile;
    const isStaged = Boolean(this._activeScmDiffStaged);
    const customOpts = this._activeScmDiffOptions;
    const hasCustomTexts = Boolean(
      customOpts &&
      typeof customOpts.leftText === 'string' &&
      typeof customOpts.rightText === 'string'
    );
    const gs = this._getGitState();
    const headMap = (gs && (gs.headFiles || gs.headSnapshot)) || {};
    const leftText = hasCustomTexts
      ? String(customOpts.leftText)
      : Object.hasOwn(headMap, relPath)
        ? String(headMap[relPath] ?? '')
        : '';
    let rightText = '';
    if (hasCustomTexts) {
      rightText = String(customOpts.rightText);
    } else if (isStaged && gs && (gs.staged instanceof Map || gs.stagedFiles instanceof Map)) {
      const sMap = gs.staged instanceof Map ? gs.staged : gs.stagedFiles;
      if (sMap.has(relPath)) {
        const val = sMap.get(relPath);
        rightText = val === null || val === void 0 ? '' : String(val);
      } else {
        rightText = Object.hasOwn(this.files, relPath) ? String(this.files[relPath] ?? '') : '';
      }
    } else {
      rightText = Object.hasOwn(this.files, relPath) ? String(this.files[relPath] ?? '') : '';
    }
    const leftLabel =
      customOpts && typeof customOpts.leftLabel === 'string'
        ? customOpts.leftLabel
        : Object.hasOwn(headMap, relPath)
          ? `HEAD:${relPath}`
          : `${relPath} (Untracked)`;
    const rightLabel =
      customOpts && typeof customOpts.rightLabel === 'string'
        ? customOpts.rightLabel
        : isStaged
          ? `Index (Staged): ${relPath}`
          : `Working Tree: ${relPath}`;
    const diff = this._computeLineDiff(leftText, rightText);
    const hasFileInWorktree = Object.hasOwn(this.files, relPath);
    const hasMonacoDiffApi = Boolean(
      this.monaco && this.monaco.editor && typeof this.monaco.editor.createDiffEditor === 'function'
    );
    const hasDiffManagerCls = Boolean(
      _wbComponents && typeof _wbComponents.CodeLabDiffEditorManager === 'function'
    );
    const canUseMonacoDiff = hasMonacoDiffApi && hasDiffManagerCls;
    const sideBySide = this._getDiffRenderSideBySide();
    if (
      hasMonacoDiffApi &&
      !hasDiffManagerCls &&
      !this._diffEditorChunkLoadFailed &&
      _wbComponents &&
      typeof _wbComponents.ensureDiffEditorChunk === 'function'
    ) {
      Promise.resolve(_wbComponents.ensureDiffEditorChunk())
        .then((mod) => {
          if (!mod || typeof mod.CodeLabDiffEditorManager !== 'function') {
            this._diffEditorChunkLoadFailed = true;
            return;
          }
          if (
            !this._destroyed &&
            this._activeScmDiffFile === relPath &&
            Boolean(this._activeScmDiffStaged) === isStaged &&
            hostEl &&
            hostEl.isConnected !== false
          ) {
            this._renderInlineScmDiff(hostEl);
          }
        })
        .catch(() => {
          this._diffEditorChunkLoadFailed = true;
        });
    }
    if (this._scmDiffManager && typeof this._scmDiffManager.closeInlineDiff === 'function') {
      try {
        this._scmDiffManager.closeInlineDiff({ skipSync: true, restoreFocus: false });
      } catch (_err) {
        void _err;
      }
      hostEl.hidden = false;
      if (hostEl.style) hostEl.style.display = 'flex';
    }
    const navDisabledAttr = canUseMonacoDiff ? '' : ' disabled';
    const headerHtml = `
        <div class="codelab-scm-diff-header">
          <div class="codelab-scm-diff-header__title">
            <strong>${escapeHtml(relPath)}</strong>
            <span class="codelab-scm-diff-header__meta">${escapeHtml(leftLabel)} &rarr; ${escapeHtml(rightLabel)}</span>
            <span class="codelab-scm-diff-stats">
              <span class="codelab-scm-diff-stats__add">+${diff.added}</span>
              <span class="codelab-scm-diff-stats__del">\u2212${diff.removed}</span>
            </span>
          </div>
          <div class="codelab-scm-diff-header__actions">
            <button type="button" class="codelab-btn" data-cl-action="scm-diff-prev" title="Previous Change" aria-label="Previous Change"${navDisabledAttr}>${CL_ICONS.chevronUp}</button>
            <button type="button" class="codelab-btn" data-cl-action="scm-diff-next" title="Next Change" aria-label="Next Change"${navDisabledAttr}>${CL_ICONS.chevronDown}</button>
            ${canUseMonacoDiff ? `<button type="button" class="codelab-btn" data-cl-action="scm-toggle-diff-mode" title="Toggle Side-by-Side / Inline Diff" aria-pressed="${String(!sideBySide)}">${sideBySide ? 'Inline' : 'Side-by-Side'}</button>` : ''}
            ${hasFileInWorktree ? `<button type="button" class="codelab-btn" data-cl-action="scm-diff-open-editor" data-scm-path="${escapeHtml(relPath)}" title="Open File in Editor">Open File</button>` : ''}
            <button type="button" class="codelab-btn" data-cl-action="scm-close-diff" title="Close Diff View" aria-label="Close Diff">Close Diff</button>
          </div>
        </div>
      `;
    if (canUseMonacoDiff) {
      hostEl.innerHTML = `${headerHtml}<div class="codelab-scm-monaco-diff" style="flex:1;min-height:0;position:relative;"></div>`;
      const monacoDiffSlot = hostEl.querySelector('.codelab-scm-monaco-diff');
      if (monacoDiffSlot) {
        if (!this._scmDiffManager) {
          this._scmDiffManager = new _wbComponents.CodeLabDiffEditorManager(this);
        }
        const mounted =
          typeof this._scmDiffManager.mountMonacoDiffIntoSlot === 'function'
            ? this._scmDiffManager.mountMonacoDiffIntoSlot(monacoDiffSlot, {
                relPath,
                originalContent: leftText,
                modifiedContent: rightText,
                sideBySide,
                readOnly: true
              })
            : false;
        if (mounted) {
          focusCtrl?.restoreAfterRender(hostEl, focusSnapshot);
          return;
        }
      }
    }
    const linesHtml = diff.hunks
      .map((h) => {
        const cls =
          h.type === 'add'
            ? 'codelab-diff-line--add codelab-scm-diff-line--add'
            : h.type === 'del'
              ? 'codelab-diff-line--del codelab-scm-diff-line--del'
              : 'codelab-diff-line--same';
        const prefix = h.type === 'add' ? '+' : h.type === 'del' ? '-' : ' ';
        return `
          <div class="codelab-diff-line ${cls}" data-diff-type="${h.type}">
            <span class="codelab-diff-gutter">${h.oldLine || ''}</span>
            <span class="codelab-diff-gutter">${h.newLine || ''}</span>
            <span class="codelab-diff-prefix">${prefix}</span>
            <span class="codelab-diff-code">${escapeHtml(h.text)}</span>
          </div>
        `;
      })
      .join('');
    hostEl.innerHTML = `
        ${headerHtml}
        <div class="codelab-scm-diff-body codelab-diff-unified">
          ${linesHtml || '<div class="codelab-sidebar-empty">No line differences.</div>'}
        </div>
      `;
    focusCtrl?.restoreAfterRender(hostEl, focusSnapshot);
  },
  _initGitRepoInScm() {
    const scmMod = root.CodeLabScm;
    this._syncFilesToShellVfs();
    if (scmMod && typeof scmMod.initRepository === 'function') {
      if (this.shell) {
        scmMod.initRepository(this.shell, { snapshotExisting: false });
      } else {
        const gs = this._getGitState();
        if (gs) scmMod.initRepository(gs, { snapshotExisting: false });
      }
    } else {
      const gs = this._getGitState();
      if (gs) gs.initialized = true;
    }
    this._saveState();
    this._renderFileLists();
    this._renderScmSidebar();
    this._updateStatusBar();
  },
  setGitHubToken(token) {
    const clean = typeof token === 'string' ? token.trim() : '';
    this._githubTokenSession = clean;
    if (typeof shellSetGitHubToken === 'function') {
      shellSetGitHubToken(clean);
    }
    return clean.length > 0;
  },
  getGitHubToken() {
    if (typeof shellGetGitHubToken === 'function') {
      const shared = shellGetGitHubToken();
      if (shared) return shared;
    }
    return typeof this._githubTokenSession === 'string' ? this._githubTokenSession : '';
  },
  clearGitHubToken() {
    this._githubTokenSession = '';
    if (typeof shellClearGitHubToken === 'function') {
      shellClearGitHubToken();
    }
  },
  hasGitHubToken() {
    return this.getGitHubToken().length > 0;
  },
  _isGitHubRemoteConfigured(gs) {
    const remoteUrl = gs && (gs.remoteUrl || (gs.remotes && gs.remotes.origin));
    if (!remoteUrl || typeof parseGitHubRepoUrl !== 'function') return false;
    return Boolean(parseGitHubRepoUrl(remoteUrl));
  },
  async _runScmRemoteAction(busyLabel, fn) {
    this._scmRemoteBusy = busyLabel;
    this._scmRemoteNotice = null;
    this._renderScmSidebar();
    try {
      const res = await fn();
      this._scmRemoteBusy = '';
      this._renderScmSidebar();
      this._updateStatusBar();
      return res;
    } catch (err) {
      this._scmRemoteBusy = '';
      const errMsg = err && err.message ? String(err.message) : String(err);
      const isDirtyWorktree = Boolean(
        (err && err.code === 'DIRTY_WORKTREE') || errMsg.includes('would be overwritten by pull')
      );
      this._scmRemoteNotice = {
        kind: 'error',
        code: isDirtyWorktree ? 'DIRTY_WORKTREE' : void 0,
        action: isDirtyWorktree ? 'stash-and-pull' : void 0,
        message: errMsg
      };
      this._renderScmSidebar();
      return null;
    }
  },
  async fetchGitHubChanges() {
    const gs = this._getGitState();
    if (!gs || typeof shellFetchGitHubRemote !== 'function') return null;
    return this._runScmRemoteAction('Fetching...', async () => {
      const res = await shellFetchGitHubRemote(gs, {
        token: this.getGitHubToken() || void 0,
        fetchImpl: this._getRemoteFetchImpl()
      });
      this._scmRemoteNotice = res.unpublished
        ? {
            kind: 'info',
            message: `Branch '${res.branch}' is not yet published on GitHub (ahead ${res.ahead}).`
          }
        : res.ahead === 0 && res.behind === 0
          ? {
              kind: 'success',
              message: `Branch '${res.branch}' is up to date with origin/${res.branch}.`
            }
          : {
              kind: 'info',
              message: `Synced '${res.branch}': ahead ${res.ahead}, behind ${res.behind}.`
            };
      return res;
    });
  },
  async pullGitHubChanges() {
    const gs = this._getGitState();
    const vfs = this.shell && this.shell.vfs ? this.shell.vfs : null;
    if (!gs || !vfs || typeof shellPullGitHubRemote !== 'function') return null;
    return this._runScmRemoteAction('Pulling...', async () => {
      const updatedSet = /* @__PURE__ */ new Set();
      const removedSet = /* @__PURE__ */ new Set();
      const res = await shellPullGitHubRemote(gs, vfs, {
        targetDir: gs.repoRoot || '/workspace',
        token: this.getGitHubToken() || void 0,
        fetchImpl: this._getRemoteFetchImpl(),
        onFile: (_abs, text, rel) => {
          if (rel) {
            this.files[rel] = String(text ?? '');
            updatedSet.add(rel);
            removedSet.delete(rel);
          }
        },
        onDelete: (_abs, rel) => {
          if (rel) {
            delete this.files[rel];
            removedSet.add(rel);
            updatedSet.delete(rel);
          }
        }
      });
      if (res.status === 'up-to-date') {
        this._scmRemoteNotice = {
          kind: 'success',
          message: `Already up to date with origin/${res.branch}.`
        };
      } else {
        for (const rel of res.updatedFiles || []) {
          if (rel) updatedSet.add(rel);
        }
        for (const rel of res.removedFiles || []) {
          if (rel) removedSet.add(rel);
        }
        for (const rel of updatedSet) {
          if (!Object.hasOwn(this.files, rel)) continue;
          const content = String(this.files[rel] ?? '');
          if (this.folders && typeof this.folders.add === 'function') {
            const parts = rel.split('/');
            let cur = '';
            for (let i = 0; i < parts.length - 1; i++) {
              cur = cur ? `${cur}/${parts[i]}` : parts[i];
              this.folders.add(cur);
            }
          }
          if (this._dirtyFiles) this._dirtyFiles.delete(rel);
          if (this._savedSnapshot) this._savedSnapshot[rel] = content;
          const model =
            this.models && typeof this.models.get === 'function' ? this.models.get(rel) : null;
          if (
            model &&
            typeof model.getValue === 'function' &&
            typeof model.setValue === 'function'
          ) {
            if (model.getValue() !== content) model.setValue(content);
          }
          if (typeof this._lintFile === 'function') this._lintFile(rel);
        }
        if (this.models && typeof this.models.entries === 'function') {
          for (const [rel, model] of Array.from(this.models.entries())) {
            if (!Object.hasOwn(this.files, rel)) {
              removedSet.add(rel);
            } else if (
              model &&
              typeof model.getValue === 'function' &&
              typeof model.setValue === 'function'
            ) {
              const latest = String(this.files[rel] ?? '');
              if (model.getValue() !== latest) model.setValue(latest);
            }
          }
        }
        for (const rel of removedSet) {
          delete this.files[rel];
          if (this._compareSelectedFile === rel) {
            this._compareSelectedFile = null;
          }
          if (this._dirtyFiles) this._dirtyFiles.delete(rel);
          if (this._savedSnapshot) delete this._savedSnapshot[rel];
          if (typeof this._clearDiagnosticsForPath === 'function') {
            this._clearDiagnosticsForPath(rel, false);
          }
          const model =
            this.models && typeof this.models.get === 'function' ? this.models.get(rel) : null;
          if (model) {
            if (typeof model.dispose === 'function') model.dispose();
            this.models.delete(rel);
          }
          if (Array.isArray(this.editorGroups) && this.editorGroups.length > 0) {
            for (const grp of this.editorGroups) {
              let tabIdx = -1;
              if (Array.isArray(grp.openTabs)) {
                tabIdx = grp.openTabs.indexOf(rel);
                if (tabIdx !== -1) {
                  grp.openTabs.splice(tabIdx, 1);
                }
              }
              if (Array.isArray(grp.pinnedTabs)) {
                const pinIdx = grp.pinnedTabs.indexOf(rel);
                if (pinIdx !== -1) {
                  grp.pinnedTabs.splice(pinIdx, 1);
                }
              }
              if (grp.activeFile === rel) {
                if (grp.openTabs && grp.openTabs.length > 0) {
                  grp.activeFile =
                    grp.openTabs[Math.max(0, Math.min(tabIdx, grp.openTabs.length - 1))];
                } else {
                  grp.activeFile = null;
                }
                if (grp.id === 'primary') {
                  if (this.activeTab !== '__settings__' && this.activeTab !== '__welcome__') {
                    this.activeTab = grp.activeFile;
                  }
                } else {
                  grp.activeTab = grp.activeFile;
                }
              }
            }
          } else if (Array.isArray(this.openTabs)) {
            const tabIdx = this.openTabs.indexOf(rel);
            if (tabIdx !== -1) {
              this.openTabs.splice(tabIdx, 1);
              if (this.activeFile === rel) {
                this.activeFile =
                  this.openTabs.length > 0
                    ? this.openTabs[Math.max(0, Math.min(tabIdx, this.openTabs.length - 1))]
                    : null;
                if (this.activeTab !== '__settings__' && this.activeTab !== '__welcome__') {
                  this.activeTab = this.activeFile;
                }
              }
            }
          }
        }
        if (removedSet.size > 0) {
          const secAfterPull =
            typeof this._getSecondaryGroup === 'function' ? this._getSecondaryGroup() : null;
          if (
            secAfterPull &&
            Array.isArray(secAfterPull.openTabs) &&
            secAfterPull.openTabs.length === 0 &&
            typeof this._collapseSecondaryGroup === 'function'
          ) {
            this._collapseSecondaryGroup();
          }
        }
        const changed = (res.updatedFiles?.length || 0) + (res.removedFiles?.length || 0);
        if (res.status === 'conflict') {
          const conflictList = Array.isArray(res.conflicts) ? res.conflicts : [];
          this._scmRemoteNotice = {
            kind: 'error',
            message: `Merge conflict in ${conflictList.length} file${conflictList.length === 1 ? '' : 's'} (${conflictList.join(', ')}). Resolve conflict markers and commit.`
          };
          if (
            conflictList.length > 0 &&
            !conflictList.includes(this.activeFile) &&
            typeof this.openFile === 'function'
          ) {
            this.openFile(conflictList[0]);
          }
        } else if (res.status === 'merged') {
          const aheadCount = res.ahead || 1;
          this._scmRemoteNotice = {
            kind: 'success',
            message: `Merged origin/${res.branch} (${changed} file${changed === 1 ? '' : 's'} changed, ${aheadCount} commit${aheadCount === 1 ? '' : 's'} ahead).`
          };
        } else {
          this._scmRemoteNotice = {
            kind: 'success',
            message: `Pulled ${changed} file${changed === 1 ? '' : 's'} from origin/${res.branch} (${String(res.remoteSha || '').slice(0, 7)}).`
          };
        }
        this._syncActiveFileToView();
        if (typeof this._updateProblemsBadge === 'function') this._updateProblemsBadge();
        this._renderFileLists();
        this._updateEditorGitGutter();
        this._saveState({ flushFiles: true });
      }
      return res;
    });
  },
  async stashAndPullGitHubChanges() {
    const stashRes = this.stashGitChanges('Auto-stash before pull', true);
    if (!stashRes || !stashRes.ok) {
      this._scmRemoteNotice = {
        kind: 'error',
        message: (stashRes && stashRes.label) || 'Could not stash local changes before pull.'
      };
      this._renderScmSidebar();
      return null;
    }
    this._scmStashesCollapsed = false;
    return this.pullGitHubChanges();
  },
  async pushGitHubChanges(opts = {}) {
    const gs = this._getGitState();
    if (!gs || typeof shellPushGitHubRemote !== 'function') return null;
    if (!this.hasGitHubToken()) {
      this._scmConnectingGitHub = true;
      this._scmRemoteNotice = {
        kind: 'error',
        message: 'Connect a GitHub Personal Access Token before pushing.'
      };
      this._renderScmSidebar();
      return null;
    }
    return this._runScmRemoteAction('Pushing...', async () => {
      const res = await shellPushGitHubRemote(gs, {
        token: this.getGitHubToken(),
        fetchImpl: this._getRemoteFetchImpl(),
        message: opts && opts.message ? opts.message : void 0
      });
      this._scmRemoteNotice =
        res.status === 'up-to-date'
          ? { kind: 'info', message: `Everything up-to-date on origin/${res.branch}.` }
          : {
              kind: 'success',
              message: `${res.createdBranch ? 'Published branch' : 'Pushed'} '${res.branch}' to GitHub (${String(res.remoteSha || '').slice(0, 7)}).`
            };
      return res;
    });
  },
  async commitAndPushGitChanges(message) {
    const msg = typeof message === 'string' ? message.trim() : '';
    if (!msg) return false;
    const hash = this.commitGitChanges(msg);
    if (!hash) {
      this._renderScmSidebar();
      return false;
    }
    return Boolean(await this.pushGitHubChanges({ message: msg }));
  },
  async openGitHubPullRequest(opts = {}) {
    const gs = this._getGitState();
    if (!gs || typeof shellCreateGitHubPullRequest !== 'function') return null;
    if (!this.hasGitHubToken()) {
      this._scmConnectingGitHub = true;
      this._scmRemoteNotice = {
        kind: 'error',
        message: 'Connect a GitHub Personal Access Token before opening a pull request.'
      };
      this._renderScmSidebar();
      return null;
    }
    return this._runScmRemoteAction('Creating PR...', async () => {
      const pr = await shellCreateGitHubPullRequest(gs, {
        token: this.getGitHubToken(),
        fetchImpl: this._getRemoteFetchImpl(),
        head: opts.head || gs.branch,
        base: opts.base || gs.remoteDefaultBranch || 'main',
        title: opts.title,
        body: opts.body
      });
      this._scmOpeningPr = false;
      this._scmCreatedPr = pr;
      return pr;
    });
  },
  _renderScmSidebar() {
    if (!this.container) return;
    const bodyEl = this.container.querySelector('#cl-scm-view-body');
    if (!bodyEl) return;
    const gs = this._getGitState();
    const isInitialized = this._hasActiveGitRepository(gs);
    if (!isInitialized) {
      bodyEl.innerHTML = `
          <div class="codelab-scm-empty">
            <div class="codelab-sidebar-empty">The current workspace does not have an active Git repository.</div>
            <button type="button" class="codelab-btn codelab-btn--primary" id="cl-scm-init-btn" data-cl-action="scm-init" style="width:100%;justify-content:center;">
              Initialize Repository
            </button>
            <button type="button" class="codelab-btn" id="cl-scm-clone-btn" data-cl-action="open-clone-modal" style="width:100%;justify-content:center;margin-top:8px;">
              Clone Repository
            </button>
          </div>
        `;
      this._updateScmActivityBadge();
      return;
    }
    const branch = gs && gs.branch ? gs.branch : 'main';
    const branches = this.listGitBranches();
    const otherBranches = branches.filter((b) => !b.current);
    const statusList = this.getGitStatus();
    const conflictedPaths = this._listConflictedFiles();
    const conflictedSet = new Set(conflictedPaths);
    const stagedEntries = statusList.filter((e) => e && e.staged);
    const unstagedEntries = statusList.filter((e) => e && !e.staged && !conflictedSet.has(e.path));
    const stashes = this.listGitStashes();
    const scmMod = root.CodeLabScm;
    const existingInput = bodyEl.querySelector('#cl-scm-commit-input');
    const hadCommitFocus = Boolean(
      existingInput && typeof document !== 'undefined' && document.activeElement === existingInput
    );
    const selStart =
      existingInput && typeof existingInput.selectionStart === 'number'
        ? existingInput.selectionStart
        : null;
    const selEnd =
      existingInput && typeof existingInput.selectionEnd === 'number'
        ? existingInput.selectionEnd
        : null;
    const draftMsg = existingInput ? existingInput.value : '';
    const renderEntryRow = (entry, isStaged) => {
      const codeChar = isStaged
        ? entry.index && entry.index !== ' '
          ? entry.index
          : 'M'
        : entry.worktree && entry.worktree !== ' '
          ? entry.worktree
          : entry.index || 'U';
      return `
          <div class="codelab-scm-entry codelab-scm-item" role="listitem" data-cl-scm-file="${escapeHtml(entry.path)}" data-scm-path="${escapeHtml(entry.path)}" data-scm-staged="${isStaged}">
            <button type="button" class="codelab-scm-entry__file" data-cl-action="scm-open-file" data-scm-path="${escapeHtml(entry.path)}" title="View Diff for ${escapeHtml(entry.path)}">
              <span>${escapeHtml(entry.path)}</span>
            </button>
            <span class="codelab-scm-entry__actions">
              ${
                isStaged
                  ? `<button type="button" class="codelab-explorer__btn" data-cl-action="scm-unstage-file" data-scm-path="${escapeHtml(entry.path)}" title="Unstage Changes" aria-label="Unstage ${escapeHtml(entry.path)}">&minus;</button>`
                  : `<button type="button" class="codelab-explorer__btn" data-cl-action="scm-discard-file" data-scm-path="${escapeHtml(entry.path)}" title="Discard Changes" aria-label="Discard ${escapeHtml(entry.path)}">&#x21BA;</button>
                   <button type="button" class="codelab-explorer__btn" data-cl-action="scm-stage-file" data-scm-path="${escapeHtml(entry.path)}" title="Stage Changes" aria-label="Stage ${escapeHtml(entry.path)}">+</button>`
              }
              <span class="codelab-scm-entry__status" title="${escapeHtml(entry.status || '')}">${escapeHtml(codeChar)}</span>
            </span>
          </div>
        `;
    };
    const totalCommits = gs && Array.isArray(gs.commits) ? gs.commits.length : 0;
    const historyQuery = String(this._scmHistoryQuery || '').trim();
    const historyLimit = Math.max(
      Number(this._scmHistoryPageSize) || 10,
      Number(this._scmHistoryLimit) || 10
    );
    const allFilteredCommits = this.getGitLog(Math.max(totalCommits, 1), {
      query: historyQuery
    });
    const matchedTotal = allFilteredCommits.length;
    const commits = allFilteredCommits.slice(0, historyLimit);
    const hasMoreCommits = matchedTotal > commits.length;
    const expandedCommits =
      this._scmExpandedCommits instanceof Set
        ? this._scmExpandedCommits
        : /* @__PURE__ */ new Set();
    const commitsHtml =
      totalCommits > 0
        ? `
          <div class="codelab-scm-section" data-scm-section="commits">
            <div class="codelab-scm-section__header">
              <span>Commit History (${historyQuery ? `${matchedTotal}/${totalCommits}` : totalCommits})</span>
            </div>
            <div class="codelab-scm-history-search">
              <input id="cl-scm-history-filter" class="codelab-sidebar-input codelab-scm-history-filter" type="search" placeholder="Filter by hash, message, or author..." aria-label="Filter commit history" value="${escapeHtml(this._scmHistoryQuery || '')}" autocomplete="off" />
            </div>
            <div class="codelab-scm-commits" role="list">
              ${
                commits.length > 0
                  ? commits
                      .map((c) => {
                        const isExpanded = expandedCommits.has(c.hash);
                        const details =
                          isExpanded &&
                          gs &&
                          scmMod &&
                          typeof scmMod.getCommitDetails === 'function'
                            ? scmMod.getCommitDetails(gs, c.hash)
                            : null;
                        const formattedDate =
                          c.date || (c.timestamp ? new Date(c.timestamp).toLocaleString() : '');
                        const detailsHtml = isExpanded
                          ? `
                      <div class="codelab-scm-commit-details" data-scm-commit-details="${escapeHtml(c.hash)}">
                        <div class="codelab-scm-commit-meta">
                          <span class="codelab-scm-commit-author">${escapeHtml(c.author || '')}</span>
                          ${formattedDate ? `<span class="codelab-scm-commit-date">${escapeHtml(formattedDate)}</span>` : ''}
                        </div>
                        <div class="codelab-scm-commit-files" role="list">
                          ${
                            details && details.ok && details.files.length > 0
                              ? details.files
                                  .map(
                                    (f) => `
                                <div class="codelab-scm-entry codelab-scm-commit-file" role="listitem">
                                  <button type="button" class="codelab-scm-entry__file" data-cl-action="scm-open-commit-file" data-scm-commit="${escapeHtml(c.hash)}" data-scm-path="${escapeHtml(f.path)}" title="Inspect diff for ${escapeHtml(f.path)}">
                                    <span>${escapeHtml(f.path)}</span>
                                  </button>
                                  <span class="codelab-scm-entry__status" data-status="${escapeHtml(f.status)}">${escapeHtml(f.status)}</span>
                                </div>
                              `
                                  )
                                  .join('')
                              : '<div class="codelab-sidebar-empty">No file changes recorded.</div>'
                          }
                        </div>
                      </div>
                    `
                          : '';
                        return `
                <div class="codelab-scm-commit-item${isExpanded ? ' is-expanded' : ''}" role="listitem" data-scm-commit="${escapeHtml(c.hash)}">
                  <button type="button" class="codelab-scm-commit-row" data-cl-action="scm-toggle-commit" data-scm-commit="${escapeHtml(c.hash)}" aria-expanded="${isExpanded ? 'true' : 'false'}" title="Inspect commit ${escapeHtml(String(c.hash || '').slice(0, 7))}">
                    <span class="codelab-scm-commit-chevron" aria-hidden="true">${isExpanded ? '\u25BE' : '\u25B8'}</span>
                    <code>${escapeHtml(String(c.hash || '').slice(0, 7))}</code>
                    <span class="codelab-scm-commit-msg">${escapeHtml(c.message || '')}</span>
                  </button>
                  ${detailsHtml}
                </div>
              `;
                      })
                      .join('')
                  : '<div class="codelab-sidebar-empty">No commits match your filter.</div>'
              }
            </div>
            ${hasMoreCommits ? `<button type="button" id="cl-scm-history-load-more" class="codelab-btn codelab-scm-mini-btn codelab-scm-load-more-btn" data-cl-action="scm-history-load-more" title="Load 10 more commits">Load More (${matchedTotal - commits.length} remaining)</button>` : ''}
          </div>
        `
        : '';
    const stashesHtml = `
      <div class="codelab-scm-section" data-scm-section="stashes">
        <div class="codelab-scm-section__header">
          <button type="button" class="codelab-scm-section__toggle" data-cl-action="scm-toggle-stashes" aria-expanded="${this._scmStashesCollapsed ? 'false' : 'true'}">
            <span aria-hidden="true">${this._scmStashesCollapsed ? '\u25B8' : '\u25BE'}</span>
            <span>Stashes (${stashes.length})</span>
          </button>
          <button type="button" class="codelab-explorer__btn" id="cl-scm-stash-toggle-btn" data-cl-action="scm-stash-toggle" title="Stash Changes" aria-label="Stash Changes">+</button>
        </div>
        ${
          this._scmCreatingStash
            ? `
          <div class="codelab-scm-stash-form" id="cl-scm-stash-form">
            <input id="cl-scm-stash-message-input" class="codelab-sidebar-input" type="text" placeholder="Stash message (optional)" aria-label="Stash message" value="${escapeHtml(this._scmStashMessageDraft || '')}" autocomplete="off" />
            <label class="codelab-scm-stash-check">
              <input id="cl-scm-stash-untracked-input" type="checkbox"${this._scmStashIncludeUntracked ? ' checked' : ''} />
              <span>Include untracked files</span>
            </label>
            <div class="codelab-scm-auth-actions">
              <button type="button" class="codelab-btn codelab-btn--primary codelab-scm-mini-btn" id="cl-scm-stash-submit-btn" data-cl-action="scm-stash-submit">Stash</button>
              <button type="button" class="codelab-btn codelab-scm-mini-btn" data-cl-action="scm-stash-cancel">Cancel</button>
            </div>
          </div>
        `
            : ''
        }
        ${
          !this._scmStashesCollapsed
            ? `
          <div class="codelab-scm-list" id="cl-scm-stashes-list" role="list">
            ${
              stashes.length > 0
                ? stashes
                    .map(
                      (s) => `
                  <div class="codelab-scm-entry codelab-scm-stash-row" role="listitem" data-scm-stash-index="${s.index}">
                    <span class="codelab-scm-stash-label" title="${escapeHtml(s.message)}">
                      <code>stash@{${s.index}}</code>
                      <span>${escapeHtml(s.message)}</span>
                    </span>
                    <span class="codelab-scm-entry__actions">
                      <button type="button" class="codelab-explorer__btn" data-cl-action="scm-stash-apply" data-scm-stash-index="${s.index}" title="Apply Stash" aria-label="Apply stash@{${s.index}}">Apply</button>
                      <button type="button" class="codelab-explorer__btn" data-cl-action="scm-stash-pop" data-scm-stash-index="${s.index}" title="Pop Stash" aria-label="Pop stash@{${s.index}}">Pop</button>
                      <button type="button" class="codelab-explorer__btn" data-cl-action="scm-stash-drop" data-scm-stash-index="${s.index}" title="Drop Stash" aria-label="Drop stash@{${s.index}}">&times;</button>
                    </span>
                  </div>
                `
                    )
                    .join('')
                : '<div class="codelab-sidebar-empty">No stashes saved.</div>'
            }
          </div>
        `
            : ''
        }
      </div>
    `;
    const mergeChangesHtml =
      conflictedPaths.length > 0
        ? `
          <div class="codelab-scm-section" data-scm-section="merge-changes">
            <div class="codelab-scm-section__header">
              <span>Merge Changes (${conflictedPaths.length})</span>
            </div>
            <div class="codelab-scm-list" id="cl-scm-merge-list" role="list">
              ${conflictedPaths
                .map(
                  (p) => `
                <div class="codelab-scm-entry codelab-scm-item codelab-scm-conflict-entry" role="listitem" data-cl-scm-file="${escapeHtml(p)}" data-scm-path="${escapeHtml(p)}" data-scm-conflict="true">
                  <button type="button" class="codelab-scm-entry__file" data-cl-action="scm-open-conflict-file" data-scm-path="${escapeHtml(p)}" title="Open conflicted file ${escapeHtml(p)}">
                    <span>${escapeHtml(p)}</span>
                  </button>
                  <span class="codelab-scm-entry__actions">
                    <button type="button" class="codelab-explorer__btn" data-cl-action="scm-stage-file" data-scm-path="${escapeHtml(p)}" title="Stage Changes" aria-label="Stage ${escapeHtml(p)}">+</button>
                    <span class="codelab-scm-entry__status" data-status="C" title="Unresolved merge conflict">!</span>
                  </span>
                </div>
              `
                )
                .join('')}
            </div>
          </div>
        `
        : '';
    const branchOptionsHtml = branches
      .map(
        (b) =>
          `<option value="${escapeHtml(b.name)}"${b.current ? ' selected' : ''}>${escapeHtml(b.name)}</option>`
      )
      .join('');
    const otherBranchOptionsHtml = otherBranches
      .map((b) => `<option value="${escapeHtml(b.name)}">${escapeHtml(b.name)}</option>`)
      .join('');
    const mergeBranchFormHtml =
      this._scmMergingBranch && otherBranches.length > 0
        ? `
          <div class="codelab-scm-new-branch-form codelab-scm-branch-action-form" id="cl-scm-merge-branch-form">
            <div class="codelab-scm-new-branch-row">
              <select id="cl-scm-merge-branch-select" class="codelab-scm-branch-select" aria-label="Select branch to merge into ${escapeHtml(branch)}">
                ${otherBranchOptionsHtml}
              </select>
              <button type="button" class="codelab-btn codelab-btn--primary codelab-scm-mini-btn" id="cl-scm-merge-branch-submit" data-cl-action="scm-merge-branch-submit">Merge</button>
              <button type="button" class="codelab-btn codelab-scm-mini-btn" data-cl-action="scm-merge-branch-cancel">Cancel</button>
            </div>
          </div>
        `
        : '';
    const deleteBranchFormHtml =
      this._scmDeletingBranch && otherBranches.length > 0
        ? `
          <div class="codelab-scm-new-branch-form codelab-scm-branch-action-form" id="cl-scm-delete-branch-form">
            <div class="codelab-scm-new-branch-row">
              <select id="cl-scm-delete-branch-select" class="codelab-scm-branch-select" aria-label="Select branch to delete">
                ${otherBranchOptionsHtml}
              </select>
              <button type="button" class="codelab-btn codelab-btn--danger codelab-scm-mini-btn" id="cl-scm-delete-branch-submit" data-cl-action="scm-delete-branch-submit">Delete</button>
              <button type="button" class="codelab-btn codelab-scm-mini-btn" data-cl-action="scm-delete-branch-cancel">Cancel</button>
            </div>
          </div>
        `
        : '';
    const newBranchFormHtml = this._scmCreatingBranch
      ? `
          <div class="codelab-scm-new-branch-form">
            <div class="codelab-scm-new-branch-row">
              <input id="cl-scm-new-branch-input" class="codelab-sidebar-input" type="text" placeholder="New branch name..." aria-label="New branch name"${this._scmBranchError ? ' aria-invalid="true" aria-describedby="cl-scm-new-branch-error"' : ''} value="${escapeHtml(this._scmNewBranchDraft || '')}" autocomplete="off" />
              <button type="button" class="codelab-btn codelab-btn--primary" data-cl-action="scm-create-branch-submit" title="Create and Switch Branch">Create</button>
              <button type="button" class="codelab-btn" data-cl-action="scm-create-branch-cancel" title="Cancel Branch Creation">Cancel</button>
            </div>
            ${this._scmBranchError ? `<div id="cl-scm-new-branch-error" class="codelab-scm-branch-error" role="alert">${escapeHtml(this._scmBranchError)}</div>` : ''}
          </div>
        `
      : '';
    const hasToken = this.hasGitHubToken();
    const isGitHubRemote = this._isGitHubRemoteConfigured(gs);
    const hasAnyRemote = Boolean(gs && (gs.remoteUrl || (gs.remotes && gs.remotes.origin)));
    const isBusy = Boolean(this._scmRemoteBusy);
    const remoteTips = (gs && gs.remoteBranchTips) || {};
    const isBranchPublished = Boolean(remoteTips[branch]);
    const tracking =
      gs && gs.remoteTracking && gs.remoteTracking.branch === branch ? gs.remoteTracking : null;
    const aheadCount = tracking ? Number(tracking.ahead || 0) : 0;
    const behindCount = tracking ? Number(tracking.behind || 0) : 0;
    const pushLabel = isBranchPublished
      ? aheadCount > 0
        ? `Push \u2191${aheadCount}`
        : 'Push'
      : 'Publish Branch';
    const defaultBaseBranch = (gs && gs.remoteDefaultBranch) || 'main';
    const latestCommitMsg = (commits[0] && commits[0].message) || branch;
    const githubAuthHtml = `
        <div class="codelab-scm-auth-bar" data-scm-auth="${hasToken ? 'connected' : 'disconnected'}">
          ${
            hasToken
              ? `<span class="codelab-scm-auth-badge" id="cl-scm-github-status">GitHub Connected</span>
                 <button type="button" class="codelab-btn codelab-scm-mini-btn" id="cl-scm-github-disconnect-btn" data-cl-action="scm-github-disconnect" title="Clear session GitHub token">Disconnect</button>`
              : `<button type="button" class="codelab-btn codelab-scm-mini-btn" id="cl-scm-github-connect-btn" data-cl-action="scm-github-connect-toggle" style="width:100%;justify-content:center;" title="Connect an in-memory GitHub Personal Access Token">Connect GitHub</button>`
          }
        </div>
        ${
          this._scmConnectingGitHub && !hasToken
            ? `
          <div class="codelab-scm-auth-form" id="cl-scm-github-auth-form">
            <input id="cl-scm-github-token-input" class="codelab-sidebar-input" type="password" placeholder="ghp_... or github_pat_..." aria-label="GitHub Personal Access Token" autocomplete="off" spellcheck="false" />
            <div class="codelab-scm-auth-note">Stored in memory for this session only. Never saved to localStorage or .git/config.</div>
            <div class="codelab-scm-auth-actions">
              <button type="button" class="codelab-btn codelab-btn--primary codelab-scm-mini-btn" id="cl-scm-github-connect-submit" data-cl-action="scm-github-connect-submit">Connect</button>
              <button type="button" class="codelab-btn codelab-scm-mini-btn" data-cl-action="scm-github-connect-cancel">Cancel</button>
            </div>
          </div>
        `
            : ''
        }
      `;
    const remoteToolbarHtml = hasAnyRemote
      ? `
        <div class="codelab-scm-remote-bar" id="cl-scm-remote-bar">
          ${tracking ? `<div class="codelab-scm-tracking-pill" id="cl-scm-tracking-pill">${tracking.unpublished ? `Unpublished \xB7 \u2191${aheadCount}` : aheadCount === 0 && behindCount === 0 ? 'Up to date' : `\u2191${aheadCount} \u2193${behindCount}`}</div>` : ''}
          <div class="codelab-scm-remote-actions">
            <button type="button" class="codelab-btn codelab-scm-mini-btn" id="cl-scm-fetch-btn" data-cl-action="scm-fetch" ${isBusy ? 'disabled' : ''} title="Fetch remote branch status">Sync</button>
            <button type="button" class="codelab-btn codelab-scm-mini-btn" id="cl-scm-pull-btn" data-cl-action="scm-pull" ${isBusy ? 'disabled' : ''} title="Pull remote updates safely">Pull</button>
            <button type="button" class="codelab-btn codelab-btn--primary codelab-scm-mini-btn" id="cl-scm-push-btn" data-cl-action="scm-push" ${isBusy ? 'disabled' : ''} title="${isBranchPublished ? 'Push commits to GitHub' : 'Publish new branch to GitHub'}">${escapeHtml(isBusy ? this._scmRemoteBusy : pushLabel)}</button>
          </div>
          ${isGitHubRemote ? `<button type="button" class="codelab-btn codelab-scm-mini-btn codelab-scm-pr-trigger" id="cl-scm-open-pr-btn" data-cl-action="scm-open-pr-toggle" ${isBusy || !isBranchPublished ? 'disabled' : ''} title="${isBranchPublished ? 'Create a GitHub Pull Request for this branch' : 'Publish this branch first to open a Pull Request'}">Open New PR</button>` : ''}
        </div>
      `
      : '';
    const prFormHtml =
      this._scmOpeningPr && isGitHubRemote
        ? `
          <div class="codelab-scm-pr-form" id="cl-scm-pr-form">
            <div class="codelab-scm-pr-form__header">New Pull Request</div>
            <div class="codelab-scm-pr-branches">
              <span class="codelab-scm-pr-branch-tag" title="Head branch">${escapeHtml(branch)}</span>
              <span>&rarr;</span>
              <input id="cl-scm-pr-base-input" class="codelab-sidebar-input codelab-scm-pr-base-input" type="text" list="cl-scm-pr-base-list" value="${escapeHtml(defaultBaseBranch)}" aria-label="Base branch" placeholder="Base branch" autocomplete="off" />
              <datalist id="cl-scm-pr-base-list">
                ${Array.from(
                  /* @__PURE__ */ new Set([defaultBaseBranch, ...branches.map((b) => b.name)])
                )
                  .map((bn) => `<option value="${escapeHtml(bn)}"></option>`)
                  .join('')}
              </datalist>
            </div>
            <input id="cl-scm-pr-title-input" class="codelab-sidebar-input" type="text" value="${escapeHtml(latestCommitMsg)}" placeholder="Pull request title" aria-label="Pull request title" autocomplete="off" />
            <textarea id="cl-scm-pr-body-input" class="codelab-sidebar-input" rows="3" placeholder="Describe your changes (optional)" aria-label="Pull request description"></textarea>
            <div class="codelab-scm-auth-actions">
              <button type="button" class="codelab-btn codelab-btn--primary codelab-scm-mini-btn" id="cl-scm-pr-submit-btn" data-cl-action="scm-create-pr-submit" ${isBusy ? 'disabled' : ''}>Create PR</button>
              <button type="button" class="codelab-btn codelab-scm-mini-btn" data-cl-action="scm-open-pr-cancel">Cancel</button>
            </div>
          </div>
        `
        : '';
    const createdPrHtml = this._scmCreatedPr
      ? `
        <div class="codelab-scm-status-banner codelab-scm-status-banner--success" id="cl-scm-pr-success" role="status">
          <div class="codelab-scm-status-banner__text">
            PR #${escapeHtml(String(this._scmCreatedPr.number))} created:
            <a href="${escapeHtml(String(this._scmCreatedPr.url || ''))}" target="_blank" rel="noopener noreferrer" class="codelab-scm-pr-link">Open on GitHub &#x2197;</a>
          </div>
          <button type="button" class="codelab-explorer__btn" data-cl-action="scm-dismiss-pr-banner" aria-label="Dismiss PR link">&times;</button>
        </div>
      `
      : '';
    const remoteNoticeHtml = this._scmRemoteNotice
      ? `
        <div class="codelab-scm-status-banner codelab-scm-status-banner--${escapeHtml(this._scmRemoteNotice.kind || 'info')}" id="cl-scm-remote-notice" role="${this._scmRemoteNotice.kind === 'error' ? 'alert' : 'status'}">
          <div class="codelab-scm-status-banner__content">
            <div class="codelab-scm-status-banner__text">${escapeHtml(this._scmRemoteNotice.message || '')}</div>
            ${
              this._scmRemoteNotice.action === 'stash-and-pull'
                ? `<div class="codelab-scm-status-banner__actions">
                    <button type="button" class="codelab-btn codelab-btn--primary codelab-scm-mini-btn" id="cl-scm-stash-and-pull-btn" data-cl-action="scm-stash-and-pull" ${isBusy ? 'disabled' : ''}>Stash and Pull</button>
                  </div>`
                : ''
            }
          </div>
          <button type="button" class="codelab-explorer__btn" data-cl-action="scm-dismiss-remote-notice" aria-label="Dismiss status message">&times;</button>
        </div>
      `
      : '';
    const hasPendingMerge = Boolean(gs && typeof gs.mergeHead === 'string' && gs.mergeHead.trim());
    const mergeInProgressHtml = hasPendingMerge
      ? `
        <div class="codelab-scm-status-banner codelab-scm-status-banner--warning" id="cl-scm-merge-in-progress" role="status">
          <div class="codelab-scm-status-banner__content">
            <div class="codelab-scm-status-banner__text">Merge in progress${gs && gs.mergeSource ? `: '${escapeHtml(gs.mergeSource)}' into '${escapeHtml(branch)}'` : ''}.</div>
            <div class="codelab-scm-status-banner__actions">
              <button type="button" class="codelab-btn codelab-btn--danger codelab-scm-mini-btn" id="cl-scm-abort-merge-btn" data-cl-action="scm-merge-abort" title="Abort in-progress merge and restore pre-merge worktree">Abort Merge</button>
            </div>
          </div>
        </div>
      `
      : '';
    const canCommitNow =
      (stagedEntries.length > 0 || (hasPendingMerge && conflictedPaths.length === 0)) &&
      draftMsg.trim().length > 0;
    const canAmendCommit = totalCommits > 0 && !isBusy;
    const canUndoCommit = totalCommits >= 2 && !isBusy;
    bodyEl.innerHTML = `
        <div class="codelab-scm-branch-bar">
          ${CL_ICONS.gitBranch}
          <select id="cl-scm-branch-select" class="codelab-scm-branch-select" aria-label="Switch Git Branch" title="Active Git Branch">
            ${branchOptionsHtml}
          </select>
          <button type="button" class="codelab-explorer__btn" data-cl-action="scm-new-branch-toggle" title="Create New Branch" aria-label="Create New Git Branch">+</button>
          <button type="button" class="codelab-explorer__btn" id="cl-scm-merge-branch-btn" data-cl-action="scm-merge-branch-toggle" title="Merge Branch into ${escapeHtml(branch)}" aria-label="Merge Branch"${otherBranches.length === 0 ? ' disabled' : ''}>&#x21C4;</button>
          <button type="button" class="codelab-explorer__btn" id="cl-scm-delete-branch-btn" data-cl-action="scm-delete-branch-toggle" title="Delete Branch" aria-label="Delete Branch"${otherBranches.length === 0 ? ' disabled' : ''}>${CL_ICONS.trash || '&times;'}</button>
        </div>
        ${newBranchFormHtml}
        ${mergeBranchFormHtml}
        ${deleteBranchFormHtml}
        ${githubAuthHtml}
        ${remoteToolbarHtml}
        ${prFormHtml}
        ${createdPrHtml}
        ${mergeInProgressHtml}
        ${remoteNoticeHtml}
        <div class="codelab-sidebar-field codelab-scm-commit-box">
          <textarea id="cl-scm-commit-input" class="codelab-sidebar-input codelab-scm-commit-textarea" rows="2" placeholder="Message (${escapeHtml(this._formatShortcutKey('Mod+Enter'))} to commit on '${escapeHtml(branch)}')" aria-label="Commit message">${escapeHtml(draftMsg)}</textarea>
          <div class="codelab-scm-commit-actions">
            <button type="button" id="cl-scm-commit-btn" class="codelab-btn codelab-btn--primary" data-cl-action="scm-commit" ${canCommitNow ? '' : 'disabled'} style="flex:1;justify-content:center;">
              Commit
            </button>
            ${isGitHubRemote ? `<button type="button" id="cl-scm-commit-push-btn" class="codelab-btn" data-cl-action="scm-commit-and-push" ${canCommitNow && !isBusy ? '' : 'disabled'} title="Commit staged changes and push to GitHub">Commit &amp; Push</button>` : ''}
          </div>
          <div class="codelab-scm-commit-secondary-actions">
            <button type="button" id="cl-scm-amend-btn" class="codelab-btn codelab-scm-mini-btn" data-cl-action="scm-commit-amend" ${canAmendCommit ? '' : 'disabled'} title="Amend the latest commit message or staged changes">Commit (Amend)</button>
            <button type="button" id="cl-scm-undo-commit-btn" class="codelab-btn codelab-scm-mini-btn" data-cl-action="scm-undo-commit" ${canUndoCommit ? '' : 'disabled'} title="Undo the last commit and keep changes staged">Undo Last Commit</button>
          </div>
        </div>
        ${mergeChangesHtml}
        ${
          stagedEntries.length > 0
            ? `
          <div class="codelab-scm-section" data-scm-section="staged">
            <div class="codelab-scm-section__header">
              <span>Staged Changes (${stagedEntries.length})</span>
              <button type="button" class="codelab-explorer__btn" data-cl-action="scm-unstage-all" title="Unstage All Changes" aria-label="Unstage All Changes">&minus;</button>
            </div>
            <div class="codelab-scm-list" id="cl-scm-staged-list" role="list">${stagedEntries.map((e) => renderEntryRow(e, true)).join('')}</div>
          </div>
        `
            : ''
        }
        <div class="codelab-scm-section" data-scm-section="unstaged">
          <div class="codelab-scm-section__header">
            <span>Changes (${unstagedEntries.length})</span>
            ${unstagedEntries.length > 0 ? `<button type="button" class="codelab-explorer__btn" data-cl-action="scm-stage-all" title="Stage All Changes" aria-label="Stage All Changes">+</button>` : ''}
          </div>
          <div class="codelab-scm-list" id="cl-scm-status-list" role="list">
            ${unstagedEntries.length > 0 ? unstagedEntries.map((e) => renderEntryRow(e, false)).join('') : stagedEntries.length === 0 && conflictedPaths.length === 0 ? '<div class="codelab-sidebar-empty">Working tree clean.</div>' : '<div class="codelab-sidebar-empty">No unstaged changes.</div>'}
          </div>
        </div>
        ${stashesHtml}
        ${commitsHtml}
      `;
    const restoredInput = bodyEl.querySelector('#cl-scm-commit-input');
    if (restoredInput) {
      if (restoredInput.value !== draftMsg) {
        restoredInput.value = draftMsg;
      }
      if (hadCommitFocus && typeof restoredInput.focus === 'function') {
        restoredInput.focus();
        if (
          selStart !== null &&
          selEnd !== null &&
          typeof restoredInput.setSelectionRange === 'function'
        ) {
          try {
            restoredInput.setSelectionRange(selStart, selEnd);
          } catch (_err) {
            void _err;
          }
        }
      }
    }
    this._updateScmActivityBadge();
  },
  openScmView() {
    const slot = this.container ? this.container.querySelector('#cl-modal-slot') : null;
    if (slot && slot.innerHTML) slot.innerHTML = '';
    this.setSidebarView('scm', { ensureOpen: true, focus: true });
  },
  showScmModal() {
    this.openScmView();
  },
  cancelClone() {
    const wasInFlight = Boolean(this._cloneInFlight || this._activeCloneAbortController);
    this._cloneCancelledByUser = true;
    if (this._activeCloneAbortController) {
      try {
        this._activeCloneAbortController.abort('Cancelled by user');
      } catch (_err) {
        void _err;
      }
      this._activeCloneAbortController = null;
    }
    this._cloneInFlight = false;
    return wasInFlight;
  },
  _parseSafeGitHubRepo(rawInput, branchOverride = '') {
    if (!parseGitHubRepoUrl || typeof rawInput !== 'string') return null;
    const raw = rawInput.trim();
    if (!raw) return null;
    if (/[\x00-\x1f\x7f\\\s]/.test(raw) || /%(?:2e|2f|5c|00)/i.test(raw)) return null;
    const strippedProto = raw.replace(/^https?:\/\//i, '');
    const rawSegs = strippedProto.split(/[/:@#?]/);
    for (const seg of rawSegs) {
      if (seg === '.' || seg === '..') return null;
    }
    const parsed = parseGitHubRepoUrl(raw);
    if (!parsed || typeof parsed.owner !== 'string' || typeof parsed.repo !== 'string') return null;
    const isValidSlug = (s, isOwner) => {
      if (!s || s.length > 100) return false;
      if (s === '.' || s === '..' || s.startsWith('.') || s.endsWith('.')) return false;
      if (isOwner && (s.startsWith('-') || s.endsWith('-'))) return false;
      if (s.includes('..') || s.includes('/') || s.includes('\\') || s.includes('\0')) return false;
      return /^[A-Za-z0-9_.-]+$/.test(s);
    };
    if (!isValidSlug(parsed.owner, true) || !isValidSlug(parsed.repo, false)) return null;
    const isSafeRefOrSubpath = (val, isRef) => {
      if (val === null || val === void 0 || val === '') return true;
      if (typeof val !== 'string') return false;
      const t = val.trim();
      if (!t) return true;
      if (/[\x00-\x1f\x7f\\]/.test(t) || /%(?:2e|2f|5c|00)/i.test(t)) return false;
      if (t.includes('..') || t.startsWith('/') || t.endsWith('/') || t.includes('//'))
        return false;
      if (
        isRef &&
        (t.startsWith('-') ||
          t.startsWith('.') ||
          t.endsWith('.') ||
          t.endsWith('.lock') ||
          /\s|[~^:?*[\]@{]/.test(t))
      ) {
        return false;
      }
      for (const seg of t.split('/')) {
        if (!seg || seg === '.' || seg === '..') return false;
      }
      return true;
    };
    if (!isSafeRefOrSubpath(parsed.branch, true)) return null;
    if (!isSafeRefOrSubpath(parsed.subpath, false)) return null;
    if (!isSafeRefOrSubpath(branchOverride, true)) return null;
    if (parsed.commitSha !== null && parsed.commitSha !== void 0) {
      if (typeof parsed.commitSha !== 'string' || !/^[0-9a-fA-F]{4,40}$/.test(parsed.commitSha))
        return null;
    }
    if (parsed.pullNumber !== null && parsed.pullNumber !== void 0) {
      if (!Number.isSafeInteger(parsed.pullNumber) || parsed.pullNumber <= 0) return null;
    }
    return parsed;
  },
  showCloneRepoModal(initialOpts = {}) {
    const slot = this.container ? this.container.querySelector('#cl-modal-slot') : null;
    if (!slot) return;
    if (initialOpts && initialOpts.returnFocusEl) {
      this._modalReturnFocusEl = initialOpts.returnFocusEl;
    } else if (!initialOpts || !initialOpts.skipReturnFocusCapture) {
      this._captureModalReturnFocus();
    }
    const presetRepo = initialOpts && typeof initialOpts.repo === 'string' ? initialOpts.repo : '';
    const presetBranch =
      initialOpts && typeof initialOpts.branch === 'string' ? initialOpts.branch : '';
    slot.innerHTML = `
        <dialog class="codelab-dialog" data-cl-modal="clone-repo" data-cl-backdrop="clone-repo" closedby="any" aria-labelledby="cl-clone-modal-title" aria-describedby="cl-clone-modal-desc" style="max-width:520px;">
          <div class="codelab-modal codelab-clone-modal" role="document">
            <div class="codelab-modal__header">
              <span id="cl-clone-modal-title" style="display:inline-flex;align-items:center;gap:6px;">${CL_ICONS.gitBranch || CL_ICONS.terminal || CL_ICONS.folder}<span>Clone Public GitHub Repository</span></span>
              ${this._renderModalCloseButton('id="cl-clone-close-btn"')}
            </div>
            <div class="codelab-modal__body">
              <p id="cl-clone-modal-desc" class="cl-ui-modal-desc">
                Enter a public GitHub repository URL or <code>owner/repo</code> slug. Files are cloned transactionally into the Virtual Filesystem (VFS).
              </p>
              <form id="cl-clone-repo-form" class="codelab-clone-form" novalidate>
                <div class="codelab-clone-field">
                  <label for="cl-clone-repo-input" class="codelab-clone-label">Repository URL or owner/repo</label>
                  <input id="cl-clone-repo-input" name="repo" type="text" value="${escapeHtml(presetRepo)}" placeholder="e.g. octocat/Hello-World or https://github.com/owner/repo" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" aria-invalid="false" class="codelab-clone-input" />
                </div>
                <div class="codelab-clone-field" style="margin-top:10px;">
                  <label for="cl-clone-branch-input" class="codelab-clone-label">Branch / Tag (optional)</label>
                  <input id="cl-clone-branch-input" name="branch" type="text" value="${escapeHtml(presetBranch)}" placeholder="Default branch (e.g. main)" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" aria-invalid="false" class="codelab-clone-input" />
                </div>
                <div class="codelab-clone-field" style="margin-top:10px;">
                  <label for="cl-clone-token-input" class="codelab-clone-label">GitHub Personal Access Token (optional, session-only)</label>
                  <input id="cl-clone-token-input" name="token" type="password" value="" placeholder="${this.hasGitHubToken() ? 'Connected for this session (leave blank to reuse)' : 'ghp_... or github_pat_... (in-memory only)'}" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" aria-invalid="false" class="codelab-clone-input" />
                </div>
                <div id="cl-clone-error-banner" class="codelab-clone-error" role="alert" hidden></div>
                <div id="cl-clone-progress-wrap" class="codelab-clone-progress" role="progressbar" aria-label="Cloning repository" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" hidden>
                  <div class="codelab-clone-progress__bar"><div class="codelab-clone-progress__fill" id="cl-clone-progress-fill" style="width:12%;"></div></div>
                  <div class="codelab-clone-progress__status" id="cl-clone-progress-text" aria-live="polite">Connecting to GitHub...</div>
                </div>
                <div class="codelab-modal__footer codelab-clone-actions" style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
                  <button type="button" class="codelab-btn" id="cl-clone-cancel-btn" data-cl-action="close-modal">Cancel</button>
                  <button type="submit" class="codelab-btn codelab-btn--primary" id="cl-clone-submit-btn">Clone Repository</button>
                </div>
              </form>
            </div>
          </div>
        </dialog>
      `;
    const cloneDialogEl = this._openModalDialog(slot, {
      initialFocus: !initialOpts || initialOpts.autoFocus !== false ? '#cl-clone-repo-input' : null
    });
    const form = slot.querySelector('#cl-clone-repo-form');
    const repoInputEl = slot.querySelector('#cl-clone-repo-input');
    const branchInputEl = slot.querySelector('#cl-clone-branch-input');
    const tokenInputEl = slot.querySelector('#cl-clone-token-input');
    const errBanner = slot.querySelector('#cl-clone-error-banner');
    const progWrap = slot.querySelector('#cl-clone-progress-wrap');
    const progFill = slot.querySelector('#cl-clone-progress-fill');
    const progText = slot.querySelector('#cl-clone-progress-text');
    const cancelBtn = slot.querySelector('#cl-clone-cancel-btn');
    const closeBtn = slot.querySelector('#cl-clone-close-btn');
    const submitBtn = slot.querySelector('#cl-clone-submit-btn');
    const setError = (msg, targetEl = null) => {
      if (!errBanner || !repoInputEl) return;
      if (!msg) {
        errBanner.hidden = true;
        errBanner.textContent = '';
        repoInputEl.setAttribute('aria-invalid', 'false');
        repoInputEl.removeAttribute('aria-describedby');
        if (branchInputEl) {
          branchInputEl.setAttribute('aria-invalid', 'false');
          branchInputEl.removeAttribute('aria-describedby');
        }
      } else {
        errBanner.textContent = String(msg);
        errBanner.hidden = false;
        const invalidTarget = targetEl || repoInputEl;
        if (invalidTarget === branchInputEl && branchInputEl) {
          repoInputEl.setAttribute('aria-invalid', 'false');
          repoInputEl.removeAttribute('aria-describedby');
          branchInputEl.setAttribute('aria-invalid', 'true');
          branchInputEl.setAttribute('aria-describedby', 'cl-clone-error-banner');
        } else {
          repoInputEl.setAttribute('aria-invalid', 'true');
          repoInputEl.setAttribute('aria-describedby', 'cl-clone-error-banner');
          if (branchInputEl) {
            branchInputEl.setAttribute('aria-invalid', 'false');
            branchInputEl.removeAttribute('aria-describedby');
          }
        }
      }
    };
    const setInFlightUi = (inFlight) => {
      if (cloneDialogEl && typeof cloneDialogEl.setAttribute === 'function') {
        cloneDialogEl.setAttribute('closedby', inFlight ? 'closerequest' : 'any');
      }
      if (repoInputEl) repoInputEl.disabled = inFlight;
      if (branchInputEl) branchInputEl.disabled = inFlight;
      if (tokenInputEl) tokenInputEl.disabled = inFlight;
      if (submitBtn) {
        submitBtn.disabled = inFlight;
        submitBtn.textContent = inFlight ? 'Cloning...' : 'Clone Repository';
      }
      if (progWrap) {
        progWrap.hidden = !inFlight;
      }
      if (cancelBtn) {
        cancelBtn.setAttribute('data-cl-action', inFlight ? 'cancel-clone' : 'close-modal');
        cancelBtn.textContent = inFlight ? 'Cancel Clone' : 'Cancel';
      }
      if (closeBtn) {
        closeBtn.setAttribute('data-cl-action', inFlight ? 'cancel-clone' : 'close-modal');
      }
    };
    const executeModalClone = async (repoVal, branchVal, resolution, tokenVal = '') => {
      setError('');
      setInFlightUi(true);
      const effectiveToken = tokenVal ? tokenVal.trim() : this.getGitHubToken();
      if (tokenVal && tokenVal.trim()) {
        this.setGitHubToken(tokenVal.trim());
      }
      try {
        await this.cloneRepo(repoVal, {
          intoRoot: true,
          branch: branchVal || void 0,
          token: effectiveToken || void 0,
          force: true,
          isolate: resolution === 'isolated',
          replace: resolution === 'replace',
          onProgress: (info) => {
            if (!progWrap || progWrap.hidden) return;
            const done = Number((info && (info.completed ?? info.done ?? info.loaded)) || 0);
            const total = Number((info && (info.total ?? info.count)) || 0);
            const pct =
              total > 0 ? Math.min(98, Math.max(10, Math.round((done / total) * 100))) : 35;
            progWrap.setAttribute('aria-valuenow', String(pct));
            if (progFill) progFill.style.width = `${pct}%`;
            if (progText) {
              const fileLabel =
                info && (info.path || info.file) ? ` \u2014 ${info.path || info.file}` : '';
              progText.textContent =
                total > 0
                  ? `Downloading files (${done}/${total})${fileLabel}`
                  : `Fetching repository tree${fileLabel}...`;
            }
          }
        });
        if (!this._cloneCancelledByUser) {
          this.closeModal({ restoreFocus: false });
        }
      } catch (err) {
        if (this._cloneCancelledByUser) {
          return;
        }
        setInFlightUi(false);
        const msg = err && err.message ? err.message : String(err);
        setError(msg);
        if (repoInputEl && typeof repoInputEl.focus === 'function') {
          repoInputEl.focus();
        }
      }
    };
    this._submitCloneModal = async () => {
      if (this._cloneInFlight) return;
      const repoVal = repoInputEl ? repoInputEl.value.trim() : '';
      const branchVal = branchInputEl ? branchInputEl.value.trim() : '';
      const tokenVal = tokenInputEl ? tokenInputEl.value.trim() : '';
      if (!repoVal) {
        setError(
          'Please enter a GitHub repository URL or owner/repo slug (for example, octocat/Hello-World).'
        );
        if (repoInputEl) repoInputEl.focus();
        return;
      }
      const parsed = this._parseSafeGitHubRepo(repoVal, branchVal);
      if (!parsed) {
        const badBranchOnly = Boolean(
          branchVal &&
          this._parseSafeGitHubRepo(repoVal, '') &&
          !this._parseSafeGitHubRepo(repoVal, branchVal)
        );
        const targetInput = badBranchOnly && branchInputEl ? branchInputEl : repoInputEl;
        setError(
          badBranchOnly
            ? `Invalid branch or tag "${branchVal}". Branch names cannot contain ".." or invalid ref characters.`
            : `Invalid GitHub repository "${repoVal}". Enter a valid https://github.com/owner/repo URL or owner/repo slug.`,
          targetInput
        );
        if (targetInput && typeof targetInput.focus === 'function') targetInput.focus();
        return;
      }
      setError('');
      let resolution = 'replace';
      if (this._needsWorkspaceConfirm()) {
        const savedReturnFocus = this._modalReturnFocusEl || null;
        const choice = await this._showWorkspaceConfirmModal({
          title: 'Clone Repository Into Workspace',
          message: `Your current workspace contains files or unsaved edits. Clone "${parsed.owner}/${parsed.repo}" into a new isolated workspace or replace the current workspace?`,
          isolateLabel: 'New Isolated Workspace',
          replaceLabel: 'Replace Current Workspace'
        });
        if (choice === 'cancel') {
          this.showCloneRepoModal({
            repo: repoVal,
            branch: branchVal,
            skipReturnFocusCapture: true,
            returnFocusEl: savedReturnFocus
          });
          return;
        }
        resolution = String(choice);
        this.showCloneRepoModal({
          repo: repoVal,
          branch: branchVal,
          skipReturnFocusCapture: true,
          returnFocusEl: savedReturnFocus
        });
        const nextSubmit = this._activeCloneModalExecute;
        if (typeof nextSubmit === 'function') {
          await nextSubmit(repoVal, branchVal, resolution, tokenVal);
        }
        return;
      }
      await executeModalClone(repoVal, branchVal, resolution, tokenVal);
    };
    this._activeCloneModalExecute = executeModalClone;
    if (repoInputEl) {
      repoInputEl.addEventListener('input', () => {
        if (errBanner && !errBanner.hidden) {
          setError('');
        }
      });
      repoInputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (this._cloneInFlight) this.cancelClone();
          this.closeModal();
        }
      });
      if (!initialOpts || initialOpts.autoFocus !== false) {
        repoInputEl.focus();
      }
    }
    if (branchInputEl) {
      branchInputEl.addEventListener('input', () => {
        if (errBanner && !errBanner.hidden) {
          setError('');
        }
      });
      branchInputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (this._cloneInFlight) this.cancelClone();
          this.closeModal();
        }
      });
    }
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this._submitCloneModal();
      });
    }
  },
  async cloneRepo(repoInput, options = {}) {
    if (!parseGitHubRepoUrl || !cloneGitHubRepository) {
      throw new Error('CodeLabShell GitHub clone engine is not loaded');
    }
    const cleanInput = String(repoInput || '').trim();
    const branchOpt =
      options && options.branch !== void 0 && options.branch !== null ? String(options.branch) : '';
    const parsed = this._parseSafeGitHubRepo(cleanInput, branchOpt);
    if (!parsed) {
      const errMsg = `fatal: repository '${cleanInput}' does not exist or is not a valid GitHub repository URL`;
      this._pushTerminalLog({ type: 'stderr', text: errMsg });
      this._renderDrawerBody();
      if (typeof GitHubCloneError === 'function') {
        throw new GitHubCloneError('INVALID_URL', errMsg, { repo: cleanInput });
      }
      throw new Error(errMsg);
    }
    const intoRoot = options.intoRoot !== false;
    let shouldIsolate = Boolean(options && options.isolate);
    const isInteractiveBrowser = Boolean(
      options && options.confirm === true && !options.force && intoRoot && this._isRealBrowserDom()
    );
    if (isInteractiveBrowser && this._needsWorkspaceConfirm()) {
      const choice = await this._showWorkspaceConfirmModal({
        title: 'Clone Repository Into Workspace',
        message: `Your current workspace contains files or unsaved edits. Clone "${parsed.owner}/${parsed.repo}" into a new isolated workspace or replace the current workspace?`,
        isolateLabel: 'New Isolated Workspace',
        replaceLabel: 'Replace Current Workspace'
      });
      if (choice === 'cancel') {
        const cancelErr = new Error('Clone cancelled by user');
        cancelErr.name = 'AbortError';
        throw cancelErr;
      }
      shouldIsolate = choice === 'isolated';
    }
    if (!this.shell) {
      this._initShell();
    }
    const targetDir = intoRoot ? '/workspace' : `/workspace/${parsed.repo}`;
    const cmdDisplay = `git clone ${cleanInput}${intoRoot ? ' .' : ''}`;
    this.drawerTab = 'terminal';
    this._pushTerminalLog({ type: 'cmd', text: cmdDisplay });
    this.isRunning = true;
    this._cloneInFlight = true;
    this._cloneCancelledByUser = false;
    const abortCtrl = new AbortController();
    this._activeCloneAbortController = abortCtrl;
    this._activeCommandAbortController = abortCtrl;
    if (options.signal && typeof options.signal.addEventListener === 'function') {
      if (options.signal.aborted) {
        this._cloneCancelledByUser = true;
        abortCtrl.abort();
      } else {
        options.signal.addEventListener(
          'abort',
          () => {
            this._cloneCancelledByUser = true;
            abortCtrl.abort();
          },
          { once: true }
        );
      }
    }
    this._renderDrawerBody();
    this._updateRunStateUI();
    const stagingShell =
      typeof createPosixShell === 'function'
        ? createPosixShell({ cwd: '/workspace', files: {} })
        : null;
    const stagingVfs = stagingShell && stagingShell.vfs ? stagingShell.vfs : this.shell.vfs;
    const baseFetch =
      options.fetchImpl ||
      (this.shell && this.shell.options && this.shell.options.fetchImpl) ||
      (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    let failedBlobs = 0;
    let blobAbortError = null;
    const wrappedFetch = baseFetch
      ? async (url, init = {}) => {
          const urlStr = String(url || '');
          const isJsDelivrFallback = urlStr.includes('cdn.jsdelivr.net/gh/');
          try {
            const res = await baseFetch(url, { ...init, signal: abortCtrl.signal });
            if (isJsDelivrFallback && (!res || !res.ok)) {
              failedBlobs++;
              blobAbortError = new Error(
                `Network error while downloading repository blob (${res ? res.status : 'failed'}). Workspace rolled back cleanly.`
              );
              try {
                abortCtrl.abort();
              } catch (_e) {
                void _e;
              }
              return res;
            }
            if (isJsDelivrFallback && res && res.ok && typeof res.text === 'function') {
              const origText = res.text.bind(res);
              const guardedText = async () => {
                try {
                  return await origText();
                } catch (streamErr) {
                  if (!this._cloneCancelledByUser) {
                    failedBlobs++;
                    blobAbortError = new Error(
                      `Network stream interrupted while downloading repository blob: ${(streamErr && streamErr.message) || streamErr}. Workspace rolled back cleanly.`
                    );
                    try {
                      abortCtrl.abort();
                    } catch (_e) {
                      void _e;
                    }
                  }
                  throw streamErr;
                }
              };
              try {
                Object.defineProperty(res, 'text', {
                  value: guardedText,
                  configurable: true,
                  writable: true
                });
                return res;
              } catch (_defErr) {
                return new Proxy(
                  {},
                  {
                    get(_target, prop) {
                      if (prop === 'text') return guardedText;
                      const val = Reflect.get(res, prop, res);
                      return typeof val === 'function' ? val.bind(res) : val;
                    }
                  }
                );
              }
            }
            return res;
          } catch (fetchErr) {
            if (isJsDelivrFallback && !this._cloneCancelledByUser) {
              failedBlobs++;
              blobAbortError = new Error(
                `Network connection interrupted while cloning repository: ${(fetchErr && fetchErr.message) || fetchErr}. Workspace rolled back cleanly.`
              );
              try {
                abortCtrl.abort();
              } catch (_e) {
                void _e;
              }
            }
            throw fetchErr;
          }
        }
      : void 0;
    try {
      const resolvedToken =
        typeof options.token === 'string' && options.token.trim()
          ? options.token.trim()
          : this.getGitHubToken();
      const result = await cloneGitHubRepository(cleanInput, stagingVfs, {
        targetDir,
        branch: options.branch || parsed.branch || null,
        token: resolvedToken || void 0,
        maxFiles: options.maxFiles || 250,
        maxFileSize: options.maxFileSize || 512 * 1024,
        concurrency: options.concurrency,
        fetchImpl: wrappedFetch,
        signal: abortCtrl.signal,
        onProgress: options.onProgress
      });
      if (failedBlobs > 0) {
        throw (
          blobAbortError ||
          new Error('Repository clone failed mid-transfer. Workspace rolled back cleanly.')
        );
      }
      if (this._cloneCancelledByUser || abortCtrl.signal.aborted) {
        if (typeof GitHubCloneError === 'function') {
          throw new GitHubCloneError('ABORTED', 'Clone cancelled by user', {
            repo: `${parsed.owner}/${parsed.repo}`
          });
        }
        const abortErr = new Error('Clone cancelled by user');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const hiddenVfsSegRe = /(?:^|\/)(?:\.git|node_modules)(?:\/|$)/;
      const cleanSnapshot = {};
      for (const [rawPath, content] of Object.entries(result.headSnapshot || {})) {
        const rel = String(rawPath || '').replace(/^\/+/, '');
        if (!rel || hiddenVfsSegRe.test(rel)) continue;
        cleanSnapshot[rel] = String(content ?? '');
      }
      if (shouldIsolate && intoRoot) {
        this._saveState({ flushFiles: true });
        const slugSafe = `${parsed.owner}-${parsed.repo}`
          .toLowerCase()
          .replace(/[^a-z0-9._-]+/g, '-');
        const nextId = `repo-${slugSafe}-${Date.now().toString(36)}`;
        this.labId = nextId;
        this.storageKey = `${STORAGE_PREFIX}${this.labId}`;
        this.savedState = {};
        this.settingsTabOpen = false;
        this._updateWorkspaceUrlParam(nextId);
      }
      if (intoRoot) {
        this.repo = `${parsed.owner}/${parsed.repo}`;
        this.title = `${parsed.owner}/${parsed.repo}`;
        this._isBlankBase = false;
        this.hasGuidedLab = false;
        this.referenceFiles = {};
        if (this.labId === this._initialLabId) {
          this._initialReferenceFiles = {};
          this._initialHasGuidedLab = false;
        }
        if (this._dirtyFiles) this._dirtyFiles.clear();
        if (this._diagnosticsStore && typeof this._diagnosticsStore.clear === 'function') {
          try {
            this._diagnosticsStore.clear();
          } catch (_err) {
            void _err;
          }
        }
        const stagedCleanFolders = this._collectCleanVfsFolders(stagingVfs, '/workspace');
        if (stagingVfs !== this.shell.vfs && this.shell && this.shell.vfs) {
          this._pruneWorkspaceVfs(false);
          this._copyVfsTree(stagingVfs, this.shell.vfs, '/workspace');
        }
        this._revokeFolderOpenTaskTrust();
        this.setFiles(cleanSnapshot, {
          keepGitDir: true,
          folders: stagedCleanFolders,
          skipSave: true
        });
        const allNames = Object.keys(this.files);
        const pick = this._pickPrimaryCloneFile(allNames);
        this.openTabs = pick ? [pick] : [];
        this.activeFile = pick || null;
        this.activeTab = this.activeFile;
        const gs = this._getGitState();
        if (gs) {
          gs.initialized = true;
          gs.branch = result.branch || 'main';
          gs.branches = /* @__PURE__ */ new Set([gs.branch]);
          gs.remoteUrl = result.url;
          gs.remotes = { origin: result.url };
          gs.repoRoot = targetDir;
          gs.headCommit =
            Array.isArray(result.commits) && result.commits[0] && result.commits[0].hash
              ? result.commits[0].hash
              : '';
          this._syncGitHeadState(gs, cleanSnapshot);
          if (gs.staged && typeof gs.staged.clear === 'function') gs.staged.clear();
          else gs.staged = /* @__PURE__ */ new Map();
          if (gs.stagedFiles && typeof gs.stagedFiles.clear === 'function') gs.stagedFiles.clear();
          gs.commits = Array.isArray(result.commits) ? result.commits : [];
          gs.remoteBaseCommitSha = result.remoteCommitSha || null;
          gs.remoteBaseTreeSha = result.remoteTreeSha || null;
          gs.remoteDefaultBranch = result.defaultBranch || gs.branch;
          gs.remoteBaseFiles = { ...cleanSnapshot };
          gs.remoteBranchTips = result.remoteCommitSha
            ? { [gs.branch]: result.remoteCommitSha }
            : {};
          gs.remoteBranchTrees = result.remoteTreeSha ? { [gs.branch]: result.remoteTreeSha } : {};
          gs.remoteTracking = {
            branch: gs.branch,
            ahead: 0,
            behind: 0,
            remoteSha: result.remoteCommitSha || null,
            unpublished: false,
            status: 'identical',
            fetchedAt: Date.now()
          };
          if (root.CodeLabScm && typeof root.CodeLabScm.saveBranchTip === 'function') {
            root.CodeLabScm.saveBranchTip(gs, gs.branch);
          }
          if (
            root.CodeLabScm &&
            typeof root.CodeLabScm.syncToIsoGitRepo === 'function' &&
            this.shell &&
            this.shell.vfs
          ) {
            Promise.resolve(root.CodeLabScm.syncToIsoGitRepo(this.shell.vfs, gs, targetDir)).catch(
              (_e) => {
                void _e;
              }
            );
          }
        }
        this._updateWorkspaceUrlParam(this.labId);
        this._updateTopbarBrandTitle();
        this._registerWorkspaceMetaInStorage({
          kind: 'repo',
          repo: `${parsed.owner}/${parsed.repo}`,
          title: `${parsed.owner}/${parsed.repo}`,
          fileCount: allNames.length
        });
        this._saveState({ flushFiles: true });
        this._syncAllModels();
        this._syncActiveFileToView();
        this._renderFileLists();
        this._renderScmSidebar();
        this._updateStatusBar();
      } else {
        const hadOpenTabs = Array.isArray(this.openTabs) && this.openTabs.length > 0;
        if (stagingVfs !== this.shell.vfs && this.shell && this.shell.vfs) {
          if (
            targetDir.startsWith('/workspace/') &&
            targetDir !== '/workspace' &&
            typeof this.shell.vfs.existsSync === 'function' &&
            this.shell.vfs.existsSync(targetDir) &&
            typeof this.shell.vfs.rmSync === 'function'
          ) {
            try {
              this.shell.vfs.rmSync(targetDir, { recursive: true, force: true });
            } catch (_e) {
              void _e;
            }
          }
          this._copyVfsTree(stagingVfs, this.shell.vfs, targetDir);
        }
        this._revokeFolderOpenTaskTrust();
        this._syncVfsSnapshot(null, false, { suppressAutoOpenTabs: true });
        this._activateDeferredLanguagesForFiles(Object.keys(this.files));
        if (!hadOpenTabs) {
          const subPrefix = `${parsed.repo}/`;
          const subRels = Object.keys(this.files).filter((f) => f.startsWith(subPrefix));
          const stripped = subRels.map((f) => f.slice(subPrefix.length));
          const primaryRel = this._pickPrimaryCloneFile(stripped);
          const pick = primaryRel ? `${subPrefix}${primaryRel}` : subRels[0] || null;
          this.openTabs = pick ? [pick] : [];
          this.activeFile = pick || null;
          this.activeTab =
            this.settingsTabOpen && this.activeTab === '__settings__'
              ? '__settings__'
              : this.activeFile;
          this._renderTabs();
          this._syncActiveFileToView();
        }
        this._lintAllWorkspaceFiles();
      }
      const count = Math.max(1, result.filesWritten);
      const kb = Math.max(0.1, result.totalBytes / 1024).toFixed(1);
      this._pushTerminalLog({
        type: 'stdout',
        text: `Cloning into '${intoRoot ? '.' : parsed.repo}'...
remote: Enumerating objects: ${count}, done.
remote: Counting objects: 100% (${count}/${count}), done.
Receiving objects: 100% (${count}/${count}), ${kb} KiB, done.`
      });
      this._renderDrawerBody();
      const eventDetail = {
        owner: result.owner,
        repo: result.repo,
        branch: result.branch,
        url: result.url,
        targetDir: result.targetDir,
        labId: this.labId,
        count: result.filesWritten,
        fileCount: result.filesWritten,
        totalBytes: result.totalBytes,
        truncation: result.truncation
      };
      this._emitEvent('repo-clone', eventDetail);
      this._emitEvent('repo:cloned', eventDetail);
      this._applyEmbedState();
      return result;
    } catch (err) {
      if (failedBlobs > 0 && blobAbortError) {
        this._pushTerminalLog({ type: 'stderr', text: blobAbortError.message });
        this._renderDrawerBody();
        throw blobAbortError;
      }
      if (
        this._cloneCancelledByUser ||
        abortCtrl.signal.aborted ||
        (err && (err.name === 'AbortError' || err.code === 'ABORTED'))
      ) {
        this._pushTerminalLog({
          type: 'stderr',
          text: '^C Clone cancelled. Previous workspace preserved.'
        });
        this._renderDrawerBody();
        if (err && (err.name === 'AbortError' || err.code === 'ABORTED')) {
          throw err;
        }
        if (typeof GitHubCloneError === 'function') {
          throw new GitHubCloneError('ABORTED', 'Clone cancelled by user', {
            repo: `${parsed.owner}/${parsed.repo}`
          });
        }
        const abortErr = new Error('Clone cancelled by user');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const msg = err && err.message ? err.message : String(err);
      this._pushTerminalLog({ type: 'stderr', text: msg });
      this._renderDrawerBody();
      throw err;
    } finally {
      this._cloneInFlight = false;
      if (this._activeCloneAbortController === abortCtrl) {
        this._activeCloneAbortController = null;
      }
      if (this._activeCommandAbortController === abortCtrl) {
        this._activeCommandAbortController = null;
      }
      this.isRunning = false;
      this._updateRunStateUI();
    }
  },
  _serializeGitState() {
    const gs = this.shell && this.shell.gitState ? this.shell.gitState : this._gitState;
    if (!gs || !gs.initialized) {
      return { initialized: false };
    }
    const stagedEntries = [];
    if (gs.staged instanceof Map) {
      for (const [k, v] of gs.staged.entries()) {
        stagedEntries.push([k, v === null ? null : String(v)]);
      }
    } else if (gs.staged && typeof gs.staged[Symbol.iterator] === 'function') {
      for (const item of gs.staged) {
        if (typeof item === 'string') {
          const cur = Object.hasOwn(this.files || {}, item) ? this.files[item] : null;
          stagedEntries.push([item, cur]);
        } else if (Array.isArray(item) && item.length >= 2) {
          stagedEntries.push([item[0], item[1] === null ? null : String(item[1])]);
        }
      }
    }
    const branchHeads = {};
    if (gs.branchHeads && typeof gs.branchHeads === 'object') {
      for (const [bName, bInfo] of Object.entries(gs.branchHeads)) {
        if (bInfo && typeof bInfo === 'object') {
          const tipFiles = { ...(bInfo.headFiles || bInfo.headSnapshot || {}) };
          branchHeads[bName] = {
            headCommit: String(bInfo.headCommit || ''),
            headFiles: tipFiles,
            headSnapshot: { ...tipFiles },
            commits: Array.isArray(bInfo.commits) ? bInfo.commits.slice(0, 50) : []
          };
        }
      }
    }
    const serializedStashes = Array.isArray(gs.stashes)
      ? gs.stashes.slice(0, 50).map((s) => ({
          id: Number(s.id || 0),
          branch: String(s.branch || gs.branch || 'main'),
          headCommit: String(s.headCommit || ''),
          message: String(s.message || ''),
          timestamp: Number(s.timestamp || 0),
          ...(s.baseFiles && typeof s.baseFiles === 'object'
            ? { baseFiles: { ...s.baseFiles } }
            : {}),
          worktreeFiles:
            s.worktreeFiles && typeof s.worktreeFiles === 'object' ? { ...s.worktreeFiles } : {},
          stagedEntries: Array.isArray(s.stagedEntries)
            ? s.stagedEntries.map(([k, v]) => [k, v === null ? null : String(v)])
            : [],
          untrackedFiles:
            s.untrackedFiles && typeof s.untrackedFiles === 'object' ? { ...s.untrackedFiles } : {}
        }))
      : [];
    const serializedMergePreState =
      gs.mergePreState && typeof gs.mergePreState === 'object'
        ? {
            headCommit: String(gs.mergePreState.headCommit || ''),
            worktreeFiles:
              gs.mergePreState.worktreeFiles && typeof gs.mergePreState.worktreeFiles === 'object'
                ? { ...gs.mergePreState.worktreeFiles }
                : {},
            stagedEntries: Array.isArray(gs.mergePreState.stagedEntries)
              ? gs.mergePreState.stagedEntries.map(([k, v]) => [k, v === null ? null : String(v)])
              : []
          }
        : null;
    const headCopy = { ...(gs.headFiles || gs.headSnapshot || {}) };
    return {
      initialized: true,
      branch: gs.branch || 'main',
      branches: gs.branches ? Array.from(gs.branches) : [gs.branch || 'main'],
      headCommit: gs.headCommit || '',
      headFiles: headCopy,
      headSnapshot: { ...headCopy },
      stagedEntries,
      commits: Array.isArray(gs.commits) ? gs.commits.slice(0, 50) : [],
      branchHeads,
      stashes: serializedStashes,
      mergeHead: typeof gs.mergeHead === 'string' && gs.mergeHead ? gs.mergeHead : null,
      mergeSource: typeof gs.mergeSource === 'string' && gs.mergeSource ? gs.mergeSource : null,
      mergePreState: serializedMergePreState,
      remoteUrl: gs.remoteUrl || null,
      remotes: gs.remotes ? { ...gs.remotes } : {}
    };
  },
  _restoreSavedGitState(savedGit) {
    const gs = this.shell && this.shell.gitState ? this.shell.gitState : this._gitState;
    if (!gs) return;
    if (!savedGit || !savedGit.initialized) {
      if (this.shell && this.shell.vfs && typeof this.shell.vfs.rmSync === 'function') {
        try {
          this.shell.vfs.rmSync('/workspace/.git', { recursive: true, force: true });
        } catch (_e) {
          void _e;
        }
      }
      gs.initialized = false;
      gs.branch = 'main';
      gs.branches = /* @__PURE__ */ new Set(['main']);
      gs.headCommit = '';
      this._syncGitHeadState(gs, {});
      if (gs.staged && typeof gs.staged.clear === 'function') gs.staged.clear();
      if (gs.stagedFiles && typeof gs.stagedFiles.clear === 'function') gs.stagedFiles.clear();
      gs.commits = [];
      gs.stashes = [];
      gs.mergeHead = null;
      gs.mergeSource = null;
      gs.mergePreState = null;
      gs.remoteUrl = null;
      gs.remotes = {};
      return;
    }
    const branch = savedGit.branch || 'main';
    if (
      this.shell &&
      this.shell.vfs &&
      typeof this.shell.vfs.mkdirSync === 'function' &&
      typeof this.shell.vfs.writeFileSync === 'function'
    ) {
      try {
        this.shell.vfs.mkdirSync('/workspace/.git/refs/heads', { recursive: true });
        this.shell.vfs.writeFileSync(
          '/workspace/.git/HEAD',
          `ref: refs/heads/${branch}
`
        );
        if (savedGit.headCommit) {
          this.shell.vfs.writeFileSync(
            `/workspace/.git/refs/heads/${branch}`,
            `${savedGit.headCommit}
`
          );
        }
      } catch (_e) {
        void _e;
      }
    }
    gs.initialized = true;
    gs.branch = branch;
    gs.branches = new Set(
      Array.isArray(savedGit.branches) && savedGit.branches.length > 0
        ? savedGit.branches
        : [branch]
    );
    gs.headCommit = savedGit.headCommit || '';
    const rawHead =
      savedGit.headSnapshot && typeof savedGit.headSnapshot === 'object'
        ? savedGit.headSnapshot
        : savedGit.headFiles && typeof savedGit.headFiles === 'object'
          ? savedGit.headFiles
          : {};
    this._syncGitHeadState(gs, rawHead);
    if (gs.staged && typeof gs.staged.clear === 'function') gs.staged.clear();
    if (gs.stagedFiles && typeof gs.stagedFiles.clear === 'function') gs.stagedFiles.clear();
    if (Array.isArray(savedGit.stagedEntries) && gs.staged instanceof Map) {
      for (const entry of savedGit.stagedEntries) {
        if (Array.isArray(entry) && entry.length >= 2) {
          gs.staged.set(entry[0], entry[1]);
        }
      }
    }
    gs.commits = Array.isArray(savedGit.commits) ? savedGit.commits.slice() : [];
    const restoredBranchHeads = {};
    if (savedGit.branchHeads && typeof savedGit.branchHeads === 'object') {
      const clonedBranchHeads = JSON.parse(JSON.stringify(savedGit.branchHeads));
      for (const [bName, bInfo] of Object.entries(clonedBranchHeads)) {
        if (bInfo && typeof bInfo === 'object') {
          const tipFiles =
            bInfo.headFiles && typeof bInfo.headFiles === 'object'
              ? bInfo.headFiles
              : bInfo.headSnapshot && typeof bInfo.headSnapshot === 'object'
                ? bInfo.headSnapshot
                : {};
          restoredBranchHeads[bName] = {
            ...bInfo,
            headCommit: String(bInfo.headCommit || ''),
            headFiles: { ...tipFiles },
            headSnapshot: { ...tipFiles },
            commits: Array.isArray(bInfo.commits) ? bInfo.commits : []
          };
        }
      }
    }
    gs.branchHeads = restoredBranchHeads;
    gs.stashes = Array.isArray(savedGit.stashes)
      ? savedGit.stashes
          .filter((s) => s && typeof s === 'object')
          .map((s) => ({
            id: Number(s.id || 0),
            branch: String(s.branch || branch),
            headCommit: String(s.headCommit || ''),
            message: String(s.message || ''),
            timestamp: Number(s.timestamp || 0),
            ...(s.baseFiles && typeof s.baseFiles === 'object'
              ? { baseFiles: { ...s.baseFiles } }
              : {}),
            worktreeFiles:
              s.worktreeFiles && typeof s.worktreeFiles === 'object' ? { ...s.worktreeFiles } : {},
            stagedEntries: Array.isArray(s.stagedEntries)
              ? s.stagedEntries
                  .filter((e) => Array.isArray(e) && e.length >= 2)
                  .map(([k, v]) => [String(k), v === null ? null : String(v)])
              : [],
            untrackedFiles:
              s.untrackedFiles && typeof s.untrackedFiles === 'object'
                ? { ...s.untrackedFiles }
                : {}
          }))
      : [];
    gs.mergeHead =
      typeof savedGit.mergeHead === 'string' && savedGit.mergeHead ? savedGit.mergeHead : null;
    gs.mergeSource =
      typeof savedGit.mergeSource === 'string' && savedGit.mergeSource
        ? savedGit.mergeSource
        : null;
    gs.mergePreState =
      savedGit.mergePreState && typeof savedGit.mergePreState === 'object'
        ? {
            headCommit: String(savedGit.mergePreState.headCommit || ''),
            worktreeFiles:
              savedGit.mergePreState.worktreeFiles &&
              typeof savedGit.mergePreState.worktreeFiles === 'object'
                ? { ...savedGit.mergePreState.worktreeFiles }
                : {},
            stagedEntries: Array.isArray(savedGit.mergePreState.stagedEntries)
              ? savedGit.mergePreState.stagedEntries
                  .filter((e) => Array.isArray(e) && e.length >= 2)
                  .map(([k, v]) => [String(k), v === null ? null : String(v)])
              : []
          }
        : null;
    gs.remoteUrl = savedGit.remoteUrl || null;
    gs.remotes =
      savedGit.remotes && typeof savedGit.remotes === 'object' ? { ...savedGit.remotes } : {};
  },
  _updateEditorGitGutter() {
    if (this._gitGutterDebounceTimer) {
      clearTimeout(this._gitGutterDebounceTimer);
      this._gitGutterDebounceTimer = null;
    }
    if (
      !this.editor ||
      !this.monaco ||
      !this.activeFile ||
      this.activeTab === '__settings__' ||
      this.activeTab === '__welcome__'
    ) {
      return;
    }
    const scmMod = root.CodeLabScm;
    const gs = this._getGitState();
    if (!scmMod || typeof scmMod.computeGitGutterChanges !== 'function' || !gs || !gs.initialized) {
      if (this._gitGutterDecorations && typeof this._gitGutterDecorations.clear === 'function') {
        try {
          this._gitGutterDecorations.clear();
        } catch (_err) {
          void _err;
        }
      }
      return;
    }
    const headMap = gs.headFiles || gs.headSnapshot || {};
    const hasHead = Object.hasOwn(headMap, this.activeFile);
    const headText = hasHead ? String(headMap[this.activeFile] ?? '') : '';
    const curText = String(this.files[this.activeFile] ?? '');
    const changes = hasHead
      ? scmMod.computeGitGutterChanges(headText, curText)
      : curText.length > 0
        ? [{ type: 'added', startLine: 1, endLine: Math.max(1, curText.split('\n').length) }]
        : [];
    const RangeCtor = this.monaco.Range;
    if (typeof RangeCtor !== 'function') return;
    const decorations = (changes || []).map((ch) => {
      const cls =
        ch.type === 'added'
          ? 'codelab-git-gutter-added'
          : ch.type === 'deleted'
            ? 'codelab-git-gutter-deleted'
            : 'codelab-git-gutter-modified';
      const sLine = Math.max(1, Number(ch.startLine || 1));
      const eLine = Math.max(sLine, Number(ch.endLine || sLine));
      return {
        range: new RangeCtor(sLine, 1, eLine, 1),
        options: {
          isWholeLine: true,
          linesDecorationsClassName: cls
        }
      };
    });
    if (typeof this.editor.createDecorationsCollection === 'function') {
      if (!this._gitGutterDecorations) {
        this._gitGutterDecorations = this.editor.createDecorationsCollection(decorations);
      } else {
        this._gitGutterDecorations.set(decorations);
      }
    }
    this._updateEditorConflictDecorations();
  },
  _formatRelativeDate(timestamp) {
    const ts = Number(timestamp || 0);
    if (!ts || !Number.isFinite(ts)) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1e3));
    if (diffSec < 60) return 'just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 30) return `${diffDay}d ago`;
    const diffMo = Math.floor(diffDay / 30);
    if (diffMo < 12) return `${diffMo}mo ago`;
    return `${Math.floor(diffMo / 12)}y ago`;
  },
  _clearEditorGitBlameDecorations() {
    if (this._gitBlameDecorations && typeof this._gitBlameDecorations.clear === 'function') {
      try {
        this._gitBlameDecorations.clear();
      } catch (_err) {
        void _err;
      }
    } else if (
      this.editor &&
      typeof this.editor.deltaDecorations === 'function' &&
      Array.isArray(this._gitBlameDecorationIds) &&
      this._gitBlameDecorationIds.length > 0
    ) {
      this._gitBlameDecorationIds = this.editor.deltaDecorations(this._gitBlameDecorationIds, []);
    }
  },
  _getCachedFileBlame(filePath) {
    if (
      !filePath ||
      filePath === '__settings__' ||
      filePath === '__welcome__' ||
      this.activeTab === '__settings__' ||
      this.activeTab === '__welcome__'
    ) {
      return null;
    }
    const scmMod = root.CodeLabScm;
    const gs = this._getGitState();
    if (!scmMod || typeof scmMod.blameFile !== 'function' || !gs || !gs.initialized) {
      return null;
    }
    const headMap = gs.headFiles || gs.headSnapshot || {};
    if (!Object.hasOwn(headMap, filePath)) {
      return null;
    }
    const headCommit = String(gs.headCommit || '');
    const model =
      this.models && typeof this.models.get === 'function' ? this.models.get(filePath) : null;
    const modelVer =
      model && typeof model.getVersionId === 'function'
        ? model.getVersionId()
        : (this._gitBlameContentVersions && this._gitBlameContentVersions.get(filePath)) || 0;
    const cacheKey = `${filePath}::${headCommit}::${modelVer}`;
    if (this._gitBlameCache && this._gitBlameCache.key === cacheKey) {
      return this._gitBlameCache;
    }
    const liveContent = Object.hasOwn(this.files, filePath)
      ? String(this.files[filePath] ?? '')
      : '';
    const res = scmMod.blameFile(gs, filePath, liveContent);
    if (!res || !res.ok) return null;
    const commitMessages = /* @__PURE__ */ new Map();
    if (Array.isArray(gs.commits)) {
      for (const c of gs.commits) {
        if (c && c.hash) {
          commitMessages.set(String(c.hash), String(c.message || ''));
        }
      }
    }
    this._gitBlameCache = {
      key: cacheKey,
      file: filePath,
      headCommit,
      version: modelVer,
      entries: Array.isArray(res.entries) ? res.entries : [],
      commitMessages
    };
    return this._gitBlameCache;
  },
  _scheduleEditorGitBlame() {
    if (this._gitBlameDebounceTimer) {
      clearTimeout(this._gitBlameDebounceTimer);
    }
    this._gitBlameDebounceTimer = setTimeout(() => {
      this._gitBlameDebounceTimer = null;
      if (!this._destroyed && this._gitBlameEnabled) {
        this._updateEditorGitBlame();
      }
    }, 300);
  },
  _updateBlameStatusBar(summary) {
    if (summary !== void 0) {
      this._lastBlameSummary = summary;
    }
    const effectiveSummary = this._gitBlameEnabled ? this._lastBlameSummary || null : null;
    if (!this.container) return;
    const dom = this._getStatusBarDom();
    if (!dom) return;
    const { blameBtn, blameTextEl } = dom;
    if (!blameBtn && !blameTextEl) return;
    const gs =
      typeof this._getGitState === 'function'
        ? this._getGitState()
        : this.shell && this.shell.gitState;
    const hasActiveRepo =
      typeof this._hasActiveGitRepository === 'function'
        ? this._hasActiveGitRepository(gs)
        : Boolean(gs && gs.initialized);
    if (blameBtn) {
      blameBtn.hidden = !hasActiveRepo;
      if (blameBtn.style) {
        blameBtn.style.display = hasActiveRepo ? 'inline-flex' : 'none';
      }
      if (blameBtn.classList && typeof blameBtn.classList.toggle === 'function') {
        blameBtn.classList.toggle('is-active', Boolean(this._gitBlameEnabled));
      }
      if (typeof blameBtn.setAttribute === 'function') {
        blameBtn.setAttribute('aria-pressed', this._gitBlameEnabled ? 'true' : 'false');
      }
    }
    if (!hasActiveRepo) return;
    const label = !this._gitBlameEnabled
      ? 'Blame: Off'
      : effectiveSummary && effectiveSummary.text
        ? effectiveSummary.text
        : 'Blame: On';
    const title = !this._gitBlameEnabled
      ? 'Toggle Git Blame Annotations'
      : (effectiveSummary && effectiveSummary.title) || 'Git Blame Active \u2014 Click to disable';
    if (blameTextEl) {
      blameTextEl.textContent = label;
    }
    if (blameBtn && typeof blameBtn.setAttribute === 'function') {
      blameBtn.setAttribute('title', title);
      blameBtn.setAttribute('aria-label', `${label} \u2014 Toggle Git Blame`);
    }
  },
  toggleGitBlame(force) {
    this._gitBlameEnabled = typeof force === 'boolean' ? force : !this._gitBlameEnabled;
    if (!this._gitBlameEnabled) {
      if (this._gitBlameDebounceTimer) {
        clearTimeout(this._gitBlameDebounceTimer);
        this._gitBlameDebounceTimer = null;
      }
      this._clearEditorGitBlameDecorations();
      this._updateBlameStatusBar(null);
      return false;
    }
    this._updateEditorGitBlame({ force: true });
    return true;
  },
  _updateEditorGitBlame(opts = {}) {
    if (opts && opts.force) {
      this._gitBlameCache = null;
    }
    if (!this._gitBlameEnabled) {
      this._clearEditorGitBlameDecorations();
      this._updateBlameStatusBar(null);
      return;
    }
    if (!this.activeFile || this.activeTab === '__settings__' || this.activeTab === '__welcome__') {
      this._clearEditorGitBlameDecorations();
      this._updateBlameStatusBar({ text: 'Blame: On', title: 'Git Blame Active' });
      return;
    }
    const blameData = this._getCachedFileBlame(this.activeFile);
    if (!blameData || !Array.isArray(blameData.entries) || blameData.entries.length === 0) {
      this._clearEditorGitBlameDecorations();
      this._updateBlameStatusBar({
        text: 'Blame: Untracked',
        title: 'File is not tracked in HEAD'
      });
      return;
    }
    const lineNum = Math.max(1, Number((this.cursorPos && this.cursorPos.lineNumber) || 1));
    const entry = blameData.entries[lineNum - 1] || blameData.entries[blameData.entries.length - 1];
    if (!entry) {
      this._clearEditorGitBlameDecorations();
      this._updateBlameStatusBar({ text: 'Blame: On', title: 'Git Blame Active' });
      return;
    }
    const isUncommitted =
      !entry.hash || entry.hash === '0000000' || entry.author === 'Not Committed Yet';
    const shortHash = isUncommitted ? '' : String(entry.hash).slice(0, 7);
    const relDate = isUncommitted ? 'uncommitted' : this._formatRelativeDate(entry.timestamp);
    const commitMsg = isUncommitted
      ? 'Not Committed Yet'
      : blameData.commitMessages.get(entry.hash) || '';
    const statusText = isUncommitted
      ? 'Not Committed Yet'
      : `${entry.author}, ${relDate}${shortHash ? ` \xB7 ${shortHash}` : ''}`;
    const statusTitle = isUncommitted
      ? 'Not Committed Yet (Click to toggle Git Blame)'
      : `${entry.author} \xB7 ${shortHash} (${relDate})${
          commitMsg
            ? `
${commitMsg}`
            : ''
        }`;
    this._updateBlameStatusBar({ text: statusText, title: statusTitle });
    if (!this.editor || !this.monaco || typeof this.monaco.Range !== 'function') {
      return;
    }
    const summaryMsg = commitMsg.length > 48 ? `${commitMsg.slice(0, 45)}...` : commitMsg;
    const inlineText = isUncommitted
      ? '   Not Committed Yet'
      : `   ${entry.author}, ${relDate}${summaryMsg ? ` \u2022 ${summaryMsg}` : shortHash ? ` \u2022 ${shortHash}` : ''}`;
    const hoverMarkdown = isUncommitted
      ? '**Not Committed Yet**'
      : `**${entry.author}** \xB7 \`${shortHash}\` (${relDate})

${commitMsg || '(no commit message)'}`;
    const RangeCtor = this.monaco.Range;
    const model = typeof this.editor.getModel === 'function' ? this.editor.getModel() : null;
    const maxCol =
      model && typeof model.getLineMaxColumn === 'function'
        ? model.getLineMaxColumn(lineNum)
        : Number.MAX_SAFE_INTEGER;
    const decorations = [
      {
        range: new RangeCtor(lineNum, 1, lineNum, maxCol),
        options: {
          after: {
            content: inlineText,
            inlineClassName: 'codelab-git-blame-inline'
          },
          hoverMessage: { value: hoverMarkdown }
        }
      }
    ];
    if (typeof this.editor.createDecorationsCollection === 'function') {
      if (!this._gitBlameDecorations) {
        this._gitBlameDecorations = this.editor.createDecorationsCollection(decorations);
      } else {
        this._gitBlameDecorations.set(decorations);
      }
    } else if (typeof this.editor.deltaDecorations === 'function') {
      this._gitBlameDecorationIds = this.editor.deltaDecorations(
        this._gitBlameDecorationIds || [],
        decorations
      );
    }
  },
  _isHeadCommitPushed(gs) {
    if (!gs || !gs.headCommit) return false;
    const hasRemote = Boolean(
      this._isGitHubRemoteConfigured(gs) || gs.remoteUrl || (gs.remotes && gs.remotes.origin)
    );
    if (!hasRemote) return false;
    const branch = gs.branch || 'main';
    const remoteTips = gs.remoteBranchTips || {};
    if (remoteTips[branch] && remoteTips[branch] === gs.headCommit) {
      return true;
    }
    const tracking =
      gs.remoteTracking && gs.remoteTracking.branch === branch ? gs.remoteTracking : null;
    if (
      tracking &&
      !tracking.unpublished &&
      Number(tracking.ahead || 0) === 0 &&
      remoteTips[branch]
    ) {
      return true;
    }
    return false;
  },
  _confirmOrAmendGitChanges(message, triggerEl) {
    const gs = this._getGitState();
    const runAmend = () => {
      const hash = this.commitGitChanges(message, { amend: true });
      const msgInput = this.container ? this.container.querySelector('#cl-scm-commit-input') : null;
      if (hash && msgInput) msgInput.value = '';
      this._renderScmSidebar();
      this._updateStatusBar();
      return hash;
    };
    if (!this._isHeadCommitPushed(gs)) {
      return runAmend();
    }
    const slot = this.container ? this.container.querySelector('#cl-modal-slot') : null;
    if (!slot || typeof this._openConfirmDialog !== 'function') {
      this._showToast(
        'Warning: amending a commit that was already pushed to a remote branch rewrites history.',
        'warning'
      );
      return runAmend();
    }
    this._openConfirmDialog({
      title: 'Amend Pushed Commit',
      description:
        'The latest commit has already been pushed to the connected remote branch. Amending it will rewrite commit history and may require a force push. Continue?',
      confirmLabel: 'Amend Commit',
      idPrefix: 'cl-amend-pushed',
      triggerEl,
      restoreFocusOnConfirm: false,
      onConfirm: () => {
        runAmend();
      },
      focusAfterConfirm: () => {
        const scmRoot = this.container
          ? this.container.querySelector('#cl-sidebar-scm #cl-scm-commit-input, #cl-sidebar-scm')
          : null;
        if (scmRoot && typeof scmRoot.focus === 'function') {
          scmRoot.focus();
        }
      }
    });
    return null;
  },
  undoLastGitCommit() {
    const gs = this._getGitState();
    if (!gs || !Array.isArray(gs.commits) || gs.commits.length < 2) {
      this._showToast('Cannot undo last commit: at least two commits are required.', 'warning');
      return { ok: false, error: 'Cannot undo last commit: at least two commits are required.' };
    }
    const scmMod = root.CodeLabScm;
    if (!scmMod || typeof scmMod.resetToRef !== 'function' || !this.shell) {
      this._showToast('Undo Last Commit is unavailable in this workspace.', 'error');
      return { ok: false, error: 'resetToRef unavailable' };
    }
    const undoneMessage = String((gs.commits[0] && gs.commits[0].message) || '');
    const res = scmMod.resetToRef(this.shell, 'HEAD~1', 'soft', this.files);
    if (!res || !res.ok) {
      const errMsg = (res && res.error) || 'Failed to undo last commit';
      this._showToast(`Undo failed: ${errMsg}`, 'error');
      return res || { ok: false, error: errMsg };
    }
    this._syncGitHeadState(gs);
    const curBranch = gs.branch || 'main';
    if (this.shell.vfs && typeof this.shell.vfs.writeFileSync === 'function') {
      try {
        if (typeof this.shell.vfs.mkdirSync === 'function') {
          this.shell.vfs.mkdirSync('/workspace/.git/refs/heads', { recursive: true });
        }
        this.shell.vfs.writeFileSync(
          `/workspace/.git/refs/heads/${curBranch}`,
          `${gs.headCommit || ''}
`
        );
      } catch (_err) {
        void _err;
      }
    }
    const existingInput = this.container
      ? this.container.querySelector('#cl-scm-commit-input')
      : null;
    if (existingInput) {
      existingInput.value = undoneMessage;
    }
    this._updateEditorGitGutter();
    this._updateEditorGitBlame({ force: true });
    this._renderFileLists();
    this._renderScmSidebar();
    const restoredInput = this.container
      ? this.container.querySelector('#cl-scm-commit-input')
      : null;
    if (restoredInput) {
      restoredInput.value = undoneMessage;
    }
    this._updateStatusBar();
    this._saveState();
    this._showToast('Undid last commit. Changes remain staged.', 'info');
    return { ok: true, headCommit: res.headCommit, message: undoneMessage };
  },
  abortGitMerge() {
    const gs = this._getGitState();
    const scmMod = root.CodeLabScm;
    if (!gs || !scmMod || typeof scmMod.abortMerge !== 'function') {
      return { ok: false, error: 'Merge abort unavailable.', message: 'Merge abort unavailable.' };
    }
    this._syncFilesToShellVfs({ keepGitDir: true });
    const res = scmMod.abortMerge(this.shell || { gitState: gs, cwd: '/workspace' }, this.files);
    this._scmMergingBranch = false;
    if (!res.ok) {
      this._showToast(res.error || res.message || 'No merge in progress to abort.', 'error');
      return res;
    }
    this._scmRemoteNotice = {
      kind: 'info',
      message: res.message || 'Merge aborted.'
    };
    this._syncWorkspaceAfterGitMutation();
    this._showToast(res.message || 'Merge aborted.', 'info');
    return res;
  }
};
export { SCM_PANEL_METHODS };
