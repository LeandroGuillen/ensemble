const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createLifecycleController, requestPrepareToLeave } = require('./window-lifecycle');

const IPC = {
  prepareToLeaveRequest: 'prepare-to-leave-request',
  prepareToLeaveReply: 'prepare-to-leave-reply',
};

function createFakeWindow() {
  const bus = new EventEmitter();
  const sent = [];
  const webContents = {
    isDestroyed: () => false,
    send: (channel, ...args) => sent.push({ channel, args }),
    reload() { webContents.reloadCount += 1; },
    reloadCount: 0,
  };
  const win = {
    isDestroyed: () => false,
    webContents,
    closeCount: 0,
    _closed: false,
    _sent: sent,
    on: (ev, fn) => bus.on(ev, fn),
    emit: (ev, ...args) => bus.emit(ev, ...args),
    close() {
      win.closeCount += 1;
      const ev = fakeEvent();
      win.emit('close', ev);
      if (!ev.defaultPrevented) win._closed = true;
    },
  };
  return win;
}

const fakeEvent = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } });
const reply = (ipcMain, win, allowed) => {
  ipcMain.emit(IPC.prepareToLeaveReply, { sender: win.webContents }, { type: 'ack' });
  ipcMain.emit(IPC.prepareToLeaveReply, { sender: win.webContents }, { type: 'result', allowed });
};

test('requestPrepareToLeave handles missing window, unresponsive fail-open, ack+deny, and ack+allow', async () => {
  const ipcMain = new EventEmitter();
  assert.equal(await requestPrepareToLeave({ win: null, ipcMain, IPC, unresponsiveMs: 10 }), true);

  const win = createFakeWindow();
  assert.equal(await requestPrepareToLeave({ win, ipcMain, IPC, unresponsiveMs: 15 }), true);
  assert.equal(win._sent[0]?.channel, IPC.prepareToLeaveRequest);

  for (const expected of [false, true]) {
    const p = requestPrepareToLeave({ win, ipcMain, IPC, unresponsiveMs: 5000 });
    await new Promise((r) => setImmediate(r));
    reply(ipcMain, win, expected);
    assert.equal(await p, expected);
  }
});

test('createLifecycleController guards close, reload, and before-quit without looping', async () => {
  const ipcMain = new EventEmitter();
  const app = { quitCount: 0, quit() { this.quitCount += 1; } };
  const win = createFakeWindow();
  const lifecycle = createLifecycleController({ app, ipcMain, IPC, getMainWindow: () => win, Menu: null });
  lifecycle.attachWindow(win);

  // Close denied keeps window open and clears quitRequested.
  const denyEv = fakeEvent();
  win.emit('close', denyEv);
  assert.equal(denyEv.defaultPrevented, true);
  reply(ipcMain, win, false);
  await new Promise((r) => setImmediate(r));
  assert.equal(lifecycle.isCloseAllowed(), false);
  assert.equal(lifecycle.isQuitRequested(), false);
  assert.equal(win._closed, false);

  // Reload respects deny then allow.
  const reloadDeny = lifecycle.reloadIfAllowed(win);
  reply(ipcMain, win, false);
  assert.equal(await reloadDeny, false);
  assert.equal(win.webContents.reloadCount, 0);
  const reloadAllow = lifecycle.reloadIfAllowed(win);
  reply(ipcMain, win, true);
  assert.equal(await reloadAllow, true);
  assert.equal(win.webContents.reloadCount, 1);

  // Close allowed closes once without re-entering.
  const allowEv = fakeEvent();
  win.emit('close', allowEv);
  assert.equal(allowEv.defaultPrevented, true);
  reply(ipcMain, win, true);
  await new Promise((r) => setImmediate(r));
  assert.equal(lifecycle.isCloseAllowed(), true);
  assert.ok(win.closeCount >= 1);

  const alreadyAllowedEv = fakeEvent();
  win.emit('close', alreadyAllowedEv);
  assert.equal(alreadyAllowedEv.defaultPrevented, false);

  // before-quit defers until allowed, quits, then lets the second before-quit pass through.
  lifecycle._resetForTests({ allowClose: false, quitRequested: false });
  const quit1 = fakeEvent();
  assert.equal(lifecycle.handleBeforeQuit(quit1), false);
  assert.equal(quit1.defaultPrevented, true);
  assert.equal(lifecycle.isQuitRequested(), true);
  reply(ipcMain, win, true);
  await new Promise((r) => setImmediate(r));
  assert.equal(lifecycle.isCloseAllowed(), true);
  assert.ok(app.quitCount >= 1);

  const quit2 = fakeEvent();
  assert.equal(lifecycle.handleBeforeQuit(quit2), true);
  assert.equal(quit2.defaultPrevented, false);
});
