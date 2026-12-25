import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';

/**
 * Real Linux terminal (unkernel) end-to-end spec.
 *
 * Boots the actual Linux kernel compiled to WebAssembly in the browser and drives it
 * through the workbench: pty keystrokes, guided `check` scripts, machine reset,
 * full-screen programs (vi) and Ctrl+C. Fixtures come from
 * `node tools/fetch-unkernel.js --out tests/browser/fixtures/linux` (CI caches them).
 */

const FIXTURES = path.resolve(__dirname, 'fixtures', 'linux');
const hasFixtures =
  fs.existsSync(path.join(FIXTURES, 'alpine.erofs')) &&
  fs.existsSync(path.join(FIXTURES, 'sdk', 'web.mjs'));

test.skip(
  !hasFixtures,
  'Linux fixtures missing: run `node tools/fetch-unkernel.js --out tests/browser/fixtures/linux`'
);
test.describe.configure({ timeout: 180_000 });

async function waitForLinux(page: Page, accept: string[] = ['ready']): Promise<string> {
  const handle = await page.waitForFunction(
    (states) => {
      const raw = (window as any).__linuxTest.raw();
      const s = raw && raw.linux && raw.linux.status;
      return states.includes(s) || s === 'error' ? s : false;
    },
    accept,
    { timeout: 120_000, polling: 250 }
  );
  const status = (await handle.jsonValue()) as string;
  if (status === 'error') {
    const err = await page.evaluate(() => (window as any).__linuxTest.raw().linux.lastError);
    throw new Error(`Linux failed to boot: ${err}`);
  }
  return status;
}

async function replay(page: Page): Promise<string> {
  return page.evaluate(() => {
    const eng = (window as any).__linuxTest.raw()._getActiveXtermEngine();
    return eng ? eng.getRawReplay() : '';
  });
}

async function waitForReplay(page: Page, re: RegExp, timeout = 30_000): Promise<void> {
  await expect.poll(() => replay(page), { timeout, intervals: [100, 250, 500] }).toMatch(re);
}

async function typeInTerminal(page: Page, text: string): Promise<void> {
  await page.locator('.xterm-helper-textarea').first().focus({ timeout: 15_000 });
  await page.keyboard.type(text, { delay: 5 });
}

async function openTerminal(page: Page): Promise<void> {
  await page.evaluate(() => {
    const raw = (window as any).__linuxTest.raw();
    raw.drawerTab = 'terminal';
    if (typeof raw._refreshDrawerTabs === 'function') raw._refreshDrawerTabs();
    raw._renderDrawerBody();
  });
  await expect(page.locator('.xterm-helper-textarea').first()).toBeAttached({ timeout: 15_000 });
}

test.describe('Linux terminal (chromium, JSPI)', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Full kernel suite runs on Chromium; other engines run the smoke test'
  );

  test.beforeEach(async ({ page }) => {
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
    await page.goto('/tests/browser/fixtures/linux.html');
    await waitForLinux(page);
    await openTerminal(page);
  });

  test('boots a real kernel: ls /, uname and the status bar', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const linux = (window as any).__linuxTest.raw().linux;
      const ls = await linux.exec('ls', ['/']);
      const uname = await linux.exec('uname', ['-sr']);
      const setup = await linux.exec('cat', ['/tmp/step-setup']);
      return { ls: ls.stdout, uname: uname.stdout, setup: setup.stdout, bootMs: linux.bootMs };
    });
    expect(res.ls).toMatch(/\bbin\b/);
    expect(res.ls).toMatch(/\betc\b/);
    expect(res.uname).toMatch(/^Linux \d+\./);
    expect(res.setup.trim()).toBe('prepared');
    await expect(page.locator('#cl-status-linux')).toContainText('ready');
    await waitForReplay(page, /\$ $|# $|~\S* ?\$ ?$|\/workspace/);
  });

  test('guided chmod step fails, then passes after chmod +x in the terminal', async ({ page }) => {
    const first = await page.evaluate(async () => {
      const raw = (window as any).__linuxTest.raw();
      await raw.verifyCurrentStep();
      return {
        status: raw.lastTestResults[0].status,
        error: raw.lastTestResults[0].error,
        step: raw.activeStepIndex
      };
    });
    expect(first.status).toBe('fail');
    expect(first.error).toContain('not executable');
    expect(first.step).toBe(0);
    await expect(page.locator('.codelab-test-row.fail')).toContainText('not executable');

    await openTerminal(page);
    await typeInTerminal(page, 'chmod +x run.sh && ./run.sh\r');
    await waitForReplay(page, /it works/);

    const second = await page.evaluate(async () => {
      const raw = (window as any).__linuxTest.raw();
      await raw.verifyCurrentStep();
      return {
        status: raw.lastTestResults[0].status,
        done: raw.completedSteps.has('chmod'),
        step: raw.activeStepIndex
      };
    });
    expect(second.status).toBe('pass');
    expect(second.done).toBe(true);
    expect(second.step).toBe(1);
  });

  test('Reset machine restores the step snapshot', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const raw = (window as any).__linuxTest.raw();
      await raw.linux.exec('sh', ['-c', 'echo junk > /workspace/junk.txt']);
      const before = await raw.linux.exec('test', ['-f', '/workspace/junk.txt']);
      const ok = await raw.resetLinuxMachine();
      const after = await raw.linux.exec('test', ['-f', '/workspace/junk.txt']);
      const setup = await raw.linux.exec('cat', ['/tmp/step-setup']);
      return {
        before: before.exitCode,
        ok,
        after: after.exitCode,
        setup: setup.stdout.trim(),
        status: raw.linux.status
      };
    });
    expect(res.before).toBe(0);
    expect(res.ok).toBe(true);
    expect(res.after).not.toBe(0);
    expect(res.setup).toBe('prepared');
    expect(res.status).toBe('ready');
    await waitForReplay(page, /\[machine reset\]/);
  });

  test('vi opens full-screen, writes a file and quits', async ({ page }) => {
    await typeInTerminal(page, 'vi /tmp/vi-test.txt\r');
    await page.waitForTimeout(1500);
    await page.keyboard.type('ihello from vi', { delay: 5 });
    // BusyBox vi treats ESC immediately followed by a key as an escape sequence; pause like a human.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    await page.keyboard.type(':wq\r', { delay: 20 });
    await expect
      .poll(
        () =>
          page.evaluate(
            async () =>
              (await (window as any).__linuxTest.raw().linux.exec('cat', ['/tmp/vi-test.txt']))
                .stdout
          ),
        { timeout: 30_000 }
      )
      .toContain('hello from vi');
  });

  test('Ctrl+C interrupts a running sleep', async ({ page }) => {
    await typeInTerminal(page, 'sleep 300\r');
    await page.waitForTimeout(800);
    await page.keyboard.press('Control+C');
    await typeInTerminal(page, 'echo after-$((40+2))\r');
    await waitForReplay(page, /after-42/, 20_000);
  });
});

test('smoke: boots real Linux where JSPI exists, otherwise falls back to the simulated shell', async ({
  page
}) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  await page.goto('/tests/browser/fixtures/linux.html');
  const status = await waitForLinux(page, ['ready', 'unsupported']);
  if (status === 'ready') {
    const out = await page.evaluate(
      async () => (await (window as any).__linuxTest.raw().linux.exec('echo', ['ok'])).stdout
    );
    expect(out.trim()).toBe('ok');
  } else {
    const res = await page.evaluate(() => {
      const raw = (window as any).__linuxTest.raw();
      return { label: raw.linux.label, active: raw._isLinuxTerminalActive() };
    });
    expect(res.active).toBe(false);
    expect(res.label).toMatch(/Simulated shell/);
    await expect(page.locator('#cl-status-linux')).toContainText('Simulated shell');
  }
});
