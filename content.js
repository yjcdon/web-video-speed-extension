(() => {
  'use strict';

  const STORAGE_KEY = 'holdSpeed';
  const DEFAULT_SPEED = 2;
  const DEFAULT_SKIP_SECONDS = 90;
  const HOLD_DELAY_MS = 500;
  const USE_NATIVE_KEYS = /(^|\.)(bilibili|douyin)\.com$/.test(location.hostname);
  const heldSkipKeys = new Set();

  let configuredSpeed = DEFAULT_SPEED;
  let skipEnabled = false;
  let skipSeconds = DEFAULT_SKIP_SECONDS;
  let isRightArrowHeld = false;
  let holdTimer = 0;
  let holdCandidateVideo = null;
  let acceleratedVideo = null;
  let speedBeforeHold = 1;
  let enforceFrame = 0;

  chrome.storage.sync.get({
    [STORAGE_KEY]: DEFAULT_SPEED,
    skipEnabled: true,
    skipSeconds: DEFAULT_SKIP_SECONDS
  }, (result) => {
    configuredSpeed = normalizeSpeed(result[STORAGE_KEY]);
    skipEnabled = result.skipEnabled !== false;
    skipSeconds = normalizeSkipSeconds(result.skipSeconds);
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'sync') return;
    if (changes[STORAGE_KEY]) {
      configuredSpeed = normalizeSpeed(changes[STORAGE_KEY].newValue);
      if (acceleratedVideo) setPlaybackRate(acceleratedVideo, configuredSpeed);
    }
    if (changes.skipEnabled) skipEnabled = changes.skipEnabled.newValue !== false;
    if (changes.skipSeconds) skipSeconds = normalizeSkipSeconds(changes.skipSeconds.newValue);
  });

  function normalizeSpeed(value) {
    const speed = Number(value);
    if (!Number.isFinite(speed) || speed < 0.25 || speed > 16) return DEFAULT_SPEED;
    return Math.round(speed * 4) / 4;
  }

  /** 读取正整数跳转秒数，缺省时使用默认值。 */
  function normalizeSkipSeconds(value) {
    return Number.isSafeInteger(value) && value > 0 ? value : DEFAULT_SKIP_SECONDS;
  }

  function isEditableTarget(target) {
    if (!(target instanceof Element)) return false;
    return target.isContentEditable || Boolean(target.closest('input, textarea, select, [role="textbox"]'));
  }

  /** 按当前视口内的实际可见面积选择视频，排除滚动到屏幕外的播放器。 */
  function visibleArea(video) {
    const rect = video.getBoundingClientRect();
    const style = getComputedStyle(video);
    if (style.display === 'none' || style.visibility === 'hidden') return 0;
    const width = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
    const height = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
    return width * height;
  }

  /** 优先选择当前页面或框架内可见的播放中视频，跳转也可选择已播完的视频。 */
  function findPlayerVideo({ includeEnded = false } = {}) {
    const videos = [...document.querySelectorAll('video')]
      .map(video => ({ video, area: visibleArea(video) }))
      .filter(({ video, area }) => area > 0 && (includeEnded || !video.ended));
    if (!videos.length) return null;

    return videos.sort((a, b) => {
      if (a.video.paused !== b.video.paused) return a.video.paused ? 1 : -1;
      return b.area - a.area;
    })[0].video;
  }

  function setPlaybackRate(video, speed) {
    if (!video || !video.isConnected) return;
    if (Math.abs(video.playbackRate - speed) > 0.001) video.playbackRate = speed;
  }

  function beginAcceleration() {
    if (!isRightArrowHeld || acceleratedVideo) return;
    const video = holdCandidateVideo;
    if (!video?.isConnected) return;

    acceleratedVideo = video;
    setPlaybackRate(video, configuredSpeed);
    enforceConfiguredSpeed();
  }

  function enforceConfiguredSpeed() {
    cancelAnimationFrame(enforceFrame);
    if (!isRightArrowHeld || !acceleratedVideo) return;

    // B站长按期间可能反复写入固定 3 倍速，每帧校正可避免被抢回。
    setPlaybackRate(acceleratedVideo, configuredSpeed);
    enforceFrame = requestAnimationFrame(enforceConfiguredSpeed);
  }

  function endAcceleration() {
    clearTimeout(holdTimer);
    holdTimer = 0;
    cancelAnimationFrame(enforceFrame);
    enforceFrame = 0;

    const video = acceleratedVideo;
    const restoreSpeed = speedBeforeHold;
    acceleratedVideo = null;
    holdCandidateVideo = null;
    if (!video) return;

    setTimeout(() => setPlaybackRate(video, restoreSpeed), 0);
    setTimeout(() => {
      if (!isRightArrowHeld && !acceleratedVideo) setPlaybackRate(video, restoreSpeed);
    }, 120);
  }

  /** 组合键按下时跳转一次，单独按住右方向键时识别临时倍速。 */
  function onKeyDown(event) {
    const { code } = event;
    if (code !== 'ArrowLeft' && code !== 'ArrowRight') return;
    const isRightArrow = code === 'ArrowRight';
    // 从第一次按下起拦截通用网站的跳秒，包括系统自动产生的重复按键。
    if (heldSkipKeys.has(code) || (isRightArrow && !USE_NATIVE_KEYS && isRightArrowHeld)) {
      consumeKey(event);
      return;
    }
    if (
      event.ctrlKey || event.metaKey || event.shiftKey || event.repeat ||
      event.composedPath().some(isEditableTarget)
    ) return;

    if (event.altKey) {
      if (!skipEnabled) return;
      const video = findPlayerVideo({ includeEnded: true });
      if (!seekVideo(video, isRightArrow ? skipSeconds : -skipSeconds)) return;
      heldSkipKeys.add(code);
      consumeKey(event);
      return;
    }
    if (!isRightArrow || isRightArrowHeld) return;

    holdCandidateVideo = findPlayerVideo();
    if (!holdCandidateVideo) return;
    if (!USE_NATIVE_KEYS) consumeKey(event);
    isRightArrowHeld = true;
    if (holdCandidateVideo) speedBeforeHold = holdCandidateVideo.playbackRate;
    holdTimer = window.setTimeout(beginAcceleration, HOLD_DELAY_MS);
  }

  /** 松开时结束本次按键操作，通用网站短按右方向键快进五秒。 */
  function onKeyUp(event) {
    if (heldSkipKeys.delete(event.code)) {
      consumeKey(event);
      return;
    }
    if (event.code !== 'ArrowRight' || !isRightArrowHeld) return;
    if (!USE_NATIVE_KEYS) {
      consumeKey(event);
      if (!acceleratedVideo) seekVideo(holdCandidateVideo, 5);
    }
    isRightArrowHeld = false;
    endAcceleration();
  }

  /** 接管扩展处理的按键，避免浏览器或网站同时处理。 */
  function consumeKey(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  /** 按给定秒数前后跳转，范围为视频首尾或直播可回看的区间。 */
  function seekVideo(video, seconds) {
    if (!video?.isConnected) return false;

    let start = 0;
    let end = video.duration;
    if (!Number.isFinite(end)) {
      const { seekable } = video;
      if (!seekable.length) return false;
      start = seekable.start(0);
      end = seekable.end(seekable.length - 1);
    }
    video.currentTime = Math.min(Math.max(video.currentTime + seconds, start), end);
    return true;
  }

  /** 失焦时清理已接管的按键并结束临时倍速。 */
  function resetKeys() {
    heldSkipKeys.clear();
    if (!isRightArrowHeld && !acceleratedVideo) return;
    isRightArrowHeld = false;
    endAcceleration();
  }

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('blur', resetKeys, true);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resetKeys();
  });
})();
