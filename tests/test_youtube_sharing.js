// test_youtube_sharing.js - Focused offline regressions for SHARE-04 (YouTube Shorts sharing)
'use strict';

const REPO_ROOT = require('node:path').resolve(__dirname, '..');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
require('../lib/folder_path.js');

let passedTests = 0;
let failedTests = 0;

function assert(condition, message) {
  if (condition) {
    passedTests++;
    console.log(`  ✓ ${message}`);
  } else {
    failedTests++;
    console.error(`  ✗ FAIL: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
}

// Lightweight DOM mock for testing content scripts and popup UI
class TestDomElement {
  constructor(tagName, attributes = {}) {
    this.tagName = tagName.toUpperCase();
    this.attributes = Object.assign({}, attributes);
    this.children = [];
    this.parentElement = null;
    this.listeners = {};
    this.dataset = {};
    this.style = {};
    this.className = attributes.class || '';
    this.classList = {
      _classes: new Set(this.className ? this.className.split(/\s+/).filter(Boolean) : []),
      add: (...cls) => {
        cls.forEach(c => this.classList._classes.add(c));
        this.className = Array.from(this.classList._classes).join(' ');
      },
      remove: (...cls) => {
        cls.forEach(c => this.classList._classes.delete(c));
        this.className = Array.from(this.classList._classes).join(' ');
      },
      contains: (c) => this.classList._classes.has(c)
    };
    this._innerHTML = '';
    this.value = attributes.value || '';
    this._isConnected = true;
  }

  get innerHTML() { return this._innerHTML; }
  set innerHTML(val) { this._innerHTML = val; }

  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k === 'class') {
      this.className = String(v);
      this.classList._classes = new Set(this.className.split(/\s+/).filter(Boolean));
    }
    if (k === 'title') this.title = String(v);
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, g) => g.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }

  getAttribute(k) { return this.attributes[k] || null; }
  hasAttribute(k) { return k in this.attributes; }
  removeAttribute(k) {
    delete this.attributes[k];
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, g) => g.toUpperCase());
      delete this.dataset[camel];
    }
  }

  appendChild(child) {
    child.parentElement = this;
    delete child._isConnected;
    this.children.push(child);
    return child;
  }

  insertBefore(newChild, refChild) {
    newChild.parentElement = this;
    delete newChild._isConnected;
    if (!refChild) {
      this.children.push(newChild);
      return newChild;
    }
    const idx = this.children.indexOf(refChild);
    if (idx !== -1) {
      this.children.splice(idx, 0, newChild);
    } else {
      this.children.push(newChild);
    }
    return newChild;
  }

  get nextSibling() {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    if (idx !== -1 && idx + 1 < this.parentElement.children.length) {
      return this.parentElement.children[idx + 1];
    }
    return null;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentElement = null;
      child._isConnected = false;
    }
    return child;
  }

  get isConnected() {
    if (this._isConnected !== undefined) return this._isConnected;
    let cur = this;
    while (cur.parentElement) cur = cur.parentElement;
    return cur._isConnected !== undefined ? cur._isConnected : true;
  }

  set isConnected(val) {
    this._isConnected = Boolean(val);
  }

  addEventListener(event, handler) {
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event].push(handler);
  }

  dispatchEvent(evt) {
    const type = evt && evt.type;
    if (type && this.listeners[type]) {
      for (const fn of this.listeners[type]) {
        fn(evt);
      }
    }
  }

  click() {
    if (this.listeners['click']) {
      for (const fn of this.listeners['click']) {
        fn({
          preventDefault() {},
          stopPropagation() {},
          stopImmediatePropagation() {}
        });
      }
    }
  }

  focus() {}
  select() {}

  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  closest(sel) {
    let cur = this;
    while (cur) {
      if (cur.matches && cur.matches(sel)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  matches(sel) {
    if (!sel) return false;
    if (sel.includes(',')) {
      return sel.split(',').map(s => s.trim()).some(s => this.matches(s));
    }
    if (sel.startsWith('.')) {
      return this.classList.contains(sel.slice(1)) || (this.className || '').includes(sel.slice(1));
    }
    if (sel.startsWith('#')) {
      return this.getAttribute('id') === sel.slice(1);
    }
    const tagAttrMatch = sel.match(/^([a-zA-Z0-9_-]+)?\[([a-zA-Z0-9_-]+)(?:([*~|^$]?=)["']?([^"'\]]*)["']?(?:\s+i)?)?\]$/);
    if (tagAttrMatch) {
      const [, tag, attrName, op, attrVal] = tagAttrMatch;
      if (tag && this.tagName.toLowerCase() !== tag.toLowerCase()) return false;
      if (!attrVal) return this.hasAttribute(attrName);
      const actualVal = this.getAttribute(attrName) || '';
      if (op === '*=') return actualVal.toLowerCase().includes(attrVal.toLowerCase());
      if (op === '^=') return actualVal.startsWith(attrVal);
      if (op === '$=') return actualVal.endsWith(attrVal);
      return actualVal === attrVal;
    }
    if (/^[a-zA-Z0-9_-]+$/.test(sel)) return this.tagName.toLowerCase() === sel.toLowerCase();
    return false;
  }

  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }

  querySelectorAll(sel) {
    const res = [];
    const parts = sel.split(',').map(s => s.trim());
    function walk(node) {
      for (const ch of node.children) {
        if (parts.some(s => ch.matches(s))) {
          res.push(ch);
        }
        walk(ch);
      }
    }
    walk(this);
    return res;
  }
}

async function runYouTubeSharingTests() {
  console.log('=== MediaLatch: YouTube Shorts Sharing Regressions (SHARE-04) ===\n');

  // Test 1: Manifest Registration
  console.log('--- Suite 1: Manifest.json Registration and Permissions ---');
  {
    const manifestPath = path.resolve(REPO_ROOT, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    const ytScript = manifest.content_scripts.find(cs => cs.js && cs.js.includes('content/content_youtube.js'));
    assert(Boolean(ytScript), 'Manifest: content/content_youtube.js is registered in content_scripts');
    assert(
      ytScript.matches.some(m => m.includes('youtube.com')),
      'Manifest: YouTube pattern matches youtube.com'
    );
    assert(ytScript.run_at === 'document_start', 'Manifest: content/content_youtube.js runs at document_start');
    assert(
      !manifest.permissions.includes('tabs') && !manifest.permissions.includes('cookies'),
      'Manifest: No excessive or new permissions added'
    );
  }

  // Load content/content_youtube.js in sandboxed VM
  const ytPath = path.resolve(REPO_ROOT, 'content/content_youtube.js');
  const ytCode = require('./helpers/content.cjs').source('content_youtube.js');

  let clipboardText = '';
  let fallbackCopiedText = '';
  let execCommandShouldFail = false;
  const mockStorageListeners = [];
  const mockLocalStorage = {};

  const mockChrome = {
    runtime: { lastError: null },
    storage: {
      local: {
        get(defaults, cb) {
          const res = Object.assign({}, defaults, mockLocalStorage);
          if (typeof cb === 'function') cb(res);
          return Promise.resolve(res);
        },
        set(items, cb) {
          Object.assign(mockLocalStorage, items);
          if (typeof cb === 'function') cb();
          return Promise.resolve();
        }
      },
      onChanged: {
        addListener(cb) { mockStorageListeners.push(cb); }
      }
    }
  };

  const mockDoc = {
    createElement(tag) { return new TestDomElement(tag); },
    getElementById() { return null; },
    head: new TestDomElement('head'),
    body: new TestDomElement('body'),
    documentElement: new TestDomElement('html'),
    readyState: 'complete',
    addEventListener() {},
    querySelectorAll(sel) { return this.body.querySelectorAll(sel); },
    execCommand(cmd) {
      if (execCommandShouldFail) return false;
      if (cmd === 'copy') {
        const ta = mockDoc.body.children[mockDoc.body.children.length - 1];
        if (ta) {
          let interceptedText = null;
          const copyEvt = {
            type: 'copy',
            isTrusted: true,
            clipboardData: {
              setData(format, data) {
                if (format === 'text/plain') interceptedText = data;
              }
            },
            preventDefault() {},
            stopPropagation() {},
            stopImmediatePropagation() {}
          };
          if (typeof ta.dispatchEvent === 'function') {
            ta.dispatchEvent(copyEvt);
          }
          fallbackCopiedText = interceptedText !== null ? interceptedText : (ta.value || '');
          return true;
        }
      }
      return false;
    }
  };

  const mockNavigator = {
    clipboard: {
      writeText: async (t) => { clipboardText = t; }
    }
  };

  const ytSandbox = {
    URL,
    chrome: mockChrome,
    window: {
      addEventListener() {},
      location: { href: 'https://www.youtube.com/shorts/dQw4w9WgXcQ' },
      navigator: mockNavigator
    },
    document: mockDoc,
    navigator: mockNavigator,
    console,
    setTimeout,
    clearTimeout
  };

  vm.createContext(ytSandbox);
  vm.runInContext(ytCode, ytSandbox);

  assert(ytSandbox.__getCachedYtShareHost() === 'koutube.com' && ytSandbox.__formatYouTubeShareUrl('dQw4w9WgXcQ') === 'https://koutube.com/shorts/dQw4w9WgXcQ', 'Missing preference uses Koutube in the production copy formatter');
  mockStorageListeners.forEach(cb => cb({ youtubeShareHost: { newValue: 'youtube.com' } }, 'local'));
  assert(ytSandbox.__getCachedYtShareHost() === 'youtube.com', 'Explicit original preference remains supported');

  // Test 2: Video ID Validation
  console.log('\n--- Suite 2: Video ID Validation ---');
  {
    const isValid = ytSandbox.__isValidYouTubeVideoId;
    assert(isValid('dQw4w9WgXcQ') === true, 'Standard 11-char alphanumeric ID is valid');
    assert(isValid('a-b_c123456') === true, '11-char ID with hyphen and underscore is valid');
    assert(isValid('12345678901') === true, '11-char purely numeric ID is valid');
    assert(isValid('shortId') === false, 'Too short ID (< 11 chars) is rejected');
    assert(isValid('wayTooLongId123') === false, 'Too long ID (> 11 chars) is rejected');
    assert(isValid('inv@lid_id1') === false, 'Special character @ is rejected');
    assert(isValid('inv/lid_id1') === false, 'Slash in ID is rejected');
    assert(isValid('') === false, 'Empty string is rejected');
    assert(isValid(null) === false, 'Null is rejected');
    assert(isValid(undefined) === false, 'Undefined is rejected');
  }

  // Test 3: URL Parsing & Strict Host Boundaries
  console.log('\n--- Suite 3: URL Parsing and Approved Host Boundaries ---');
  {
    const parse = ytSandbox.__parseYouTubeShortsUrl;

    // Approved YouTube hosts
    assert(parse('https://www.youtube.com/shorts/dQw4w9WgXcQ') === 'dQw4w9WgXcQ', 'Parses www.youtube.com/shorts/{id}');
    assert(parse('https://youtube.com/shorts/dQw4w9WgXcQ') === 'dQw4w9WgXcQ', 'Parses youtube.com/shorts/{id}');
    assert(parse('https://m.youtube.com/shorts/dQw4w9WgXcQ') === 'dQw4w9WgXcQ', 'Parses m.youtube.com/shorts/{id}');

    // Query parameters stripped
    assert(
      parse('https://www.youtube.com/shorts/dQw4w9WgXcQ?si=tracking123&feature=share&utm_source=test') === 'dQw4w9WgXcQ',
      'Strips tracking parameters and queries'
    );

    // Lookalike and foreign hosts rejected
    assert(parse('https://notyoutube.com/shorts/dQw4w9WgXcQ') === null, 'Rejects lookalike notyoutube.com');
    assert(parse('https://youtube.com.attacker.com/shorts/dQw4w9WgXcQ') === null, 'Rejects subdomain hijacking youtube.com.attacker.com');
    assert(parse('https://evil-youtube.com/shorts/dQw4w9WgXcQ') === null, 'Rejects evil-youtube.com');
    assert(parse('https://google.com/shorts/dQw4w9WgXcQ') === null, 'Rejects foreign host google.com');
    assert(parse('javascript:alert(1)') === null, 'Rejects javascript: scheme');
    assert(parse('file:///C:/video.mp4') === null, 'Rejects file:/// scheme');

    // Invalid ID in path
    assert(parse('https://www.youtube.com/shorts/short') === null, 'Rejects URL with invalid short ID');
    assert(parse('https://www.youtube.com/shorts/invalid_characters!') === null, 'Rejects URL with invalid characters');
  }

  // Test 4: Ordinary watch URLs rejected as Shorts evidence
  console.log('\n--- Suite 4: Ordinary Watch URLs Not Incorrectly Treated as Shorts ---');
  {
    const parse = ytSandbox.__parseYouTubeShortsUrl;
    assert(
      parse('https://www.youtube.com/watch?v=dQw4w9WgXcQ') === null,
      'Ordinary watch URL is NOT treated as a Short'
    );
    assert(
      parse('https://youtu.be/dQw4w9WgXcQ') === null,
      'Standard youtu.be URL is NOT treated as a Short without explicit shorts path'
    );
    assert(
      parse('https://www.youtube.com/@OfficialChannel') === null,
      'Channel URL is rejected'
    );
    assert(
      parse('https://www.youtube.com/playlist?list=PL1234567890') === null,
      'Playlist URL is rejected'
    );
  }

  // Test 5: Target Share URL Formatting Across Allowed Providers
  console.log('\n--- Suite 5: Share URL Formatting Across Providers ---');
  {
    const fmt = ytSandbox.__formatYouTubeShareUrl;

    const def = fmt('dQw4w9WgXcQ', 'youtube.com');
    assert(def === 'https://youtube.com/shorts/dQw4w9WgXcQ', 'Formats original YouTube default share URL');

    const fx = fmt('dQw4w9WgXcQ', 'yfxtube.com');
    assert(fx === 'https://yfxtube.com/shorts/dQw4w9WgXcQ', 'Formats FxYouTube share URL');

    const kout = fmt('dQw4w9WgXcQ', 'koutube.com');
    assert(kout === 'https://koutube.com/shorts/dQw4w9WgXcQ', 'Formats Koutube share URL');

    const disallowed = fmt('dQw4w9WgXcQ', 'attacker.com');
    assert(disallowed === 'https://koutube.com/shorts/dQw4w9WgXcQ', 'Disallowed host safely reverts to Koutube preview default');

    const invalidId = fmt('short', 'yfxtube.com');
    assert(invalidId === null, 'Formatting with invalid ID returns null');
  }

  // Test 6: Extraction from DOM & Per-Item Ownership Isolation
  console.log('\n--- Suite 6: DOM Extraction and Per-Item Ownership ---');
  {
    const extract = ytSandbox.__extractShortVideoId;

    // Renderer 1 with inner short link
    const renderer1 = new TestDomElement('ytd-reel-video-renderer');
    const link1 = new TestDomElement('a', { href: '/shorts/VIDEO_ID_11' });
    renderer1.appendChild(link1);

    // Renderer 2 with inner short link
    const renderer2 = new TestDomElement('ytd-reel-video-renderer');
    const link2 = new TestDomElement('a', { href: 'https://www.youtube.com/shorts/VIDEO_ID_22?feature=share' });
    renderer2.appendChild(link2);

    const id1 = extract(renderer1);
    const id2 = extract(renderer2);

    assert(id1 === 'VIDEO_ID_11', 'Extracts correct video ID from renderer 1');
    assert(id2 === 'VIDEO_ID_22', 'Extracts correct video ID from renderer 2');
    assert(id1 !== id2, 'Per-item isolation: renderer 1 and 2 do not cross-contaminate');
  }

  // Test 7: Active Renderer vs Inactive Neighbor Renderer
  console.log('\n--- Suite 7: Active Short vs Inactive Neighbor Page URL Policy ---');
  {
    const extract = ytSandbox.__extractShortVideoId;
    const pageHref = 'https://www.youtube.com/shorts/ACTIVE_VID1';

    // Active renderer without inner link (e.g. initial view before DOM loads metadata)
    const activeRenderer = new TestDomElement('ytd-reel-video-renderer', { 'is-active': '' });
    const activeId = extract(activeRenderer, pageHref);
    assert(activeId === 'ACTIVE_VID1', 'Active renderer with is-active uses page URL');

    // Inactive preloaded neighbor renderer without inner link
    const inactiveRenderer = new TestDomElement('ytd-reel-video-renderer', { 'aria-hidden': 'true' });
    const inactiveId = extract(inactiveRenderer, pageHref);
    assert(inactiveId === null, 'Inactive preloaded neighbor does NOT borrow page URL (fail closed)');
  }

  // Test 8: Ambiguous Ownership Rejection (Conflicting IDs)
  console.log('\n--- Suite 8: Ambiguous Ownership Rejection ---');
  {
    const extract = ytSandbox.__extractShortVideoId;

    // Container with 2 conflicting video links
    const ambiguousRenderer = new TestDomElement('ytd-reel-video-renderer');
    ambiguousRenderer.appendChild(new TestDomElement('a', { href: '/shorts/CONFLICT_ID1' }));
    ambiguousRenderer.appendChild(new TestDomElement('a', { href: '/shorts/CONFLICT_ID2' }));

    const ambId = extract(ambiguousRenderer);
    assert(ambId === null, 'Conflicting video IDs in same container returns null (fail closed)');
  }

  // Test 9: Injection, Duplicate Prevention, and Native Control Preservation
  console.log('\n--- Suite 9: Button Injection and Native Controls Preservation ---');
  {
    const renderer = new TestDomElement('ytd-reel-video-renderer');
    const actions = new TestDomElement('div', { id: 'actions' });
    renderer.appendChild(actions);

    const likeBtn = new TestDomElement('button', { id: 'like-button' });
    actions.appendChild(likeBtn);

    const shareBtn = new TestDomElement('button', { id: 'share-button' });
    actions.appendChild(shareBtn);

    const inj1 = ytSandbox.__injectCopyButtonToYouTubeShort(renderer);
    assert(inj1 === true, 'Copy button successfully injected into actions container');

    const inj2 = ytSandbox.__injectCopyButtonToYouTubeShort(renderer);
    assert(inj2 === false, 'Duplicate injection prevented on second scan');

    // Verify native buttons are intact
    assert(actions.children.includes(likeBtn), 'Native like button is preserved');
    assert(actions.children.includes(shareBtn), 'Native share button is preserved');

    const copyWrap = actions.querySelector('.image-saver-yt-copy-wrap');
    assert(Boolean(copyWrap), 'Copy button wrapper has correct CSS class');
    assert(copyWrap.getAttribute('role') === 'button', 'Button has role="button"');
    assert(copyWrap.getAttribute('tabindex') === '0', 'Button has tabindex="0"');
    assert(copyWrap.getAttribute('aria-label') === 'Copy Short link', 'Button has accessible aria-label');
  }

  // Test 10: Dynamic Re-Resolution at Click Time (Recycled Nodes)
  console.log('\n--- Suite 10: Recycled Nodes and Stale Closure Prevention ---');
  {
    const renderer = new TestDomElement('ytd-reel-video-renderer');
    const actions = new TestDomElement('div', { id: 'actions' });
    renderer.appendChild(actions);
    const link = new TestDomElement('a', { href: '/shorts/INITIAL_ID1' });
    renderer.appendChild(link);

    ytSandbox.__injectCopyButtonToYouTubeShort(renderer);
    const copyWrap = actions.querySelector('.image-saver-yt-copy-wrap');

    ytSandbox.__setCachedYtShareHost('youtube.com');
    clipboardText = '';
    copyWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(clipboardText === 'https://youtube.com/shorts/INITIAL_ID1', 'Copies initial video ID');

    // Simulate SPA node recycling: link changes to new video
    link.setAttribute('href', '/shorts/UPDATED_ID2');
    clipboardText = '';
    copyWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(clipboardText === 'https://youtube.com/shorts/UPDATED_ID2', 'Re-resolves dynamically at click time (no stale closure ID)');
  }

  // Test 11: Dynamic Storage Updates
  console.log('\n--- Suite 11: Dynamic Storage Updates ---');
  {
    const renderer = new TestDomElement('ytd-reel-video-renderer');
    const actions = new TestDomElement('div', { id: 'actions' });
    renderer.appendChild(actions);
    renderer.appendChild(new TestDomElement('a', { href: '/shorts/SYNC_TEST_1' }));

    ytSandbox.__injectCopyButtonToYouTubeShort(renderer);
    const copyWrap = actions.querySelector('.image-saver-yt-copy-wrap');

    // Switch to FxYouTube
    mockStorageListeners.forEach(cb => cb({ youtubeShareHost: { newValue: 'yfxtube.com' } }, 'local'));
    clipboardText = '';
    copyWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(clipboardText === 'https://yfxtube.com/shorts/SYNC_TEST_1', 'Dynamically updates to yfxtube.com on storage change');

    // Switch to Koutube
    mockStorageListeners.forEach(cb => cb({ youtubeShareHost: { newValue: 'koutube.com' } }, 'local'));
    clipboardText = '';
    copyWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(clipboardText === 'https://koutube.com/shorts/SYNC_TEST_1', 'Dynamically updates to koutube.com on storage change');

    // Malicious host rejected, resets to the preview default.
    mockStorageListeners.forEach(cb => cb({ youtubeShareHost: { newValue: 'malicious.com' } }, 'local'));
    clipboardText = '';
    copyWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(clipboardText === 'https://koutube.com/shorts/SYNC_TEST_1', 'Disallowed host resets to Koutube default');

    // Switch back to original youtube.com
    mockStorageListeners.forEach(cb => cb({ youtubeShareHost: { newValue: 'youtube.com' } }, 'local'));
    clipboardText = '';
    copyWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(clipboardText === 'https://youtube.com/shorts/SYNC_TEST_1', 'Dynamically switches back to youtube.com');
  }

  // Test 12: Clipboard Fallback & Failure Handling
  console.log('\n--- Suite 12: Clipboard Delivery and Fallback Handling ---');
  {
    const renderer = new TestDomElement('ytd-reel-video-renderer');
    const actions = new TestDomElement('div', { id: 'actions' });
    renderer.appendChild(actions);
    renderer.appendChild(new TestDomElement('a', { href: '/shorts/CLIP_TEST_1' }));

    ytSandbox.__injectCopyButtonToYouTubeShort(renderer);
    const copyWrap = actions.querySelector('.image-saver-yt-copy-wrap');

    // Case A: Successful writeText
    clipboardText = '';
    copyWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(copyWrap.classList.contains('is-success'), 'Applies is-success on successful copy');
    assert(copyWrap.getAttribute('title') === '✓ Ссылка скопирована!', 'Sets success title');

    // Case B: Fallback via shielded execCommand
    const origWriteText = ytSandbox.navigator.clipboard.writeText;
    ytSandbox.navigator.clipboard.writeText = async () => { throw new Error('writeText denied'); };
    fallbackCopiedText = '';
    copyWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(
      fallbackCopiedText === 'https://youtube.com/shorts/CLIP_TEST_1',
      'Shielded execCommand copy succeeds when writeText fails'
    );
    assert(copyWrap.classList.contains('is-success'), 'Applies is-success on fallback copy');

    // Case C: Complete clipboard failure
    execCommandShouldFail = true;
    copyWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(copyWrap.classList.contains('is-error'), 'Applies is-error when all copy mechanisms fail');

    // Restore
    ytSandbox.navigator.clipboard.writeText = origWriteText;
    execCommandShouldFail = false;
  }

  // Test 13: Keyboard Accessibility
  console.log('\n--- Suite 13: Keyboard Activation ---');
  {
    const renderer = new TestDomElement('ytd-reel-video-renderer');
    const actions = new TestDomElement('div', { id: 'actions' });
    renderer.appendChild(actions);
    renderer.appendChild(new TestDomElement('a', { href: '/shorts/KEYBOARD_ID' }));

    ytSandbox.__injectCopyButtonToYouTubeShort(renderer);
    const copyWrap = actions.querySelector('.image-saver-yt-copy-wrap');

    clipboardText = '';
    copyWrap.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {} });
    await new Promise(r => setTimeout(r, 10));
    assert(clipboardText === 'https://youtube.com/shorts/KEYBOARD_ID', 'Enter key triggers copy');

    clipboardText = '';
    copyWrap.dispatchEvent({ type: 'keydown', key: ' ', preventDefault() {} });
    await new Promise(r => setTimeout(r, 10));
    assert(clipboardText === 'https://youtube.com/shorts/KEYBOARD_ID', 'Space key triggers copy');
  }

  // Test 14: Settings panel and settings integration
  console.log('\n--- Suite 14: Popup Settings Integration ---');
  {
    const popupHtml = fs.readFileSync(path.resolve(REPO_ROOT, 'ui/src/components/app/settings-panels.tsx'), 'utf8');
    assert(popupHtml.includes('"youtubeShareHostSelect"'), 'settings panel contains youtubeShareHostSelect');
    assert(popupHtml.includes('["youtube.com",'), 'settings panel contains youtube.com option');
    assert(popupHtml.includes('["yfxtube.com",'), 'settings panel contains yfxtube.com option');
    assert(popupHtml.includes('["koutube.com",'), 'settings panel contains koutube.com option');

    // Check preservation of other settings
    assert(popupHtml.includes('"xShareHostSelect"'), 'Preserves xShareHostSelect in the settings panel');
    assert(popupHtml.includes('"igShareHostSelect"'), 'Preserves igShareHostSelect in the settings panel');
    assert(popupHtml.includes('"ttShareHostSelect"'), 'Preserves ttShareHostSelect in the settings panel');
    assert(popupHtml.includes('id="subfolderInput"'), 'Preserves subfolderInput in the settings panel');
    assert(popupHtml.includes('id="folderPreset"') && popupHtml.includes('aria-labelledby="folderPresetLabel folderPresetValue"'), 'Preserves the labelled folder preset selector in the settings panel');
  }

  // Test 15: Popup JS Logic & Storage Round-Trip
  console.log('\n--- Suite 15: Popup.js Logic and Storage Round-Trip ---');
  {
    // The page logic is the settings controller (ui/src/core/settings.js) behind the full page
    const settingsMod = await import(require('url').pathToFileURL(path.resolve(REPO_ROOT, 'ui/src/core/settings.js')).href);

    let storedSettings = {
      subfolder: 'MyFolder',
      folderOrganizationMode: 'by_site_and_type',
      askEveryTime: true,
      xShareHost: 'fixupx.com',
      igShareHost: 'oginstagram.com',
      ttShareHost: 'tnktok.com',
      youtubeShareHost: 'yfxtube.com'
    };

    const popupMockChrome = {
      storage: {
        local: {
          get(defaults) {
            return Promise.resolve(Object.assign({}, defaults, storedSettings));
          },
          set(items) {
            Object.assign(storedSettings, items);
            return Promise.resolve();
          }
        }
      }
    };

    const controller = settingsMod.createSettings({
      chrome: popupMockChrome,
      FolderPath: globalThis.ImageSaverFolderPath,
      setTimeout: () => 0,
      clearTimeout() {}
    });
    const quietLog = console.log;
    console.log = () => {};
    try { await controller.load(); } finally { console.log = quietLog; }
    const st = () => controller.store.getState();

    // Verify loaded values
    assert(st().youtubeShareHost === 'yfxtube.com', 'Loads saved youtubeShareHost value');
    assert(st().xShareHost === 'fixupx.com', 'Preserves xShareHost on load');
    assert(st().igShareHost === 'oginstagram.com', 'Preserves igShareHost on load');
    assert(st().ttShareHost === 'tnktok.com', 'Preserves ttShareHost on load');

    // Simulate user selecting koutube.com and clicking Save
    controller.setField('youtubeShareHost', 'koutube.com');
    console.log = () => {};
    try { await controller.save(); } finally { console.log = quietLog; }

    assert(storedSettings.youtubeShareHost === 'koutube.com', 'Saves updated youtubeShareHost to storage');
    assert(storedSettings.xShareHost === 'fixupx.com', 'Preserves xShareHost on save');
    assert(storedSettings.igShareHost === 'oginstagram.com', 'Preserves igShareHost on save');
    assert(storedSettings.ttShareHost === 'tnktok.com', 'Preserves ttShareHost on save');
    assert(storedSettings.subfolder === 'MyFolder', 'Preserves subfolder on save');
    assert(storedSettings.folderOrganizationMode === 'by_site_and_type', 'Preserves folderOrganizationMode on save');

    // Test invalid value sanitation
    controller.setField('youtubeShareHost', 'unauthorized-site.com');
    console.log = () => {};
    try { await controller.save(); } finally { console.log = quietLog; }
    assert(storedSettings.youtubeShareHost === 'koutube.com', 'Sanitizes invalid youtubeShareHost to Koutube default');
  }

  // Test 16: Deferred Scanning, Scheduling Paths, Throttling & Observer
  console.log('\n--- Suite 16: Deferred Scanning and Lifecycle Execution ---');
  {
    // Path A: requestAnimationFrame path
    let rAfScheduled = false;
    let rAfCallback = null;
    const rAfWin = {
      addEventListener() {},
      location: { href: 'https://www.youtube.com' },
      navigator: mockNavigator,
      requestAnimationFrame: (cb) => {
        rAfScheduled = true;
        rAfCallback = cb;
        return 1;
      }
    };
    const rAfDoc = {
      createElement(tag) { return new TestDomElement(tag); },
      getElementById() { return null; },
      head: new TestDomElement('head'),
      body: new TestDomElement('body'),
      documentElement: new TestDomElement('html'),
      readyState: 'complete',
      addEventListener() {},
      querySelectorAll(sel) { return this.body.querySelectorAll(sel); }
    };
    const rAfSandbox = {
      URL,
      chrome: mockChrome,
      window: rAfWin,
      document: rAfDoc,
      navigator: mockNavigator,
      requestAnimationFrame: rAfWin.requestAnimationFrame,
      console,
      setTimeout,
      clearTimeout
    };
    vm.createContext(rAfSandbox);
    vm.runInContext(ytCode, rAfSandbox);

    const rAfRenderer = new TestDomElement('ytd-reel-video-renderer');
    const rAfActions = new TestDomElement('div', { id: 'actions' });
    rAfRenderer.appendChild(rAfActions);
    rAfRenderer.appendChild(new TestDomElement('a', { href: '/shorts/RAF_SCAN_01' }));
    rAfDoc.body.appendChild(rAfRenderer);

    rAfSandbox.__requestThrottledScan();
    assert(rAfScheduled === true && typeof rAfCallback === 'function', 'Schedules scan via requestAnimationFrame when available');
    rAfCallback();
    const rAfBtn = rAfActions.querySelector('.image-saver-yt-copy-wrap');
    assert(rAfBtn !== null, 'Deferred scan via requestAnimationFrame injects button');

    // Path B: setTimeout path (when requestAnimationFrame is undefined)
    const newRendererB = new TestDomElement('ytd-reel-video-renderer');
    const actionsB = new TestDomElement('div', { id: 'actions' });
    newRendererB.appendChild(actionsB);
    newRendererB.appendChild(new TestDomElement('a', { href: '/shorts/DEFER_SCAN2' }));
    mockDoc.body.appendChild(newRendererB);

    ytSandbox.__requestThrottledScan();
    await new Promise(r => setTimeout(r, 70));
    const btnB = actionsB.querySelector('.image-saver-yt-copy-wrap');
    assert(btnB !== null, 'Deferred scan without arguments injects button via setTimeout path');

    // Throttling and duplicate prevention
    ytSandbox.__requestThrottledScan();
    ytSandbox.__requestThrottledScan();
    await new Promise(r => setTimeout(r, 70));
    const allBtns = actionsB.querySelectorAll('.image-saver-yt-copy-wrap');
    assert(allBtns.length === 1, 'Duplicate injection prevented on repeated deferred scans');

    // Lifecycle: Fresh sandbox with real MutationObserver and SPA navigation
    const windowListeners = {};
    const winEvents = {
      addEventListener(type, handler) {
        if (!windowListeners[type]) windowListeners[type] = [];
        windowListeners[type].push(handler);
      },
      location: { href: 'https://www.youtube.com' }
    };

    let observedTarget = null;
    let observerCallback = null;
    class MockMutationObserver {
      constructor(cb) { observerCallback = cb; }
      observe(target, opts) { observedTarget = target; }
      disconnect() {}
    }

    const lifecycleDoc = {
      createElement(tag) { return new TestDomElement(tag); },
      getElementById() { return null; },
      head: new TestDomElement('head'),
      body: new TestDomElement('body'),
      documentElement: new TestDomElement('html'),
      readyState: 'complete',
      addEventListener() {},
      querySelectorAll(sel) { return this.body.querySelectorAll(sel); }
    };

    const mockHistory = {
      pushState(state, title, url) {},
      replaceState(state, title, url) {}
    };

    const lifecycleSandbox = {
      URL,
      chrome: mockChrome,
      window: winEvents,
      history: mockHistory,
      document: lifecycleDoc,
      MutationObserver: MockMutationObserver,
      console,
      setTimeout,
      clearTimeout
    };

    vm.createContext(lifecycleSandbox);
    vm.runInContext(ytCode, lifecycleSandbox);

    assert(observedTarget === lifecycleDoc.body, 'MutationObserver observes document body on initialization');
    assert(typeof observerCallback === 'function', 'MutationObserver callback registered');
    assert(Array.isArray(windowListeners['yt-navigate-finish']), 'Registers yt-navigate-finish SPA listener');
    assert(Array.isArray(windowListeners['popstate']), 'Registers popstate SPA listener');

    // Add a new renderer to lifecycleDoc.body and trigger MutationObserver callback
    const obsRenderer = new TestDomElement('ytd-reel-video-renderer');
    const obsActions = new TestDomElement('div', { id: 'actions' });
    obsRenderer.appendChild(obsActions);
    obsRenderer.appendChild(new TestDomElement('a', { href: '/shorts/OBS_RENDER_1' }));
    lifecycleDoc.body.appendChild(obsRenderer);

    observerCallback([{ addedNodes: [obsRenderer], removedNodes: [] }]);
    await new Promise(r => setTimeout(r, 70));
    const obsBtn = obsActions.querySelector('.image-saver-yt-copy-wrap');
    assert(obsBtn !== null, 'MutationObserver callback triggers deferred scan and injects button');

    // Trigger SPA navigation via yt-navigate-finish
    const spaRenderer = new TestDomElement('ytd-reel-video-renderer');
    const spaActions = new TestDomElement('div', { id: 'actions' });
    spaRenderer.appendChild(spaActions);
    spaRenderer.appendChild(new TestDomElement('a', { href: '/shorts/SPA_RENDER_1' }));
    lifecycleDoc.body.appendChild(spaRenderer);

    windowListeners['yt-navigate-finish'].forEach(fn => fn());
    await new Promise(r => setTimeout(r, 70));
    const spaBtn = spaActions.querySelector('.image-saver-yt-copy-wrap');
    assert(spaBtn !== null, 'SPA navigation event (yt-navigate-finish) triggers deferred scan and injects button');

    // Trigger history.pushState
    const pushRenderer = new TestDomElement('ytd-reel-video-renderer');
    const pushActions = new TestDomElement('div', { id: 'actions' });
    pushRenderer.appendChild(pushActions);
    pushRenderer.appendChild(new TestDomElement('a', { href: '/shorts/PUSH_RENDER_1' }));
    lifecycleDoc.body.appendChild(pushRenderer);

    mockHistory.pushState(null, '', '/shorts/PUSH_RENDER_1');
    await new Promise(r => setTimeout(r, 70));
    const pushBtn = pushActions.querySelector('.image-saver-yt-copy-wrap');
    assert(pushBtn !== null, 'history.pushState triggers deferred scan and injects button');
  }

  // Test 17: Active Short Identity Conflict (SPA Race)
  console.log('\n--- Suite 17: Active Short Identity Conflict ---');
  {
    const activeRenderer = new TestDomElement('ytd-reel-video-renderer', { 'is-active': '' });
    const actions = new TestDomElement('div', { id: 'actions' });
    activeRenderer.appendChild(actions);
    const link = new TestDomElement('a', { href: '/shorts/INITIAL_ID1' });
    activeRenderer.appendChild(link);

    ytSandbox.__injectCopyButtonToYouTubeShort(activeRenderer);
    const copyWrap = actions.querySelector('.image-saver-yt-copy-wrap');

    // Case A: Conflicting transition - page URL updated to UPDATED_ID2 while DOM link is still INITIAL_ID1
    ytSandbox.window.location.href = 'https://www.youtube.com/shorts/UPDATED_ID2';
    clipboardText = '';
    copyWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(
      clipboardText === '' && copyWrap.classList.contains('is-error'),
      'Active Short with conflicting page URL and DOM link fails closed (no clipboard write)'
    );

    // Case B: Conflicting transition reverse - DOM link updated to UPDATED_ID2 while page URL is still INITIAL_ID1
    ytSandbox.window.location.href = 'https://www.youtube.com/shorts/INITIAL_ID1';
    link.setAttribute('href', '/shorts/UPDATED_ID2');
    clipboardText = '';
    copyWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(
      clipboardText === '' && copyWrap.classList.contains('is-error'),
      'Active Short with conflicting reverse evidence fails closed (no clipboard write)'
    );

    // Case C: Consistent active evidence - both agree on UPDATED_ID2
    ytSandbox.window.location.href = 'https://www.youtube.com/shorts/UPDATED_ID2';
    link.setAttribute('href', '/shorts/UPDATED_ID2');
    clipboardText = '';
    copyWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(
      clipboardText === 'https://youtube.com/shorts/UPDATED_ID2',
      'Active Short with consistent page URL and DOM link copies successfully'
    );

    // Case D: Stale attribute conflict on active container
    activeRenderer.setAttribute('data-video-id', 'STALE_ATTR1');
    clipboardText = '';
    copyWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(
      clipboardText === '' && copyWrap.classList.contains('is-error'),
      'Active Short with stale conflicting attribute fails closed'
    );
    activeRenderer.removeAttribute('data-video-id');

    // Case E: Inactive neighbor card with DOM link is NOT invalidated by active page URL
    const neighborRenderer = new TestDomElement('ytd-reel-video-renderer', { 'aria-hidden': 'true' });
    const neighborActions = new TestDomElement('div', { id: 'actions' });
    neighborRenderer.appendChild(neighborActions);
    neighborRenderer.appendChild(new TestDomElement('a', { href: '/shorts/NEIGHBOR_01' }));

    ytSandbox.__injectCopyButtonToYouTubeShort(neighborRenderer);
    const neighborWrap = neighborActions.querySelector('.image-saver-yt-copy-wrap');

    // Active page is still UPDATED_ID2
    clipboardText = '';
    neighborWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(
      clipboardText === 'https://youtube.com/shorts/NEIGHBOR_01',
      'Inactive neighbor card copies its own DOM link without being rejected by active page URL'
    );

    // Case F: Inactive neighbor card with NO DOM link does NOT borrow active page URL
    const emptyNeighbor = new TestDomElement('ytd-reel-video-renderer', { 'aria-hidden': 'true' });
    const emptyActions = new TestDomElement('div', { id: 'actions' });
    emptyNeighbor.appendChild(emptyActions);
    ytSandbox.__injectCopyButtonToYouTubeShort(emptyNeighbor);
    const emptyWrap = emptyActions.querySelector('.image-saver-yt-copy-wrap');

    clipboardText = '';
    emptyWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(
      clipboardText === '' && emptyWrap.classList.contains('is-error'),
      'Inactive neighbor card without DOM link fails closed without borrowing page URL'
    );

    // Case G: Ambiguous ownership in container with multiple conflicting links
    const ambRenderer = new TestDomElement('ytd-reel-video-renderer', { 'is-active': '' });
    const ambActions = new TestDomElement('div', { id: 'actions' });
    ambRenderer.appendChild(ambActions);
    ambRenderer.appendChild(new TestDomElement('a', { href: '/shorts/CONFLICT_A1' }));
    ambRenderer.appendChild(new TestDomElement('a', { href: '/shorts/CONFLICT_B2' }));
    ytSandbox.__injectCopyButtonToYouTubeShort(ambRenderer);
    const ambWrap = ambActions.querySelector('.image-saver-yt-copy-wrap');

    clipboardText = '';
    ambWrap.click();
    await new Promise(r => setTimeout(r, 10));
    assert(
      clipboardText === '' && ambWrap.classList.contains('is-error'),
      'Ambiguous container with conflicting links fails closed on click'
    );
  }

  // Test 18: Standalone Owner Layouts on Click
  console.log('\n--- Suite 18: Standalone Owner Layouts on Click ---');
  {
    // Layout A: Standard ytd-reel-video-renderer
    const standardReel = new TestDomElement('ytd-reel-video-renderer');
    const stdActions = new TestDomElement('div', { id: 'actions' });
    standardReel.appendChild(stdActions);
    standardReel.appendChild(new TestDomElement('a', { href: '/shorts/STD_REEL_01' }));
    mockDoc.body.appendChild(standardReel);
    ytSandbox.__scanAndInjectYouTubeCopyButtons(mockDoc.body);
    const stdBtn = stdActions.querySelector('.image-saver-yt-copy-wrap');
    assert(stdBtn !== null, 'Injected into ytd-reel-video-renderer actions');

    ytSandbox.window.location.href = 'https://www.youtube.com/shorts/STD_REEL_01';
    clipboardText = '';
    stdBtn.click();
    await new Promise(r => setTimeout(r, 10));
    assert(clipboardText === 'https://youtube.com/shorts/STD_REEL_01', 'Click on ytd-reel-video-renderer copies short link');

    // Layout B: #shorts-container
    const shortsContainer = new TestDomElement('div', { id: 'shorts-container' });
    const actionsA = new TestDomElement('div', { id: 'actions' });
    shortsContainer.appendChild(actionsA);
    shortsContainer.appendChild(new TestDomElement('a', { href: '/shorts/STANDALONE1' }));

    mockDoc.body.appendChild(shortsContainer);
    ytSandbox.__scanAndInjectYouTubeCopyButtons(mockDoc.body);

    const btnA = actionsA.querySelector('.image-saver-yt-copy-wrap');
    assert(btnA !== null, 'Injected into #shorts-container actions');

    ytSandbox.window.location.href = 'https://www.youtube.com/shorts/STANDALONE1';
    clipboardText = '';
    btnA.click();
    await new Promise(r => setTimeout(r, 10));
    assert(
      clipboardText === 'https://youtube.com/shorts/STANDALONE1',
      'Click on button in #shorts-container resolves owner and copies short link'
    );

    // Layout C: ytd-shorts
    const ytdShorts = new TestDomElement('ytd-shorts');
    const actionsB = new TestDomElement('div', { id: 'actions' });
    ytdShorts.appendChild(actionsB);
    ytdShorts.appendChild(new TestDomElement('a', { href: '/shorts/YTD_SHORTS1' }));

    mockDoc.body.appendChild(ytdShorts);
    ytSandbox.__scanAndInjectYouTubeCopyButtons(mockDoc.body);

    const btnB = actionsB.querySelector('.image-saver-yt-copy-wrap');
    assert(btnB !== null, 'Injected into ytd-shorts actions');

    ytSandbox.window.location.href = 'https://www.youtube.com/shorts/YTD_SHORTS1';
    clipboardText = '';
    btnB.click();
    await new Promise(r => setTimeout(r, 10));
    assert(
      clipboardText === 'https://youtube.com/shorts/YTD_SHORTS1',
      'Click on button in ytd-shorts resolves owner and copies short link'
    );

    // Layout D: ytd-reel-player-overlay-renderer
    const overlayRenderer = new TestDomElement('ytd-reel-player-overlay-renderer');
    const actionsC = new TestDomElement('div', { id: 'actions' });
    overlayRenderer.appendChild(actionsC);
    overlayRenderer.appendChild(new TestDomElement('a', { href: '/shorts/OVERLAY_VID' }));

    mockDoc.body.appendChild(overlayRenderer);
    ytSandbox.__scanAndInjectYouTubeCopyButtons(mockDoc.body);

    const btnC = actionsC.querySelector('.image-saver-yt-copy-wrap');
    assert(btnC !== null, 'Injected into ytd-reel-player-overlay-renderer actions');

    ytSandbox.window.location.href = 'https://www.youtube.com/shorts/OVERLAY_VID';
    clipboardText = '';
    btnC.click();
    await new Promise(r => setTimeout(r, 10));
    assert(
      clipboardText === 'https://youtube.com/shorts/OVERLAY_VID',
      'Click on button in ytd-reel-player-overlay-renderer resolves owner and copies short link'
    );

    // Layout E: Reparented button resolves dynamic new owner
    const newOwnerRenderer = new TestDomElement('ytd-reel-video-renderer');
    const newOwnerActions = new TestDomElement('div', { id: 'actions' });
    newOwnerRenderer.appendChild(newOwnerActions);
    newOwnerRenderer.appendChild(new TestDomElement('a', { href: '/shorts/REPARENT123' }));
    mockDoc.body.appendChild(newOwnerRenderer);

    // Move btnA into newOwnerActions
    actionsA.removeChild(btnA);
    newOwnerActions.appendChild(btnA);

    ytSandbox.window.location.href = 'https://www.youtube.com/shorts/REPARENT123';
    clipboardText = '';
    btnA.click();
    await new Promise(r => setTimeout(r, 10));
    assert(
      clipboardText === 'https://youtube.com/shorts/REPARENT123',
      'Reparented button dynamically resolves new enclosing owner'
    );

    // Layout F: Detached button rejected
    newOwnerActions.removeChild(btnA);
    btnA.isConnected = false;
    clipboardText = '';
    btnA.click();
    await new Promise(r => setTimeout(r, 10));
    assert(
      clipboardText === '' && btnA.classList.contains('is-error'),
      'Detached button rejects click without copying'
    );
  }

  // Test 19: Storage Change Listener Reset and Isolation
  console.log('\n--- Suite 19: Storage Change Listener Reset and Isolation ---');
  {
    // Set to koutube.com first
    mockStorageListeners.forEach(cb => cb({ youtubeShareHost: { newValue: 'koutube.com' } }, 'local'));
    assert(ytSandbox.__getCachedYtShareHost() === 'koutube.com', 'Cached host is koutube.com');

    // Deleted preference resets to the preview default.
    mockStorageListeners.forEach(cb => cb({ youtubeShareHost: { oldValue: 'koutube.com' } }, 'local'));
    assert(ytSandbox.__getCachedYtShareHost() === 'koutube.com', 'Deleted preference resets to Koutube default');

    // Re-set to yfxtube.com
    mockStorageListeners.forEach(cb => cb({ youtubeShareHost: { newValue: 'yfxtube.com' } }, 'local'));
    assert(ytSandbox.__getCachedYtShareHost() === 'yfxtube.com', 'Updated to yfxtube.com');

    // Invalid value resets to the preview default.
    mockStorageListeners.forEach(cb => cb({ youtubeShareHost: { newValue: 'malicious.com' } }, 'local'));
    assert(ytSandbox.__getCachedYtShareHost() === 'koutube.com', 'Invalid host resets to Koutube default');

    // Storage area isolation: sync change should be ignored
    mockStorageListeners.forEach(cb => cb({ youtubeShareHost: { newValue: 'koutube.com' } }, 'sync'));
    assert(ytSandbox.__getCachedYtShareHost() === 'koutube.com', 'Non-local (sync) storage change is ignored');

    // Subsequent valid update
    mockStorageListeners.forEach(cb => cb({ youtubeShareHost: { newValue: 'koutube.com' } }, 'local'));
    assert(ytSandbox.__getCachedYtShareHost() === 'koutube.com', 'Subsequent valid change updates correctly');
    mockStorageListeners.forEach(cb => cb({ youtubeShareHost: { newValue: 'youtube.com' } }, 'local'));
  }

  // Test 20: Modern Lit View-Model Action Rail Layout (reel-action-bar-view-model)
  console.log('\n--- Suite 20: Modern Lit View-Model Action Rail Layout ---');
  {
    // Exact DOM structure observed from live Chromium diagnostic:
    // targetTag: 'ytd-reel-video-renderer', id: 'reel-video-renderer', class: 'style-scope ytd-shorts'
    // Inside it: <div> -> <reel-action-bar-view-model>
    // Children: <like-button-view-model>, <dislike-button-view-model>, <div><share-button-view-model aria-label="Поделиться">
    // Notice: NO is-active attribute on ytd-reel-video-renderer!
    // Notice: NO #actions element!
    const reel = new TestDomElement('ytd-reel-video-renderer', {
      id: 'reel-video-renderer',
      class: 'style-scope ytd-shorts'
    });
    const innerWrapper = new TestDomElement('div');
    const actionBar = new TestDomElement('reel-action-bar-view-model');
    const likeVM = new TestDomElement('like-button-view-model');
    const dislikeVM = new TestDomElement('dislike-button-view-model');
    const shareWrap = new TestDomElement('div', { class: 'yt-spec-button-shape' });
    const shareVM = new TestDomElement('share-button-view-model', { 'aria-label': 'Поделиться' });
    shareWrap.appendChild(shareVM);

    actionBar.appendChild(likeVM);
    actionBar.appendChild(dislikeVM);
    actionBar.appendChild(shareWrap);
    innerWrapper.appendChild(actionBar);
    reel.appendChild(innerWrapper);

    const shortsLink = new TestDomElement('a', { href: '/shorts/OT5pzxRLYwk' });
    reel.appendChild(shortsLink);

    mockDoc.body.appendChild(reel);

    // 1. findShortActionsContainer must discover reel-action-bar-view-model
    const foundContainer = ytSandbox.__findShortActionsContainer(reel);
    assert(
      foundContainer === actionBar,
      'Discovers reel-action-bar-view-model when #actions is absent'
    );

    // 2. injectCopyButtonToYouTubeShort injects button inside reel-action-bar-view-model
    const injected = ytSandbox.__injectCopyButtonToYouTubeShort(reel);
    assert(injected === true, 'Successfully injects copy button into reel-action-bar-view-model');

    const copyBtn = actionBar.querySelector('.image-saver-yt-copy-wrap');
    assert(copyBtn !== null, 'Copy button wrapper exists inside reel-action-bar-view-model');

    // 3. Button placed directly after share button top-level container in action bar
    assert(
      shareWrap.nextSibling === copyBtn,
      'Button is placed directly after share item in action bar'
    );

    // 4. Click resolves video ID from reel and copies target URL
    ytSandbox.window.location.href = 'https://www.youtube.com/shorts/OT5pzxRLYwk';
    clipboardText = '';
    copyBtn.click();
    await new Promise(r => setTimeout(r, 10));
    assert(
      clipboardText === 'https://youtube.com/shorts/OT5pzxRLYwk',
      'Clicking copy button on modern Lit layout copies canonical Short link'
    );
    assert(
      copyBtn.classList.contains('is-success'),
      'Button receives is-success class after copy on modern Lit layout'
    );

    // 5. Cleanup
    mockDoc.body.removeChild(reel);
  }

  // Test 21: Pointer Gesture Shielding (Swipe / Reel Drag Isolation)
  console.log('\n--- Suite 21: Pointer Gesture Shielding (Swipe / Reel Drag Isolation) ---');
  {
    const reel = new TestDomElement('ytd-reel-video-renderer');
    const actions = new TestDomElement('div', { id: 'actions' });
    reel.appendChild(actions);
    mockDoc.body.appendChild(reel);

    ytSandbox.__injectCopyButtonToYouTubeShort(reel);
    const copyWrap = actions.querySelector('.image-saver-yt-copy-wrap');
    assert(Boolean(copyWrap), 'Copy button wrapper injected for pointer gesture test');

    let pointerdownStopped = false;
    copyWrap.dispatchEvent({
      type: 'pointerdown',
      stopPropagation: () => { pointerdownStopped = true; }
    });
    assert(pointerdownStopped, 'pointerdown on copy button stops propagation to shield reel drag');

    let mousedownStopped = false;
    copyWrap.dispatchEvent({
      type: 'mousedown',
      stopPropagation: () => { mousedownStopped = true; }
    });
    assert(mousedownStopped, 'mousedown on copy button stops propagation to shield reel drag');

    mockDoc.body.removeChild(reel);
  }

  // Test 22: Advanced Active Short Resolution (Single Reel & Playing Video Fallbacks)
  console.log('\n--- Suite 22: Advanced Active Short Resolution (Single Reel & Playing Video Fallbacks) ---');
  {
    const pageUrl = 'https://www.youtube.com/shorts/OT5pzxRLYwk';
    mockDoc.body.children = [];

    // Case A: Single reel on page is unconditionally active and borrows active page URL when DOM link is missing
    const singleReel = new TestDomElement('ytd-reel-video-renderer');
    mockDoc.body.appendChild(singleReel);
    assert(
      ytSandbox.__extractShortVideoId(singleReel, pageUrl) === 'OT5pzxRLYwk',
      'Single reel-video-renderer on document is active and resolves ID from active page URL'
    );

    // When a second reel exists, neither is unconditionally active without markers (cannot borrow page URL)
    const secondReel = new TestDomElement('ytd-reel-video-renderer');
    mockDoc.body.appendChild(secondReel);
    assert(
      ytSandbox.__extractShortVideoId(singleReel, pageUrl) === null,
      'First reel is no longer active when multiple reels exist (fails closed without DOM link)'
    );
    assert(
      ytSandbox.__extractShortVideoId(secondReel, pageUrl) === null,
      'Second reel without active markers is not active (fails closed without DOM link)'
    );

    // Case B: Actively playing HTML5 video inside container marks it as active
    const videoActive = new TestDomElement('video');
    videoActive.paused = false;
    videoActive.ended = false;
    secondReel.appendChild(videoActive);
    assert(
      ytSandbox.__extractShortVideoId(secondReel, pageUrl) === 'OT5pzxRLYwk',
      'Container with actively playing video (paused: false, ended: false) is active and resolves page ID'
    );

    // Video paused and ended is not active
    videoActive.paused = true;
    videoActive.ended = true;
    assert(
      ytSandbox.__extractShortVideoId(secondReel, pageUrl) === null,
      'Container with paused and ended video is not active'
    );

    // Video with currentTime > 0 and paused: false is active
    videoActive.paused = false;
    videoActive.ended = false;
    videoActive.currentTime = 5.2;
    assert(
      ytSandbox.__extractShortVideoId(secondReel, pageUrl) === 'OT5pzxRLYwk',
      'Container with video (currentTime > 0, paused: false) is active and resolves page ID'
    );

    mockDoc.body.removeChild(singleReel);
    mockDoc.body.removeChild(secondReel);
  }

  // Test 23: Localized Russian Aria-Label Action Rail Discovery
  console.log('\n--- Suite 23: Localized Russian Aria-Label Action Rail Discovery ---');
  {
    // Case A: Fallback to container of like button with Russian aria-label "Мне нравится"
    const reelA = new TestDomElement('ytd-reel-video-renderer');
    const customBarA = new TestDomElement('div', { class: 'custom-action-cluster' });
    const likeBtnRu = new TestDomElement('button', { 'aria-label': 'Мне нравится' });
    customBarA.appendChild(likeBtnRu);
    reelA.appendChild(customBarA);

    const foundA = ytSandbox.__findShortActionsContainer(reelA);
    assert(
      foundA === customBarA,
      'Discovers action container via button with Russian aria-label "Мне нравится"'
    );

    // Case B: Fallback to container of share button with Russian aria-label "Поделиться"
    const reelB = new TestDomElement('ytd-reel-video-renderer');
    const customBarB = new TestDomElement('div', { class: 'custom-share-cluster' });
    const shareBtnRu = new TestDomElement('button', { 'aria-label': 'Поделиться' });
    customBarB.appendChild(shareBtnRu);
    reelB.appendChild(customBarB);

    const foundB = ytSandbox.__findShortActionsContainer(reelB);
    assert(
      foundB === customBarB,
      'Discovers action container via button with Russian aria-label "Поделиться"'
    );
  }

  // Test 24: Replaced Action Rails & Re-injection Continuity
  console.log('\n--- Suite 24: Replaced Action Rails & Re-injection Continuity ---');
  {
    const reel = new TestDomElement('ytd-reel-video-renderer');
    const actions = new TestDomElement('div', { id: 'actions' });
    reel.appendChild(actions);
    mockDoc.body.appendChild(reel);

    // Initial injection
    const firstInjected = ytSandbox.__injectCopyButtonToYouTubeShort(reel);
    assert(firstInjected === true, 'Initial button injection succeeds');
    assert(actions.children.length === 1, 'Actions has 1 injected button');

    // YouTube framework wipes and replaces action bar DOM
    actions.removeChild(actions.children[0]);
    assert(actions.children.length === 0, 'Actions cluster wiped by SPA rerender');
    assert(reel.getAttribute('data-image-saver-yt-btn') === 'true', 'Reel still retains data attribute marker');

    // Re-injection on scan must succeed despite existing reel attribute marker
    const secondInjected = ytSandbox.__injectCopyButtonToYouTubeShort(reel);
    assert(secondInjected === true, 'Re-injection succeeds after actions rail was wiped');
    assert(actions.children.length === 1, 'Actions cluster has newly injected button');

    // Duplicate injection prevented while button is present
    const dupInjected = ytSandbox.__injectCopyButtonToYouTubeShort(reel);
    assert(dupInjected === false, 'Duplicate injection prevented while button is connected');

    mockDoc.body.removeChild(reel);
  }

  // Test 25: Child Data-Attribute ID Resolution (data-context-item-id & video-id)
  console.log('\n--- Suite 25: Child Data-Attribute ID Resolution (data-context-item-id & video-id) ---');
  {
    // Container without <a> link but with child having data-context-item-id
    const reelA = new TestDomElement('ytd-reel-video-renderer');
    const childA = new TestDomElement('div', { 'data-context-item-id': 'ctx12345678' });
    reelA.appendChild(childA);
    const idA = ytSandbox.__extractShortVideoId(reelA, null);
    assert(idA === 'ctx12345678', 'Extracts valid 11-char ID from child data-context-item-id');

    // Container with child having video-id attribute
    const reelB = new TestDomElement('ytd-reel-video-renderer');
    const childB = new TestDomElement('span', { 'video-id': 'vidAttr1234' });
    reelB.appendChild(childB);
    const idB = ytSandbox.__extractShortVideoId(reelB, null);
    assert(idB === 'vidAttr1234', 'Extracts valid 11-char ID from child video-id attribute');

    // Container with invalid child attribute ID is rejected
    const reelC = new TestDomElement('ytd-reel-video-renderer');
    const childC = new TestDomElement('span', { 'video-id': 'invalid_id!' });
    reelC.appendChild(childC);
    const idC = ytSandbox.__extractShortVideoId(reelC, null);
    assert(idC === null, 'Rejects invalid syntax child video-id attribute (fail closed)');

    // Active container with child attribute conflicting with active page URL fails closed
    const reelD = new TestDomElement('ytd-reel-video-renderer', { 'is-active': 'true' });
    const childD = new TestDomElement('div', { 'data-context-item-id': 'ctx12345678' });
    reelD.appendChild(childD);
    const idD = ytSandbox.__extractShortVideoId(reelD, 'https://www.youtube.com/shorts/CONFLICT999');
    assert(idD === null, 'Active container with child attribute conflicting with page URL fails closed');
  }

  // ---- YOUTUBE-EMBED-05: the opened ordinary watch page (regular videos) next to the Shorts surface, one youtubeShareHost for both ----
  // The layout below is the structure read from the real watch page on 2026-10-20 (local-notes/checks/youtube-embed05/live-dom-evidence.md): ytd-watch-flexy[video-id] > ... >
  // ytd-watch-metadata[video-id] > #actions > #actions-inner > #menu > ytd-menu-renderer > #top-level-buttons-computed (like/dislike, the Share button host) and #flexible-item-buttons.
  const WID = 'qV0aezH6Aj8', WID2 = 'ESx_hy1n7HA';
  const watchUrl = (id, extra = '') => `https://www.youtube.com/watch?v=${id}${extra}`;
  const setHost = (host) => mockStorageListeners.forEach(cb => cb({ youtubeShareHost: { newValue: host }, youtubeWatchShareHost: { newValue: host } }, 'local'));
  function watchLayout({ id = WID, metaId = id, hidden = false, withRow = true, shareLabel = 'Поделиться', after = false } = {}) {
    const flexy = new TestDomElement('ytd-watch-flexy', id === null ? {} : { 'video-id': id });
    if (hidden) flexy.setAttribute('hidden', '');
    const meta = new TestDomElement('ytd-watch-metadata', metaId === null ? {} : { 'video-id': metaId });
    const actions = new TestDomElement('div', { id: 'actions' }), inner = new TestDomElement('div', { id: 'actions-inner' }), menu = new TestDomElement('div', { id: 'menu' });
    const renderer = new TestDomElement('ytd-menu-renderer'), row = new TestDomElement('div', { id: 'top-level-buttons-computed' });
    const segmented = new TestDomElement('segmented-like-dislike-button-view-model');
    const shareHost = new TestDomElement('yt-button-view-model'), shareVm = new TestDomElement('button-view-model');
    const shareButton = new TestDomElement('button', shareLabel ? { 'aria-label': shareLabel } : {});
    shareVm.appendChild(shareButton); shareHost.appendChild(shareVm);
    row.appendChild(segmented); row.appendChild(shareHost);
    const thanks = new TestDomElement('yt-button-view-model');
    if (after) row.appendChild(thanks);
    const flexible = new TestDomElement('div', { id: 'flexible-item-buttons' });
    const download = new TestDomElement('ytd-download-button-renderer'), save = new TestDomElement('yt-button-view-model');
    flexible.appendChild(download); flexible.appendChild(save);
    if (withRow) renderer.appendChild(row);
    renderer.appendChild(flexible); menu.appendChild(renderer); inner.appendChild(menu); actions.appendChild(inner); meta.appendChild(actions);
    const below = new TestDomElement('div', { id: 'below' }); below.appendChild(meta); flexy.appendChild(below);
    const description = new TestDomElement('a', { href: `/watch?v=${WID2}` }); meta.appendChild(description); // a linked video inside the metadata is NOT the owner
    return { flexy, meta, row, renderer, shareHost, shareButton, segmented, thanks, flexible, download, save, description, wrap: () => row.querySelector('.image-saver-yt-copy-wrap') };
  }
  const scanWatch = (...els) => { els.forEach(el => mockDoc.body.appendChild(el)); const n = ytSandbox.__scanAndInjectYouTubeCopyButtons(mockDoc.body); return n; };
  const clickCopy = async (wrap) => { clipboardText = ''; wrap.click(); await new Promise(r => setTimeout(r, 10)); return clipboardText; };
  const cleanBody = () => { mockDoc.body.children = []; };
  ytSandbox.window.navigator = mockNavigator;
  const net = { fetch: 0, open: 0, messages: 0 };
  ytSandbox.fetch = () => { net.fetch++; return Promise.reject(new Error('no network')); };
  ytSandbox.window.open = () => { net.open++; };
  mockChrome.runtime.sendMessage = () => { net.messages++; return Promise.resolve({}); };

  console.log('\n--- Suite W0: Real DOM (jsdom) - the observed watch page gets its control, end to end ---');
  {
    // The structure observed live on 2026-10-20, with real elements, real selectors and real events (the mock DOM above understands only simple selectors).
    const { JSDOM } = require('module').createRequire(path.join(REPO_ROOT, 'ui/package.json'))('jsdom');
    const html = (id, meta = id) => `<!doctype html><html dark><body><ytd-app><ytd-watch-flexy video-id="${id}"><div id="below"><ytd-watch-metadata video-id="${meta}"><div id="above-the-fold"><div id="top-row">
      <div id="actions" class="item"><div id="actions-inner"><div id="menu"><ytd-menu-renderer><div id="top-level-buttons-computed" class="top-level-buttons"><segmented-like-dislike-button-view-model></segmented-like-dislike-button-view-model>
      <yt-button-view-model id="share-host"><button-view-model><button aria-label="Поделиться">Поделиться</button></button-view-model></yt-button-view-model></div>
      <div id="flexible-item-buttons"><ytd-download-button-renderer></ytd-download-button-renderer><yt-button-view-model id="save-host"><button-view-model><button aria-label="Добавить в плейлист"></button></button-view-model></yt-button-view-model></div></ytd-menu-renderer></div></div></div>
      </div></div><a id="description-link" href="/watch?v=${WID2}">linked song</a></ytd-watch-metadata></div></ytd-watch-flexy><ytd-reel-video-renderer id="reel" is-active=""><div id="actions"></div><a href="/shorts/SHORT_ID_01"></a></ytd-reel-video-renderer></ytd-app></body></html>`;
    const boot = (id, host = 'youtube.com') => {
      const dom = new JSDOM(html(id), { url: watchUrl(id), runScripts: 'outside-only' }), w = dom.window, listeners = []; let copied = '';
      w.chrome = { runtime: { lastError: null }, storage: { local: { get(defaults, cb) { cb(Object.assign({}, defaults, { youtubeShareHost: host, youtubeWatchShareHost: host })); } }, onChanged: { addListener(cb) { listeners.push(cb); } } } };
      Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: async (t) => { copied = t; } }, configurable: true });
      w.eval(require('./helpers/content.cjs').source('content_youtube.js'));
      return { w, d: w.document, listeners, copied: () => copied, reset: () => { copied = ''; }, scan: () => w.__scanAndInjectYouTubeCopyButtons(w.document), host: (h) => listeners.forEach(cb => cb({ youtubeWatchShareHost: { newValue: h } }, 'local')) };
    };
    const P = boot(WID);
    P.scan();
    const row = P.d.getElementById('top-level-buttons-computed'), wraps = row.querySelectorAll('.image-saver-yt-copy-wrap');
    assert(wraps.length === 1, 'W0a: the ordinary watch action row gets one MediaLatch Copy control (before the change: none, only Shorts surfaces were scanned)');
    assert(wraps[0].previousElementSibling === P.d.getElementById('share-host') && wraps[0].parentElement === row && wraps[0].closest('ytd-watch-metadata') !== null && P.d.querySelectorAll('.image-saver-yt-copy-wrap').length === 2, 'W0b: directly after the native Share host inside the real action row (the other control is the reel\'s)');
    assert(P.d.getElementById('save-host') && P.d.querySelector('#flexible-item-buttons ytd-download-button-renderer') && row.querySelector('segmented-like-dislike-button-view-model') && P.d.querySelector('#share-host button[aria-label="Поделиться"]'), 'W0c: native Like, Share, Download and Save are untouched');
    // the reel's own control is a separate Shorts control: the description link of the video, the reel link and the metadata never influence the ordinary owner
    let down = 0, up = 0; P.d.addEventListener('keydown', () => down++); P.d.addEventListener('keyup', () => up++);
    P.w.document.querySelector('.image-saver-yt-copy-wrap').dispatchEvent(new P.w.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    P.w.document.querySelector('.image-saver-yt-copy-wrap').dispatchEvent(new P.w.KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 20));
    assert(P.copied() === `https://youtube.com/watch?v=${WID}` && down === 0 && up === 0, 'W0d: Space copies the ordinary link and neither key event reaches the page (its hotkeys would pause the video)');
    P.reset(); P.host('yfxtube.com'); wraps[0].click(); await new Promise(r => setTimeout(r, 20));
    assert(P.copied() === `https://yfxtube.com/watch?v=${WID}`, 'W0e: a saved provider change reaches the already present control');
    // SPA: the address moves to B while the row still belongs to A (observed live) -> nothing; once the row agrees -> B, same single control
    P.reset(); P.w.history.pushState({}, '', `/watch?v=${WID2}`); wraps[0].click(); await new Promise(r => setTimeout(r, 20));
    assert(P.copied() === '' && wraps[0].classList.contains('is-error'), 'W0f: address B with the row still on A copies nothing');
    P.d.querySelector('ytd-watch-flexy').setAttribute('video-id', WID2); P.d.querySelector('ytd-watch-metadata').setAttribute('video-id', WID2);
    wraps[0].classList.remove('is-error'); wraps[0].click(); await new Promise(r => setTimeout(r, 20));
    assert(P.copied() === `https://yfxtube.com/watch?v=${WID2}` && P.scan() === 0 && P.d.querySelectorAll('.image-saver-yt-copy-wrap').length === 2, 'W0g: after the row agrees the same control copies B, rescans add none (the second control belongs to the reel)');
    // an empty or padded ID attribute is a disagreement with the route, not an absent one (the mock DOM cannot tell them apart; this can)
    for (const bad of ['', ' ' + WID2 + ' ']) {
      P.reset(); P.d.querySelector('ytd-watch-flexy').setAttribute('video-id', bad); wraps[0].classList.remove('is-error'); wraps[0].click(); await new Promise(r => setTimeout(r, 20));
      assert(P.copied() === '' && wraps[0].classList.contains('is-error'), `W0g2: video-id="${bad}" fails closed`);
    }
    P.d.querySelector('ytd-watch-flexy').setAttribute('video-id', WID2);
    const reelWrap = P.d.querySelector('#reel .image-saver-yt-copy-wrap');
    assert(Boolean(reelWrap) && !reelWrap.classList.contains('is-watch'), 'W0h: the Shorts reel keeps its own control variant');
    // the same page after the 40px variant is drawn: its computed size comes from the production stylesheet
    const cs = P.w.getComputedStyle(wraps[0]);
    assert(cs.height === '40px' && cs.width === '40px', `W0i: the control has the native 40px height (computed ${cs.width} x ${cs.height})`);
    // Fallback must return focus before a physical keyup chooses its target.
    P.w.navigator.clipboard.writeText = async () => { throw new Error('denied'); };
    for (const outcome of ['success', 'failure', 'throw']) {
      P.d.execCommand = () => { if (outcome === 'throw') throw new Error('copy failed'); return outcome === 'success'; };
      wraps[0].focus(); up = 0;
      wraps[0].dispatchEvent(new P.w.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 20));
      assert(P.d.activeElement === wraps[0] && !P.d.querySelector('textarea'), `W0focus1 ${outcome}: fallback removes its temporary textarea and restores keyboard focus`);
      P.d.activeElement.dispatchEvent(new P.w.KeyboardEvent('keyup', { key: ' ', bubbles: true }));
      assert(up === 0, `W0focus2 ${outcome}: fallback Space keyup stays on the control and away from page hotkeys`);
    }
    const next = P.d.createElement('input'); P.d.body.appendChild(next);
    P.d.execCommand = () => { next.focus(); return true; };
    wraps[0].focus(); await P.w.MediaLatchCopyKit.copyText('safe text');
    assert(P.d.activeElement === next && !P.d.querySelector('textarea'), 'W0focus3: fallback cleanup preserves a newer external focus');

  }

  console.log('\n--- Suite P: Independent YouTube formats under one platform ---');
  {
    const make = (saved = {}, delayed = false) => {
      const listeners = [], reads = []; let writes = 0;
      const chrome = { runtime: { lastError: null }, storage: {
        local: { get(defaults, cb) { const answer = () => cb(Object.assign({}, defaults, saved)); delayed ? reads.push(answer) : answer(); }, set() { writes++; } },
        onChanged: { addListener(cb) { listeners.push(cb); } }
      } };
      const sb = { URL, chrome, document: mockDoc, console, setTimeout, clearTimeout,
        window: { addEventListener() {}, location: { href: watchUrl(WID) }, navigator: mockNavigator } };
      vm.createContext(sb); vm.runInContext(ytCode, sb);
      return { sb, listeners, read: () => reads.forEach(f => f()), writes: () => writes,
        change(key, value, area = 'local') { listeners.forEach(cb => cb({ [key]: { newValue: value } }, area)); },
        watch: () => sb.__formatYouTubeShareUrl('oKQtMXneyIE', undefined, 'watch'),
        short: () => sb.__formatYouTubeShareUrl('SHORT_ID_01') };
    };
    const fresh = make();
    assert(fresh.watch() === 'https://yfxtube.com/watch?v=oKQtMXneyIE' && fresh.short() === 'https://koutube.com/shorts/SHORT_ID_01', 'P1: ordinary videos default to FxYouTube, Shorts to Koutube');
    const legacy = make({ youtubeShareHost: 'youtube.com' });
    assert(legacy.watch() === 'https://yfxtube.com/watch?v=oKQtMXneyIE' && legacy.short() === 'https://youtube.com/shorts/SHORT_ID_01' && legacy.writes() === 0, 'P2: an existing Shorts choice remains untouched and does not control regular videos');
    legacy.change('youtubeWatchShareHost', 'koutube.com');
    assert(legacy.watch() === 'https://koutube.com/watch?v=oKQtMXneyIE' && legacy.short() === 'https://youtube.com/shorts/SHORT_ID_01', 'P3: changing the watch provider leaves Shorts unchanged');
    legacy.change('youtubeShareHost', 'yfxtube.com');
    assert(legacy.watch() === 'https://koutube.com/watch?v=oKQtMXneyIE' && legacy.short() === 'https://yfxtube.com/shorts/SHORT_ID_01', 'P4: changing the Shorts provider leaves regular videos unchanged');
    legacy.change('youtubeWatchShareHost', 'attacker.test'); legacy.change('youtubeShareHost', undefined);
    assert(legacy.watch() === fresh.watch() && legacy.short() === fresh.short(), 'P5: invalid or removed choices return to their own safe defaults');
    legacy.change('youtubeWatchShareHost', 'youtube.com', 'sync');
    assert(legacy.watch() === fresh.watch(), 'P6: a different storage area cannot change the watch provider');
    const racing = make({ youtubeWatchShareHost: 'koutube.com', youtubeShareHost: 'yfxtube.com' }, true);
    racing.change('youtubeWatchShareHost', 'youtube.com'); racing.change('youtubeShareHost', 'youtube.com'); racing.read();
    assert(racing.watch() === 'https://youtube.com/watch?v=oKQtMXneyIE' && racing.short() === 'https://youtube.com/shorts/SHORT_ID_01', 'P9: a late initial read cannot overwrite a newer saved choice for either format');
    const delayed = make({ youtubeWatchShareHost: 'youtube.com', youtubeShareHost: 'yfxtube.com' }, true);
    assert(delayed.watch() === fresh.watch() && delayed.short() === fresh.short(), 'P7: both defaults apply before independent reads complete');
    delayed.read();
    assert(delayed.watch() === 'https://youtube.com/watch?v=oKQtMXneyIE' && delayed.short() === 'https://yfxtube.com/shorts/SHORT_ID_01', 'P8: independent saved choices rehydrate after a delayed read');
  }

  console.log('\n--- Suite W1: Ordinary watch URL parsing ---');
  {
    const parse = ytSandbox.__parseYouTubeWatchUrl;
    assert(typeof parse === 'function', 'W1a: the production module exposes the ordinary-video parser');
    for (const [url, why] of [[watchUrl(WID), 'www.youtube.com/watch'], [`https://youtube.com/watch?v=${WID}`, 'youtube.com/watch'], [`https://m.youtube.com/watch?v=${WID}`, 'm.youtube.com/watch'],
      [watchUrl(WID, '&list=PL123456&index=3&t=42s&si=abc&pp=xyz#frag'), 'playlist, time and tracking parameters'], [`https://youtu.be/${WID}`, 'youtu.be/ID'], [`https://youtu.be/${WID}?si=abc&t=5`, 'youtu.be/ID with parameters'],
      [`https://youtu.be/${WID}/`, 'youtu.be/ID/'], ['/watch?v=' + WID, 'a relative watch link on the page']]) {
      assert(parse(url) === WID, `W1b: parses ${why}`);
    }
    for (const [url, why] of [[`https://notyoutube.com/watch?v=${WID}`, 'lookalike notyoutube.com'], [`https://youtube.com.attacker.com/watch?v=${WID}`, 'subdomain hijack'], [`https://evil-youtu.be/${WID}`, 'lookalike youtu.be host'],
      [`https://youtu.be.evil.com/${WID}`, 'youtu.be subdomain hijack'], [`https://koutube.com/watch?v=${WID}`, 'a preview host is not a YouTube page'], [`javascript:alert('${WID}')`, 'javascript scheme'], [`file:///watch?v=${WID}`, 'file scheme'],
      ['https://www.youtube.com/watch', 'watch without v'], ['https://www.youtube.com/watch?v=', 'empty v'], ['https://www.youtube.com/watch?v=short', 'short ID'], ['https://www.youtube.com/watch?v=waytoolongid123', 'long ID'],
      ['https://www.youtube.com/watch?v=inv@lid_id1', 'special character'], [watchUrl(WID, `&v=${WID2}`), 'conflicting repeated v'], [watchUrl(WID, `&v=${WID}`), 'repeated v is ambiguous'],
      [`https://www.youtube.com/shorts/${WID}`, 'Shorts route'], [`https://www.youtube.com/embed/${WID}`, 'embed route'], [`https://www.youtube.com/live/${WID}`, 'live route'], [`https://www.youtube.com/watch/${WID}`, 'watch path segment'],
      ['https://www.youtube.com/playlist?list=PL123456', 'playlist'], ['https://www.youtube.com/@Channel', 'channel'], ['https://www.youtube.com/', 'home'], ['https://youtu.be/', 'youtu.be without ID'], ['https://youtu.be/short', 'youtu.be short ID'],
      [`https://youtu.be/${WID}/extra`, 'youtu.be extra path'], [null, 'null'], ['', 'empty'], [42, 'non-string']]) {
      assert(parse(url) === null, `W1c: rejects ${why}`);
    }
    assert(ytSandbox.__parseYouTubeShortsUrl(watchUrl(WID)) === null && ytSandbox.__parseYouTubeShortsUrl(`https://youtu.be/${WID}`) === null, 'W1d: the Shorts parser still rejects ordinary links (Suite 4 separation kept)');
    assert(parse(`https://www.youtube.com/shorts/${WID}`) === null && ytSandbox.__parseYouTubeShortsUrl(`https://www.youtube.com/shorts/${WID}`) === WID, 'W1e: each parser accepts only its own route');
  }

  console.log('\n--- Suite W2: Ordinary share URLs on the three hosts; Shorts unchanged ---');
  {
    const fmt = ytSandbox.__formatYouTubeShareUrl;
    for (const host of ['youtube.com', 'yfxtube.com', 'koutube.com']) {
      assert(fmt(WID, host, 'watch') === `https://${host}/watch?v=${WID}`, `W2a: ${host} gets the ordinary watch syntax`);
      assert(fmt(WID, host) === `https://${host}/shorts/${WID}` && fmt(WID, host, 'shorts') === `https://${host}/shorts/${WID}`, `W2b: ${host} Shorts syntax is unchanged`);
    }
    assert(fmt(WID, 'attacker.com', 'watch') === `https://yfxtube.com/watch?v=${WID}`, 'W2c: a disallowed host reverts to the preview default for ordinary links too');
    assert(fmt('short', 'youtube.com', 'watch') === null && fmt(null, 'youtube.com', 'watch') === null, 'W2d: an invalid ID formats to nothing');
    assert(!/[?&](list|t|si|pp|feature)=/.test(fmt(WID, 'yfxtube.com', 'watch')), 'W2e: no tracking, playlist or time parameter is carried');
  }

  console.log('\n--- Suite W3: The opened watch page gets one Copy control beside the native Share button ---');
  {
    cleanBody();
    const L = watchLayout({ after: true });
    assert(scanWatch(L.flexy) === 1, 'W3a: one control is injected into the ordinary watch action row (the gap that left the watch page without one)');
    const wrap = L.wrap();
    assert(Boolean(wrap) && L.row.children.indexOf(wrap) === L.row.children.indexOf(L.shareHost) + 1 && L.row.children[L.row.children.indexOf(wrap) + 1] === L.thanks, 'W3b: placed directly after the native Share button host, before its next sibling');
    assert(L.row.children.includes(L.segmented) && L.row.children.includes(L.shareHost) && L.shareHost.children[0].children[0] === L.shareButton && L.flexible.children.length === 2 && L.flexible.children.includes(L.download) && L.flexible.children.includes(L.save), 'W3c: native like, share, download and save controls are untouched');
    assert(wrap.getAttribute('role') === 'button' && wrap.getAttribute('tabindex') === '0' && wrap.classList.contains('is-watch'), 'W3d: a focusable role=button of the watch variant');
    assert(wrap.getAttribute('aria-label') === 'Copy video link' && /видео|video/i.test(wrap.getAttribute('title')) && !/short/i.test(wrap.getAttribute('aria-label') + wrap.getAttribute('title')), 'W3e: accessible name describes a regular video, not a Short');
    assert(scanWatch() === 0 && ytSandbox.__scanAndInjectYouTubeCopyButtons(mockDoc.body) === 0 && L.row.querySelectorAll('.image-saver-yt-copy-wrap').length === 1, 'W3f: rescans never add a second control');
    const noLabel = watchLayout({ shareLabel: '' }); cleanBody();
    assert(scanWatch(noLabel.flexy) === 1 && noLabel.row.children[noLabel.row.children.length - 1] === noLabel.wrap(), 'W3g: with no recognisable Share label the control is appended to the same row');
    cleanBody();
    const plain = new TestDomElement('div', { id: 'home' }); const noOwner = new TestDomElement('div', { id: 'top-level-buttons-computed' });
    plain.appendChild(noOwner);
    assert(scanWatch(plain) === 0 && noOwner.children.length === 0, 'W3h: an action row outside ytd-watch-metadata gets nothing');
    cleanBody();
    const styleText = ytSandbox.document.head.children.map(c => c.textContent || '').join('') + (() => { const m = /YT_BUTTON_STYLES = `([\s\S]*?)`;/.exec(ytCode); return m ? m[1] : ''; })();
    assert(/\.image-saver-yt-copy-wrap\.is-watch[^{]*\{[^}]*height:\s*40px/.test(styleText) && /focus-visible/.test(styleText) && /html\[dark\]\s+\.image-saver-yt-copy-wrap\.is-watch/.test(styleText), /html:not\(\[dark\]\)\s+\.image-saver-yt-copy-wrap\.is-watch:focus-visible\s*\{[^}]*outline-color/.test(styleText) && /margin-inline-start:\s*8px/.test(styleText), 'W3i: 40px native-height variant, visible focus ring (darker on the light page), logical 8px gap and an explicit dark-page rule (html[dark], not the OS preference)');
  }

  console.log('\n--- Suite W4: Copy resolves the current video and the selected provider at click time ---');
  {
    cleanBody();
    const L = watchLayout(); scanWatch(L.flexy); const wrap = L.wrap();
    ytSandbox.window.location.href = watchUrl(WID);
    for (const host of ['youtube.com', 'yfxtube.com', 'koutube.com']) {
      setHost(host);
      assert(await clickCopy(wrap) === `https://${host}/watch?v=${WID}`, `W4a: first click copies the ordinary ${host} link for the supplied video`);
    }
    setHost('malicious.com');
    assert(await clickCopy(wrap) === `https://yfxtube.com/watch?v=${WID}`, 'W4b: an invalid stored host falls back to the default');
    setHost('youtube.com');
    ytSandbox.window.location.href = watchUrl(WID, '&list=PL123456&index=2&t=99s&si=track');
    assert(await clickCopy(wrap) === `https://youtube.com/watch?v=${WID}&list=PL123456&index=2&t=99s`, 'W4c: playlist and timestamp survive while tracking is removed');
    assert(wrap.classList.contains('is-success') && wrap.getAttribute('title') === '✓ Ссылка скопирована!', 'W4d: truthful success feedback after the clipboard accepted the text');
    assert(net.fetch === 0 && net.open === 0 && net.messages === 0, 'W4e: copying fetched nothing, opened no tab and created no download or job');
    cleanBody();
  }

  console.log('\n--- Suite W5: Owner / route conflicts fail closed ---');
  {
    const cases = [
      ['URL moved to B while the action row still belongs to A (SPA lag observed live)', { url: watchUrl(WID2), flexy: WID, meta: WID }],
      ['the page URL still A but the row already says B', { url: watchUrl(WID), flexy: WID2, meta: WID2 }],
      ['flexy and metadata disagree', { url: watchUrl(WID), flexy: WID, meta: WID2 }],
      ['a stale watch page while the URL is the home page', { url: 'https://www.youtube.com/', flexy: WID, meta: WID }],
      ['a stale hidden watch page while the URL is a Short', { url: `https://www.youtube.com/shorts/${WID}`, flexy: WID, meta: WID }],
      ['a hidden watch page on a matching URL', { url: watchUrl(WID), flexy: WID, meta: WID, hidden: true }],
      ['an invalid ID attribute', { url: watchUrl(WID), flexy: 'inv@lid_id1', meta: 'inv@lid_id1' }],
      ['an ambiguous page URL', { url: watchUrl(WID, `&v=${WID2}`), flexy: WID, meta: WID }]
    ];
    for (const [name, c] of cases) {
      cleanBody();
      const L = watchLayout({ id: c.flexy, metaId: c.meta, hidden: c.hidden }); scanWatch(L.flexy); const wrap = L.wrap();
      ytSandbox.window.location.href = c.url; setHost('youtube.com');
      assert(await clickCopy(wrap) === '' && wrap.classList.contains('is-error') && !wrap.classList.contains('is-success'), `W5a: ${name} copies nothing`);
    }
    cleanBody();
    // consistent evidence, partial evidence and noise that must not matter
    const good = watchLayout({ id: null, metaId: null }); scanWatch(good.flexy); ytSandbox.window.location.href = watchUrl(WID);
    assert(await clickCopy(good.wrap()) === `https://youtube.com/watch?v=${WID}`, 'W5b: no ID attribute yet: the proven watch route alone identifies the current video');
    cleanBody();
    const noisy = watchLayout(); noisy.meta.appendChild(new TestDomElement('div', { 'data-video-id': WID2 })); noisy.flexy.appendChild(new TestDomElement('a', { href: `/watch?v=${WID2}` }));
    scanWatch(noisy.flexy); ytSandbox.window.location.href = watchUrl(WID);
    assert(await clickCopy(noisy.wrap()) === `https://youtube.com/watch?v=${WID}`, 'W5c: a description link, a recommendation link and another video-id attribute never become the owner');
    cleanBody();
    const stray = new TestDomElement('ytd-watch-metadata', { 'video-id': WID }); const strayRow = new TestDomElement('div', { id: 'top-level-buttons-computed' }); stray.appendChild(strayRow); strayRow.appendChild(new TestDomElement('yt-button-view-model'));
    scanWatch(stray); const strayWrap = strayRow.querySelector('.image-saver-yt-copy-wrap');
    assert(Boolean(strayWrap) && await clickCopy(strayWrap) === '' && strayWrap.classList.contains('is-error'), 'W5d: a metadata block outside ytd-watch-flexy is not a watch owner');
    cleanBody();
    // a conflict recovers on the next click once the page agrees again (no sticky failure, no stale ID)
    const L = watchLayout(); scanWatch(L.flexy); const wrap = L.wrap();
    ytSandbox.window.location.href = watchUrl(WID2);
    assert(await clickCopy(wrap) === '', 'W5e: the transitional state copies nothing');
    L.flexy.setAttribute('video-id', WID2); L.meta.setAttribute('video-id', WID2);
    assert(await clickCopy(wrap) === `https://youtube.com/watch?v=${WID2}`, 'W5f: once the page agrees on the new video, the same control copies it');
    cleanBody();
  }

  console.log('\n--- Suite W6: Watch SPA lifecycle, recycled DOM and Shorts <-> watch ---');
  {
    cleanBody(); setHost('youtube.com');
    const L = watchLayout(); scanWatch(L.flexy); const wrap = L.wrap();
    ytSandbox.window.location.href = watchUrl(WID);
    assert(await clickCopy(wrap) === `https://youtube.com/watch?v=${WID}`, 'W6a: video A');
    L.flexy.setAttribute('video-id', WID2); L.meta.setAttribute('video-id', WID2); ytSandbox.window.location.href = watchUrl(WID2);
    assert(await clickCopy(wrap) === `https://youtube.com/watch?v=${WID2}`, 'W6b: video A -> B reuses the control without a stale closure ID');
    L.flexy.setAttribute('video-id', WID); L.meta.setAttribute('video-id', WID); ytSandbox.window.location.href = watchUrl(WID);
    assert(await clickCopy(wrap) === `https://youtube.com/watch?v=${WID}`, 'W6c: browser Back to A copies A again');
    assert(scanWatch() === 0 && L.row.querySelectorAll('.image-saver-yt-copy-wrap').length === 1, 'W6d: navigation leaves exactly one control');
    // Shorts -> watch -> Shorts: the reel keeps /shorts/, the watch control keeps /watch?v=, neither borrows the other's route
    const reel = new TestDomElement('ytd-reel-video-renderer', { 'is-active': '' }), reelActions = new TestDomElement('div', { id: 'actions' });
    reel.appendChild(reelActions); reel.appendChild(new TestDomElement('a', { href: '/shorts/SHORT_ID_01' })); mockDoc.body.appendChild(reel);
    ytSandbox.__scanAndInjectYouTubeCopyButtons(mockDoc.body); const reelWrap = reelActions.querySelector('.image-saver-yt-copy-wrap');
    assert(Boolean(reelWrap) && !reelWrap.classList.contains('is-watch') && reelWrap.getAttribute('aria-label') === 'Copy Short link', 'W6e: the Shorts control keeps its own variant and name');
    ytSandbox.window.location.href = 'https://www.youtube.com/shorts/SHORT_ID_01';
    assert(await clickCopy(reelWrap) === 'https://youtube.com/shorts/SHORT_ID_01', 'W6f: on the Shorts page the Short copies a /shorts/ link');
    assert(await clickCopy(wrap) === '' && wrap.classList.contains('is-error'), 'W6g: the now-hidden watch control copies nothing on a Shorts URL');
    ytSandbox.window.location.href = watchUrl(WID);
    assert(await clickCopy(wrap) === `https://youtube.com/watch?v=${WID}`, 'W6h: back on a watch URL the watch control copies the ordinary link');
    setHost('yfxtube.com');
    ytSandbox.window.location.href = 'https://www.youtube.com/shorts/SHORT_ID_01';
    assert(await clickCopy(reelWrap) === 'https://yfxtube.com/shorts/SHORT_ID_01', 'W6i: a saved Shorts choice reaches the existing Short control');
    ytSandbox.window.location.href = watchUrl(WID);
    assert(await clickCopy(wrap) === `https://yfxtube.com/watch?v=${WID}`, 'W6j: a saved watch choice reaches the existing video control without reinjection');
    setHost('koutube.com');
    assert(await clickCopy(wrap) === `https://koutube.com/watch?v=${WID}`, 'W6k: a later storage change reaches the same control again');
    cleanBody(); setHost('youtube.com');
  }

  console.log('\n--- Suite W7: Late creation, replacement and duplicate prevention ---');
  {
    cleanBody();
    const late = watchLayout({ withRow: false });
    assert(scanWatch(late.flexy) === 0 && late.renderer.children.every(c => c !== late.row), 'W7a: no action row yet: nothing is injected and nothing throws');
    late.renderer.appendChild(late.row);
    assert(ytSandbox.__scanAndInjectYouTubeCopyButtons(mockDoc.body) === 1 && late.row.querySelectorAll('.image-saver-yt-copy-wrap').length === 1, 'W7b: the late action row gets its control on the next scan');
    const oldWrap = late.wrap();
    late.renderer.removeChild(late.row);
    const fresh = new TestDomElement('div', { id: 'top-level-buttons-computed' }), freshShare = new TestDomElement('yt-button-view-model'); freshShare.appendChild(new TestDomElement('button', { 'aria-label': 'Share' })); fresh.appendChild(freshShare);
    late.renderer.insertBefore(fresh, late.flexible);
    assert(ytSandbox.__scanAndInjectYouTubeCopyButtons(mockDoc.body) === 1 && fresh.querySelectorAll('.image-saver-yt-copy-wrap').length === 1 && fresh.children[1] === fresh.querySelector('.image-saver-yt-copy-wrap'), 'W7c: a replaced action row gets one control beside its Share button');
    ytSandbox.window.location.href = watchUrl(WID); setHost('youtube.com');
    oldWrap.isConnected = false;
    assert(await clickCopy(oldWrap) === '' && oldWrap.classList.contains('is-error'), 'W7d: an orphaned control from the old row copies nothing');
    const connected = mockDoc.body.querySelectorAll('.image-saver-yt-copy-wrap').filter(w => w.isConnected !== false);
    assert(connected.length === 1, 'W7e: exactly one live control remains in the document');
    cleanBody();
    const half = watchLayout(); half.row.removeChild(half.segmented); half.row.removeChild(half.shareHost);
    assert(scanWatch(half.flexy) === 0 && half.row.children.length === 0, 'W7k: an empty action row (still being drawn) gets no control yet');
    half.row.appendChild(half.segmented); half.row.appendChild(half.shareHost);
    assert(ytSandbox.__scanAndInjectYouTubeCopyButtons(mockDoc.body) === 1 && half.row.children[half.row.children.indexOf(half.shareHost) + 1] === half.wrap(), 'W7l: once drawn, the control is placed after the Share button');
    cleanBody();
    // the production observer path: an own wrapper removed by a rerender asks for a rescan; no timer loop exists
    assert(!/setInterval/.test(ytCode) && !/setInterval/.test(require('./helpers/content.cjs').source('content_youtube.js')), 'W7f: the module polls nothing (no setInterval)');
    let frames = 0, run = null; const listeners = {};
    class Obs { constructor(cb) { this.cb = cb; Obs.last = this; } observe() {} disconnect() {} }
    const lifeDoc = { createElement: (t) => new TestDomElement(t), getElementById: () => null, head: new TestDomElement('head'), body: new TestDomElement('body'), documentElement: new TestDomElement('html'), readyState: 'complete', addEventListener() {}, querySelectorAll(sel) { return this.body.querySelectorAll(sel); } };
    const sb = { URL, chrome: mockChrome, document: lifeDoc, console, setTimeout, clearTimeout, MutationObserver: Obs, history: { pushState() {}, replaceState() {} },
      window: { addEventListener(t, h) { (listeners[t] ||= []).push(h); }, location: { href: watchUrl(WID) }, navigator: mockNavigator }, requestAnimationFrame: (cb) => { frames++; run = cb; return frames; } };
    vm.createContext(sb); vm.runInContext(ytCode, sb);
    const settled = () => { const cb = run; run = null; if (cb) cb(); };
    const LL = watchLayout(); lifeDoc.body.appendChild(LL.flexy); frames = 0;
    Obs.last.cb([{ addedNodes: [LL.flexy], removedNodes: [] }]); settled();
    const lifeWrap = LL.wrap();
    assert(Boolean(lifeWrap) && frames === 1, 'W7g: the mutation observer path injects the control with one scheduled frame');
    LL.row.removeChild(lifeWrap); frames = 0;
    Obs.last.cb([{ addedNodes: [], removedNodes: [lifeWrap] }]); settled();
    assert(Boolean(LL.wrap()) && LL.row.querySelectorAll('.image-saver-yt-copy-wrap').length === 1, 'W7h: removal of the control by a rerender re-injects exactly one');
    frames = 0; (listeners['yt-navigate-finish'] || []).forEach(h => { h(); h(); h(); });
    assert(frames === 1, 'W7i: bursts of SPA events coalesce into one scheduled scan');
    settled();
    assert(LL.row.querySelectorAll('.image-saver-yt-copy-wrap').length === 1, 'W7j: still one control after the burst');
    const quietFrames = frames; await new Promise(r => setTimeout(r, 80));
    assert(frames === quietFrames && run === null, 'W7m: with no further events nothing reschedules a scan (no polling loop)');
  }

  console.log('\n--- Suite W8: Keyboard, clipboard failure and playback safety ---');
  {
    cleanBody(); setHost('youtube.com'); ytSandbox.window.location.href = watchUrl(WID);
    const L = watchLayout(); scanWatch(L.flexy); const wrap = L.wrap();
    const key = (type, k) => { const log = { stopped: false, prevented: false }; wrap.dispatchEvent({ type, key: k, preventDefault() { log.prevented = true; }, stopPropagation() { log.stopped = true; } }); return log; };
    clipboardText = ''; const down = key('keydown', 'Enter'); await new Promise(r => setTimeout(r, 10));
    assert(clipboardText === `https://youtube.com/watch?v=${WID}` && down.prevented && down.stopped, 'W8a: Enter copies the ordinary link and stays away from the page hotkeys');
    clipboardText = ''; const space = key('keydown', ' '); await new Promise(r => setTimeout(r, 10));
    assert(clipboardText === `https://youtube.com/watch?v=${WID}` && space.prevented && space.stopped, 'W8b: Space copies and does not reach the page hotkeys (a bare Space pauses playback on the real page)');
    assert(key('keyup', ' ').stopped && key('keyup', 'Enter').stopped, 'W8c: the matching key-up is stopped too (the real page reacts to it)');
    assert(!key('keydown', 'Tab').stopped && !key('keyup', 'ArrowRight').stopped, 'W8d: Tab and unrelated keys keep their normal path');
    const origWrite = mockNavigator.clipboard.writeText;
    mockNavigator.clipboard.writeText = async () => { throw new Error('denied'); };
    fallbackCopiedText = ''; clipboardText = ''; wrap.classList.remove('is-success'); wrap.click(); await new Promise(r => setTimeout(r, 10));
    assert(fallbackCopiedText === `https://youtube.com/watch?v=${WID}` && wrap.classList.contains('is-success'), 'W8e: the shielded execCommand fallback copies the same link');
    execCommandShouldFail = true; wrap.classList.remove('is-success'); wrap.click(); await new Promise(r => setTimeout(r, 10));
    assert(wrap.classList.contains('is-error') && !wrap.classList.contains('is-success'), 'W8f: a refused clipboard shows the error state, never success');
    execCommandShouldFail = false; mockNavigator.clipboard.writeText = origWrite;
    assert(net.fetch === 0 && net.open === 0 && net.messages === 0, 'W8g: no preview-provider fetch, tab, download or job in any copy path');
    cleanBody();
  }

  console.log('\n--- Suite W9: Independent YouTube format choices in Link previews ---');
  {
    const i18nSb = {}; vm.createContext(i18nSb); vm.runInContext(fs.readFileSync(path.resolve(REPO_ROOT, 'lib/i18n.js'), 'utf8'), i18nSb);
    const t = (lang, key) => i18nSb.ImageSaverI18n.t(lang, key);
    assert(t('en', 'embed.yt.label') === 'YouTube' && t('ru', 'embed.yt.label') === 'YouTube', 'W9c: YouTube retains its localized platform name');
    assert(/video/i.test(t('en', 'embed.yt.hint')) && /Shorts?/.test(t('en', 'embed.yt.hint')) && /видео/i.test(t('ru', 'embed.yt.hint')) && /Shorts?/.test(t('ru', 'embed.yt.hint')), 'W9d: the hint explains both formats in English and Russian');
    assert(/video/i.test(t('en', 'inline.copyVideo')) && /видео/.test(t('ru', 'inline.copyVideo')) && /video link/i.test(t('en', 'inline.copyVideoAria')) && /видео/.test(t('ru', 'inline.copyVideoAria')), 'W9e: the ordinary-video control has localized names');
    const settingsMod = await import(require('url').pathToFileURL(path.resolve(REPO_ROOT, 'ui/src/core/settings.js')).href);
    const stored = { youtubeShareHost: 'youtube.com', youtubeWatchShareHost: 'yfxtube.com' }; let failSet = true;
    const popupChrome = { storage: { local: { get(defaults) { return Promise.resolve(Object.assign({}, defaults, stored)); }, set(items) { if (failSet) return Promise.reject(new Error('QUOTA')); Object.assign(stored, items); mockStorageListeners.forEach(cb => cb(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: v }])), 'local')); return Promise.resolve(); } } } };
    const mount = () => settingsMod.createSettings({ chrome: popupChrome, FolderPath: globalThis.ImageSaverFolderPath, setTimeout: () => 0, clearTimeout() {} });
    const controller = mount(); const quiet = console.log; console.log = () => {}; try { await controller.load(); } finally { console.log = quiet; }
    setHost('youtube.com'); mockStorageListeners.forEach(cb => cb({ youtubeWatchShareHost: { newValue: 'yfxtube.com' } }, 'local'));
    controller.setField('youtubeWatchShareHost', 'koutube.com');
    assert(controller.store.getState().dirty && ytSandbox.__formatYouTubeShareUrl(WID, undefined, 'watch') === `https://yfxtube.com/watch?v=${WID}`, 'W9h: an unsaved watch draft does not change the live copy host');
    console.log = () => {}; try { await controller.save(); } finally { console.log = quiet; }
    assert(stored.youtubeWatchShareHost === 'yfxtube.com' && stored.youtubeShareHost === 'youtube.com' && controller.store.getState().status.type === 'error' && controller.store.getState().dirty && ytSandbox.__formatYouTubeShareUrl(WID, undefined, 'watch') === `https://yfxtube.com/watch?v=${WID}`, 'W9i: failed Save preserves both choices and keeps the draft recoverable');
    failSet = false; console.log = () => {}; try { await controller.save(); } finally { console.log = quiet; }
    assert(stored.youtubeWatchShareHost === 'koutube.com' && ytSandbox.__formatYouTubeShareUrl(WID, undefined, 'watch') === `https://koutube.com/watch?v=${WID}` && stored.youtubeShareHost === 'youtube.com' && ytSandbox.__formatYouTubeShareUrl(WID) === `https://youtube.com/shorts/${WID}`, 'W9j: saving a watch choice updates watch only, leaving Shorts intact');
    controller.setField('youtubeShareHost', 'yfxtube.com'); await controller.save();
    assert(ytSandbox.__formatYouTubeShareUrl(WID, undefined, 'watch') === `https://koutube.com/watch?v=${WID}` && ytSandbox.__formatYouTubeShareUrl(WID) === `https://yfxtube.com/shorts/${WID}`, 'W9k: saving Shorts does not replace the watch choice');
    const reopened = mount(); await reopened.load();
    assert(reopened.store.getState().youtubeWatchShareHost === 'koutube.com' && reopened.store.getState().youtubeShareHost === 'yfxtube.com' && !reopened.store.getState().dirty, 'W9l: reopen restores independent persisted choices');
    // Each page writes only its edits, preserving a newer choice from another settings page.
    const peer = mount(); await peer.load();
    controller.setField('youtubeWatchShareHost', 'youtube.com'); await controller.save();
    peer.setField('youtubeShareHost', 'koutube.com'); await peer.save();
    assert(stored.youtubeWatchShareHost === 'youtube.com' && stored.youtubeShareHost === 'koutube.com', 'W9m: a Shorts edit from a stale settings page preserves the newer watch choice');
    controller.setField('youtubeWatchShareHost', 'attacker.test'); await controller.save();
    assert(stored.youtubeWatchShareHost === 'yfxtube.com' && stored.youtubeShareHost === 'koutube.com', 'W9n: invalid watch input uses its own safe default without changing Shorts');
    setHost('youtube.com');
  }

  console.log('\n--- Suite W10: Diagnostics never carry the copied link ---');
  {
    cleanBody(); setHost('yfxtube.com'); ytSandbox.window.location.href = watchUrl(WID);
    const seen = [];
    const dbgSb = { URL, chrome: mockChrome, document: mockDoc, console, setTimeout, clearTimeout, window: { addEventListener() {}, location: { href: watchUrl(WID) }, navigator: mockNavigator },
      ImageSaverDebug: { client: () => ({ log: (...a) => { seen.push(JSON.stringify(a)); }, cid: () => 'c0ffee00', enabled: () => true }) } };
    vm.createContext(dbgSb); vm.runInContext(ytCode, dbgSb);
    const L = watchLayout(); mockDoc.body.appendChild(L.flexy); dbgSb.__scanAndInjectYouTubeCopyButtons(mockDoc.body); dbgSb.__setCachedYtShareHost('yfxtube.com');
    clipboardText = ''; L.wrap().click(); await new Promise(r => setTimeout(r, 10));
    assert(clipboardText === `https://yfxtube.com/watch?v=${WID}` && seen.some(s => /youtube\.copy/.test(s)) && !seen.some(s => s.includes(WID) || /watch\?v=|yfxtube|koutube/.test(s)), 'W10a: the copy is journaled as an outcome only, with no link, ID or host');
    cleanBody(); setHost('youtube.com');
  }

  // UI-LOCALIZATION-01: the inline labels follow the interface language when the shared catalogue (lib/i18n.js) runs first, as the
  // manifest loads it: no saved choice -> the browser language; a saved choice wins; existing buttons follow language changes.
  console.log('\n--- Suite L: Inline labels follow the interface language ---');
  {
    const i18nCode = fs.readFileSync(path.resolve(REPO_ROOT, 'lib/i18n.js'), 'utf8');
    const settle = () => new Promise((r) => setTimeout(r, 5));
    const labelled = async ({ uiLanguage, saved, deferPreference = false }) => {
      const listeners = [];
      const local = saved === undefined ? {} : { uiLanguage: saved };
      let releaseRead;
      const preferenceReady = deferPreference ? new Promise((r) => { releaseRead = r; }) : Promise.resolve();
      const chromeL = {
        runtime: { lastError: null },
        i18n: { getUILanguage: () => uiLanguage },
        storage: {
          local: { get: async (defaults) => { await preferenceReady; return Object.assign({}, defaults, local); }, set: async (items) => { Object.assign(local, items); } },
          onChanged: { addListener(cb) { listeners.push(cb); } }
        }
      };
      const sb = {
        URL, chrome: chromeL, document: mockDoc, navigator: { language: uiLanguage, clipboard: mockNavigator.clipboard }, console, setTimeout, clearTimeout,
        window: { addEventListener() {}, location: { href: 'https://www.youtube.com/shorts/dQw4w9WgXcQ' }, navigator: mockNavigator }
      };
      vm.createContext(sb);
      vm.runInContext(i18nCode, sb);
      vm.runInContext(ytCode, sb);
      await settle();
      const button = () => {
        const renderer = new TestDomElement('ytd-reel-video-renderer');
        const actions = new TestDomElement('div', { id: 'actions' });
        renderer.appendChild(actions);
        renderer.appendChild(new TestDomElement('a', { href: '/shorts/LANG_TEST_1' }));
        sb.__injectCopyButtonToYouTubeShort(renderer);
        return actions.querySelector('.image-saver-yt-copy-wrap');
      };
      const watchButton = () => { const L = watchLayout(); sb.__scanAndInjectYouTubeCopyButtons(L.flexy); return L.wrap(); };
      return { button, watchButton, releaseRead: async () => { releaseRead(); await settle(); }, change: async (value) => { for (const cb of listeners) cb({ uiLanguage: { newValue: value } }, 'local'); await settle(); } };
    };

    const en = await labelled({ uiLanguage: 'en-US' });
    let b = en.button();
    assert(b.getAttribute('title') === 'MediaLatch: Copy Short link' && b.getAttribute('aria-label') === 'Copy Short link', 'L1: an English browser with no saved choice gets English inline labels');
    await en.change('ru');
    assert(b.getAttribute('title') === 'MediaLatch: Скопировать ссылку на Short' && b.getAttribute('aria-label') === 'Скопировать ссылку на Short', 'L2: a language change updates the existing button without reinjection');
    const delayed = await labelled({ uiLanguage: 'en', saved: 'ru', deferPreference: true });
    const early = delayed.button();
    assert(early.getAttribute('title') === 'MediaLatch: Copy Short link', 'L6: the browser language is used while the preference read is pending');
    await delayed.releaseRead();
    assert(early.getAttribute('title') === 'MediaLatch: Скопировать ссылку на Short' && early.getAttribute('aria-label') === 'Скопировать ссылку на Short', 'L7: a delayed saved preference updates an already drawn button');
    const saved = await labelled({ uiLanguage: 'ru-RU', saved: 'en' });
    assert(saved.button().getAttribute('title') === 'MediaLatch: Copy Short link', 'L3: a saved English choice wins over a Russian browser');
    const invalid = await labelled({ uiLanguage: 'ru', saved: 'de' });
    assert(invalid.button().getAttribute('title') === 'MediaLatch: Скопировать ссылку на Short', 'L4: an invalid saved value falls back to the browser language');
    const other = await labelled({ uiLanguage: 'de-DE' });
    assert(other.button().getAttribute('aria-label') === 'Copy Short link', 'L5: a non-Russian browser gets English');
    const enWatch = await labelled({ uiLanguage: 'en-US' });
    const wb = enWatch.watchButton();
    assert(wb.getAttribute('title') === 'MediaLatch: Copy video link' && wb.getAttribute('aria-label') === 'Copy video link', 'L8: the regular-video control names a video in English');
    await enWatch.change('ru');
    assert(wb.getAttribute('title') === 'MediaLatch: Скопировать ссылку на видео' && wb.getAttribute('aria-label') === 'Скопировать ссылку на видео', 'L9: a language change updates the existing regular-video control');
    const delayedWatch = await labelled({ uiLanguage: 'en', saved: 'ru', deferPreference: true });
    const earlyWatch = delayedWatch.watchButton();
    assert(earlyWatch.getAttribute('aria-label') === 'Copy video link', 'L10: the browser language is used while the preference read is pending');
    await delayedWatch.releaseRead();
    assert(earlyWatch.getAttribute('aria-label') === 'Скопировать ссылку на видео', 'L11: a delayed saved preference updates an already drawn regular-video control');
  }

  console.log(`\n======================================================`);
  console.log(`Total tests passed: ${passedTests}`);
  console.log(`Total tests failed: ${failedTests}`);
  console.log(`======================================================\n`);

  if (failedTests > 0) {
    process.exit(1);
  }
}

runYouTubeSharingTests().catch(err => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
