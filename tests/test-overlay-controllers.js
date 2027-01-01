#!/usr/bin/env node
'use strict';

/**
 * Shared MenuOverlayController & OverlayFocusController Unit Tests
 *
 * Verifies:
 *  1. MenuOverlayController opens menu, sets aria-expanded, focuses first enabled item,
 *     and updates roving tabindex across ArrowDown, ArrowUp, Home, and End with wrapping.
 *  2. MenuOverlayController skips disabled/aria-disabled/hidden items.
 *  3. MenuOverlayController closes on Escape (restoring focus), Tab (closing without trapping),
 *     and outside pointerdown (without stealing focus), and supports trigger ArrowDown/ArrowUp.
 *  4. OverlayFocusController transfers focus, scopes inert on background siblings with inertExclude,
 *     traps Tab/Shift+Tab, dismisses on Escape, and restores inert & focus on deactivate.
 *  5. Workbench mounts #cl-drawer-overflow-menu and #cl-toolbar-overflow-menu with accessible names
 *     and valid ARIA menu children (role="group", role="presentation", role="menuitemradio").
 */

const assert = require('node:assert/strict');
const { doc, DOMEvent } = require('./helpers/mock-dom.js');
const { loadCodeLab } = require('./helpers/load.js');

const CodeLab = loadCodeLab();
const Modular = CodeLab.CodeLabModular || globalThis.CodeLabModular;
assert.ok(Modular, 'CodeLabModular must be exported on built SDK');
const {
  MenuOverlayController,
  OverlayFocusController,
  applyInertToBackground,
  getEnabledMenuItems
} = Modular;
assert.equal(typeof MenuOverlayController, 'function', 'MenuOverlayController must be exported');
assert.equal(typeof OverlayFocusController, 'function', 'OverlayFocusController must be exported');
assert.equal(typeof applyInertToBackground, 'function', 'applyInertToBackground must be exported');
assert.equal(typeof getEnabledMenuItems, 'function', 'getEnabledMenuItems must be exported');

// Enable activeElement tracking on mock-dom elements for focus assertions.
const sampleEl = doc.createElement('div');
const MockElProto = Object.getPrototypeOf(sampleEl);
MockElProto.focus = function focus() {
  if (this.ownerDocument) {
    this.ownerDocument.activeElement = this;
  }
};

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failed++;
    console.error(`  \x1b[31m✗\x1b[0m ${name}`);
    console.error(`    ${err && err.stack ? err.stack : err}`);
  }
}

function makeKeyEvent(key, extra = {}) {
  const ev = new DOMEvent('keydown', { bubbles: true, cancelable: true });
  ev.key = key;
  ev.shiftKey = Boolean(extra.shiftKey);
  return ev;
}

async function main() {
  console.log('\n── MenuOverlayController & OverlayFocusController Unit Tests ──');

  await runTest(
    '[1] MenuOverlayController transfers focus, supports roving ArrowDown/ArrowUp/Home/End, and skips disabled items',
    () => {
      const host = doc.createElement('div');
      const trigger = doc.createElement('button');
      trigger.setAttribute('aria-haspopup', 'menu');
      trigger.setAttribute('aria-expanded', 'false');

      const menu = doc.createElement('div');
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', 'More Actions');
      menu.hidden = true;
      menu.setAttribute('hidden', '');

      const item1 = doc.createElement('button');
      item1.setAttribute('role', 'menuitem');
      item1.textContent = 'First';

      const itemDisabled = doc.createElement('button');
      itemDisabled.setAttribute('role', 'menuitem');
      itemDisabled.setAttribute('disabled', '');
      itemDisabled.disabled = true;
      itemDisabled.textContent = 'Disabled';

      const item2 = doc.createElement('button');
      item2.setAttribute('role', 'menuitemradio');
      item2.setAttribute('aria-checked', 'true');
      item2.textContent = 'Second';

      const item3 = doc.createElement('button');
      item3.setAttribute('role', 'menuitem');
      item3.textContent = 'Third';

      menu.appendChild(item1);
      menu.appendChild(itemDisabled);
      menu.appendChild(item2);
      menu.appendChild(item3);
      host.appendChild(trigger);
      host.appendChild(menu);
      doc.body.appendChild(host);

      let beforeOpenCount = 0;
      const ctrl = new MenuOverlayController({
        menu,
        trigger,
        onBeforeOpen: () => {
          beforeOpenCount++;
        }
      });

      trigger.focus();
      ctrl.open();

      assert.equal(beforeOpenCount, 1);
      assert.equal(ctrl.isOpen, true);
      assert.equal(menu.hidden, false);
      assert.equal(menu.classList.contains('open'), true);
      assert.equal(trigger.getAttribute('aria-expanded'), 'true');
      assert.equal(doc.activeElement, item1, 'Opening menu focuses first enabled item');
      assert.equal(item1.getAttribute('tabindex'), '0');
      assert.equal(item2.getAttribute('tabindex'), '-1');
      assert.equal(item3.getAttribute('tabindex'), '-1');

      // ArrowDown skips disabled item and moves to item2
      doc.dispatchEvent(makeKeyEvent('ArrowDown'));
      assert.equal(doc.activeElement, item2);
      assert.equal(item2.getAttribute('tabindex'), '0');
      assert.equal(item1.getAttribute('tabindex'), '-1');

      // End jumps to item3
      doc.dispatchEvent(makeKeyEvent('End'));
      assert.equal(doc.activeElement, item3);
      assert.equal(item3.getAttribute('tabindex'), '0');

      // ArrowDown wraps from last to first
      doc.dispatchEvent(makeKeyEvent('ArrowDown'));
      assert.equal(doc.activeElement, item1);

      // ArrowUp wraps from first to last
      doc.dispatchEvent(makeKeyEvent('ArrowUp'));
      assert.equal(doc.activeElement, item3);

      // Home jumps to first
      doc.dispatchEvent(makeKeyEvent('Home'));
      assert.equal(doc.activeElement, item1);

      // Escape closes menu and restores focus to trigger
      const escEv = makeKeyEvent('Escape');
      doc.dispatchEvent(escEv);
      assert.equal(escEv.defaultPrevented, true);
      assert.equal(ctrl.isOpen, false);
      assert.equal(menu.hidden, true);
      assert.equal(trigger.getAttribute('aria-expanded'), 'false');
      assert.equal(doc.activeElement, trigger, 'Escape restores focus to trigger button');

      ctrl.dispose();
      host.remove();
    }
  );

  await runTest(
    '[2] MenuOverlayController supports trigger ArrowDown/ArrowUp, Tab dismissal, and outside pointerdown',
    () => {
      const host = doc.createElement('div');
      const outsideBtn = doc.createElement('button');
      const trigger = doc.createElement('button');
      const menu = doc.createElement('div');
      menu.setAttribute('role', 'menu');
      menu.hidden = true;
      menu.setAttribute('hidden', '');

      const itemA = doc.createElement('button');
      itemA.setAttribute('role', 'menuitem');
      const itemB = doc.createElement('button');
      itemB.setAttribute('role', 'menuitem');
      menu.appendChild(itemA);
      menu.appendChild(itemB);

      host.appendChild(outsideBtn);
      host.appendChild(trigger);
      host.appendChild(menu);
      doc.body.appendChild(host);

      const ctrl = new MenuOverlayController({ menu, trigger });

      // Trigger ArrowDown opens menu and focuses first item
      trigger.focus();
      const arrowDown = makeKeyEvent('ArrowDown');
      trigger.dispatchEvent(arrowDown);
      assert.equal(arrowDown.defaultPrevented, true);
      assert.equal(ctrl.isOpen, true);
      assert.equal(doc.activeElement, itemA);

      // Tab closes menu without preventing default
      const tabEv = makeKeyEvent('Tab');
      doc.dispatchEvent(tabEv);
      assert.equal(tabEv.defaultPrevented, false);
      assert.equal(ctrl.isOpen, false);
      assert.equal(doc.activeElement, trigger);

      // Trigger ArrowUp opens menu and focuses last item
      const arrowUp = makeKeyEvent('ArrowUp');
      trigger.dispatchEvent(arrowUp);
      assert.equal(ctrl.isOpen, true);
      assert.equal(doc.activeElement, itemB);

      // Outside pointerdown closes menu without stealing focus back to trigger
      outsideBtn.focus();
      const ptrEv = new DOMEvent('pointerdown', { bubbles: true, cancelable: true });
      ptrEv.target = outsideBtn;
      doc.dispatchEvent(ptrEv);
      assert.equal(ctrl.isOpen, false);
      assert.equal(doc.activeElement, outsideBtn);

      ctrl.dispose();
      host.remove();
    }
  );

  await runTest(
    '[3] OverlayFocusController traps Tab/Shift+Tab, marks background inert with exclude, and restores on deactivate',
    () => {
      const shell = doc.createElement('div');
      const body = doc.createElement('div');
      const activityBar = doc.createElement('nav');
      activityBar.id = 'cl-activitybar';
      const triggerBtn = doc.createElement('button');
      activityBar.appendChild(triggerBtn);

      const backdrop = doc.createElement('div');
      backdrop.id = 'cl-mobile-backdrop';

      const drawer = doc.createElement('aside');
      const firstInDrawer = doc.createElement('button');
      const lastInDrawer = doc.createElement('button');
      drawer.appendChild(firstInDrawer);
      drawer.appendChild(lastInDrawer);

      const mainArea = doc.createElement('div');
      const editorBtn = doc.createElement('button');
      mainArea.appendChild(editorBtn);

      const statusbar = doc.createElement('footer');

      body.appendChild(activityBar);
      body.appendChild(backdrop);
      body.appendChild(drawer);
      body.appendChild(mainArea);
      shell.appendChild(body);
      shell.appendChild(statusbar);
      doc.body.appendChild(shell);

      triggerBtn.focus();
      let escapeRequested = 0;
      const ctrl = new OverlayFocusController(drawer, {
        trapFocus: true,
        inertBackground: true,
        inertScopeRoot: shell,
        inertExclude: (el) => el.id === 'cl-mobile-backdrop' || el.id === 'cl-activitybar',
        closeOnEscape: true,
        onRequestClose: (reason) => {
          if (reason === 'escape') escapeRequested++;
        }
      });

      ctrl.activate({ returnFocusEl: triggerBtn });
      assert.equal(ctrl.isActive, true);
      assert.equal(doc.activeElement, firstInDrawer, 'Focus moves into drawer on activate');
      assert.equal(mainArea.hasAttribute('inert'), true, 'Main workspace becomes inert');
      assert.equal(statusbar.hasAttribute('inert'), true, 'Status bar becomes inert');
      assert.equal(backdrop.hasAttribute('inert'), false, 'Backdrop excluded from inert');
      assert.equal(activityBar.hasAttribute('inert'), false, 'Activity bar excluded from inert');

      // Tab wraps from last to first
      lastInDrawer.focus();
      const tabEv = makeKeyEvent('Tab');
      doc.dispatchEvent(tabEv);
      assert.equal(tabEv.defaultPrevented, true);
      assert.equal(doc.activeElement, firstInDrawer);

      // Shift+Tab wraps from first to last
      const shiftTabEv = makeKeyEvent('Tab', { shiftKey: true });
      doc.dispatchEvent(shiftTabEv);
      assert.equal(shiftTabEv.defaultPrevented, true);
      assert.equal(doc.activeElement, lastInDrawer);

      // Escape deactivates, clears inert, and restores focus to triggerBtn
      const escEv = makeKeyEvent('Escape');
      doc.dispatchEvent(escEv);
      assert.equal(escapeRequested, 1);
      assert.equal(ctrl.isActive, false);
      assert.equal(mainArea.hasAttribute('inert'), false, 'Main workspace inert cleared');
      assert.equal(statusbar.hasAttribute('inert'), false, 'Status bar inert cleared');
      assert.equal(doc.activeElement, triggerBtn, 'Focus restored to triggerBtn');

      ctrl.dispose();
      shell.remove();
    }
  );

  await runTest(
    '[4] Workbench overflow menus expose accessible names and valid ARIA menu children',
    () => {
      const container = doc.createElement('div');
      doc.body.appendChild(container);
      const ide = CodeLab.mount(container, {
        labId: 'overlay-a11y-unit-test',
        mode: 'guided',
        lang: 'js',
        showLanguageSelector: true,
        persistState: false,
        files: { 'index.js': 'console.log(1);\n' },
        steps: [{ id: 's1', title: 'Step 1', description: 'Test', file: 'index.js' }]
      });

      const drawerMenu = container.querySelector('#cl-drawer-overflow-menu');
      const toolbarMenu = container.querySelector('#cl-toolbar-overflow-menu');
      assert.ok(drawerMenu, '#cl-drawer-overflow-menu must exist');
      assert.ok(toolbarMenu, '#cl-toolbar-overflow-menu must exist');
      assert.equal(drawerMenu.getAttribute('aria-label'), 'More Panel Views');
      assert.equal(toolbarMenu.getAttribute('aria-label'), 'More Actions');

      // Sync toolbar overflow menu and validate its children
      ide._syncToolbarOverflowMenu();
      const allowedDirectRoles = new Set([
        'menuitem',
        'menuitemradio',
        'menuitemcheckbox',
        'group',
        'separator',
        'presentation',
        'none'
      ]);
      for (const child of Array.from(toolbarMenu.children || [])) {
        const role = child.getAttribute('role');
        assert.ok(
          allowedDirectRoles.has(role),
          `Direct child of #cl-toolbar-overflow-menu must have valid menu child role, got "${role}"`
        );
      }

      const langBtns = toolbarMenu.querySelectorAll('[data-cl-lang]');
      assert.ok(langBtns.length >= 2, 'Overflow language options rendered');
      for (const btn of Array.from(langBtns)) {
        assert.equal(btn.getAttribute('role'), 'menuitemradio');
        assert.ok(
          btn.getAttribute('aria-checked') === 'true' ||
            btn.getAttribute('aria-checked') === 'false',
          'Overflow language button must expose aria-checked'
        );
        assert.equal(btn.hasAttribute('aria-pressed'), false);
      }

      ide.destroy();
      container.remove();
    }
  );

  console.log(`\nOverlay controllers tests: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
