// ==UserScript==
// @name         TorBox WebDAV → Play in VLC
// @namespace    https://webdav.torbox.app/
// @version      1.2.0
// @updateURL    https://raw.githubusercontent.com/ArghyaMitra41/torbox-vlc/main/torbox-vlc.user.js
// @downloadURL  https://raw.githubusercontent.com/ArghyaMitra41/torbox-vlc/main/torbox-vlc.user.js
// @description  Adds a "▶ VLC" button under each video file on TorBox WebDAV. Copies the stream URL (with the matching saved account login) and runs the "Open Stream in VLC" macOS Shortcut.
// @match        https://webdav.torbox.app/*
// @grant        GM_setClipboard
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      webdav.torbox.app
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // Name of the macOS Shortcut that reads the clipboard and runs: open -a "VLC" "$url"
  const SHORTCUT_NAME = 'Open Stream in VLC';

  const VIDEO_EXT = /\.(mkv|mp4|m4v|avi|mov|webm|ts|m2ts|wmv|flv|mpg|mpeg|3gp|ogv)$/i;
  const MARK = 'data-vlc';

  // ---------- styles ----------
  const style = document.createElement('style');
  style.textContent = `
    .tbvlc-btn {
      display: block; width: fit-content; margin: 6px auto 0; align-self: center;
      padding: 1px 8px;
      font: 600 12px/18px -apple-system, BlinkMacSystemFont, sans-serif;
      color: #fff; background: #f28c00; border: 0; border-radius: 4px;
      cursor: pointer; vertical-align: middle;
    }
    .tbvlc-btn:hover { background: #d97a00; }
    .tbvlc-toast {
      position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
      max-width: 60vw; padding: 10px 14px; border-radius: 6px;
      font: 13px/1.4 -apple-system, BlinkMacSystemFont, sans-serif;
      color: #fff; background: rgba(0,0,0,.85);
      box-shadow: 0 4px 16px rgba(0,0,0,.3);
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      transition: opacity .3s;
    }
  `;
  document.head.appendChild(style);

  // ---------- helpers ----------
  function isVideoUrl(url) {
    try {
      return VIDEO_EXT.test(new URL(url).pathname);
    } catch {
      return false;
    }
  }

  function fileName(url) {
    try {
      const parts = new URL(url).pathname.split('/').filter(Boolean);
      return decodeURIComponent(parts[parts.length - 1] || url);
    } catch {
      return url;
    }
  }

  let toastTimer;
  function toast(msg) {
    let el = document.querySelector('.tbvlc-toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'tbvlc-toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.style.opacity = '0'; }, 3000);
  }

  // ---------- accounts ----------
  // Logins live only in Tampermonkey's local storage (GM_setValue), never in this file:
  // the script is published on GitHub.
  function getAccounts() {
    const list = GM_getValue('accounts', []);
    return Array.isArray(list) ? list : [];
  }

  function setAccounts(list) {
    GM_setValue('accounts', list);
  }

  // https://USER:PASS@host/path, with user and password percent-encoded (@ # : / etc.).
  function withCreds(url, acc) {
    const u = new URL(url);
    return `${u.protocol}//${encodeURIComponent(acc.user)}:${encodeURIComponent(acc.pass)}@${u.host}${u.pathname}${u.search}`;
  }

  function basicAuth(acc) {
    const bytes = new TextEncoder().encode(acc.user + ':' + acc.pass);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return 'Basic ' + btoa(bin);
  }

  function topFolder(url) {
    try {
      return new URL(url).pathname.split('/').filter(Boolean)[0] || '';
    } catch {
      return '';
    }
  }

  // Resolves to the HTTP status for this account on this URL (0 on network error/timeout).
  // anonymous: true keeps the browser's own WebDAV login out of it and never shows a login dialog.
  function probe(url, acc, method) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (status) => {
        if (done) return;
        done = true;
        resolve(status);
      };
      const req = GM_xmlhttpRequest({
        method,
        url,
        anonymous: true,
        timeout: 5000,
        headers: method === 'GET'
          ? { Authorization: basicAuth(acc), Range: 'bytes=0-0' }
          : { Authorization: basicAuth(acc) },
        // For the GET fallback, stop as soon as headers arrive so a video is never downloaded.
        onreadystatechange: (r) => {
          if (method === 'GET' && r.readyState >= 2 && r.status) {
            finish(r.status);
            try { req.abort(); } catch { /* ignore */ }
          }
        },
        onload: (r) => finish(r.status),
        onerror: () => finish(0),
        ontimeout: () => finish(0),
        onabort: () => finish(0),
      });
    });
  }

  async function accountWorks(url, acc) {
    let status = await probe(url, acc, 'HEAD');
    if (status === 405 || status === 501) status = await probe(url, acc, 'GET');
    return status >= 200 && status < 300;
  }

  // Remembers which account opened which top-level folder, for this page visit.
  const folderAccount = new Map();

  async function findAccount(url, accounts) {
    if (accounts.length === 1) return accounts[0];
    const folder = topFolder(url);
    const preferred = [folderAccount.get(folder), GM_getValue('lastAccount', '')];
    const ordered = [...accounts].sort((a, b) => {
      const ra = preferred.indexOf(a.user), rb = preferred.indexOf(b.user);
      return (ra < 0 ? 9 : ra) - (rb < 0 ? 9 : rb);
    });
    for (const acc of ordered) {
      if (await accountWorks(url, acc)) {
        folderAccount.set(folder, acc.user);
        GM_setValue('lastAccount', acc.user);
        return acc;
      }
    }
    return null;
  }

  function runShortcut() {
    location.href = 'shortcuts://run-shortcut?name=' + encodeURIComponent(SHORTCUT_NAME);
  }

  let clipboardTimer;
  async function playInVlc(url) {
    const accounts = getAccounts();
    let target = url;
    let who = '';
    if (accounts.length) {
      if (accounts.length > 1) toast('Finding the account for ' + fileName(url) + '…');
      const acc = await findAccount(url, accounts);
      if (!acc) {
        toast('No saved account can open ' + fileName(url));
        return;
      }
      target = withCreds(url, acc);
      who = ' (' + acc.user + ')';
    }
    GM_setClipboard(target, 'text');
    toast('Sent to VLC: ' + fileName(url) + who +
      (accounts.length ? '' : ' (no saved login: add one from the Tampermonkey menu)'));
    // Give the clipboard write a moment, then trigger the Shortcut.
    setTimeout(runShortcut, 150);
    // Don't leave the password on the clipboard: put the plain URL back after VLC has it.
    clearTimeout(clipboardTimer);
    if (target !== url) clipboardTimer = setTimeout(() => GM_setClipboard(url, 'text'), 8000);
  }

  // ---------- buttons ----------
  function addButtons(root) {
    const anchors = (root.querySelectorAll ? root : document).querySelectorAll(`a[href]:not([${MARK}])`);
    for (const a of anchors) {
      let abs;
      try {
        abs = new URL(a.getAttribute('href'), location.href).href;
      } catch {
        continue;
      }
      a.setAttribute(MARK, '');
      if (!isVideoUrl(abs)) continue;

      // A <span role="button"> rather than a <button>: a <button> inside an <a> is invalid HTML.
      const btn = document.createElement('span');
      btn.setAttribute('role', 'button');
      btn.tabIndex = 0;
      btn.className = 'tbvlc-btn';
      btn.textContent = '▶ VLC';
      btn.title = 'Play in VLC';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        playInVlc(abs);
      });
      btn.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        playInVlc(abs);
      });
      // Inside the tile (the anchor is the grid item), so it sits below the file name.
      a.appendChild(btn);
    }
  }

  addButtons(document);

  // Re-scan if the listing is rendered or updated client-side.
  let pending = false;
  new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      addButtons(document);
    });
  }).observe(document.body, { childList: true, subtree: true });

  // ---------- menu ----------
  GM_registerMenuCommand('Play current page URL in VLC', () => playInVlc(location.href));

  GM_registerMenuCommand('Add / update TorBox account', () => {
    const user = (prompt('TorBox account email:') || '').trim();
    if (!user) return;
    const pass = prompt('Password for ' + user + ':');
    if (!pass) return;
    const list = getAccounts().filter((a) => a.user !== user);
    list.push({ user, pass });
    setAccounts(list);
    toast('Saved account ' + user + ' (' + list.length + ' saved)');
  });

  GM_registerMenuCommand('Remove TorBox account', () => {
    const list = getAccounts();
    if (!list.length) return toast('No saved accounts');
    const menu = list.map((a, i) => `${i + 1}. ${a.user}`).join('\n');
    const n = parseInt(prompt('Remove which account?\n' + menu) || '', 10);
    if (!(n >= 1 && n <= list.length)) return;
    const [removed] = list.splice(n - 1, 1);
    setAccounts(list);
    toast('Removed ' + removed.user);
  });

  GM_registerMenuCommand('List TorBox accounts', () => {
    const list = getAccounts();
    toast(list.length ? 'Saved: ' + list.map((a) => a.user).join(', ') : 'No saved accounts');
  });
})();
