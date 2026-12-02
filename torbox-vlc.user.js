// ==UserScript==
// @name         TorBox WebDAV → Play in VLC
// @namespace    https://webdav.torbox.app/
// @version      1.1.0
// @updateURL    https://raw.githubusercontent.com/ArghyaMitra41/torbox-vlc/main/torbox-vlc.user.js
// @downloadURL  https://raw.githubusercontent.com/ArghyaMitra41/torbox-vlc/main/torbox-vlc.user.js
// @description  Adds a "▶ VLC" button under each video file on TorBox WebDAV. Copies the stream URL and runs the "Open Stream in VLC" macOS Shortcut.
// @match        https://webdav.torbox.app/*
// @grant        GM_setClipboard
// @grant        GM_registerMenuCommand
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

  function playInVlc(url) {
    GM_setClipboard(url, 'text');
    toast('Sent to VLC: ' + fileName(url));
    // Give the clipboard write a moment, then trigger the Shortcut.
    setTimeout(() => {
      location.href = 'shortcuts://run-shortcut?name=' + encodeURIComponent(SHORTCUT_NAME);
    }, 150);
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
})();
