(() => {
  'use strict';

  const STORAGE_KEY = 'holdSpeed';
  const DEFAULT_SPEED = 2;
  const DEFAULT_SKIP_SECONDS = 90;
  const slider = document.getElementById('speedSlider');
  const output = document.getElementById('speedOutput');
  const presetButtons = [...document.querySelectorAll('[data-speed]')];
  const skipToggle = document.getElementById('skipEnabled');
  const skipInput = document.getElementById('skipSeconds');
  let savedSkipSeconds = DEFAULT_SKIP_SECONDS;

  function formatSpeed(speed) {
    return `${Number(speed).toFixed(2)}×`;
  }

  function render(speed) {
    const value = Number(speed);
    slider.value = String(value);
    output.value = formatSpeed(value);
    output.textContent = formatSpeed(value);

    const min = Number(slider.min);
    const max = Number(slider.max);
    const progress = ((value - min) / (max - min)) * 100;
    slider.style.setProperty('--progress', `${progress}%`);
    presetButtons.forEach((button) => {
      button.classList.toggle('active', Number(button.dataset.speed) === value);
    });
  }

  function save(speed) {
    const value = Number(speed);
    render(value);
    chrome.storage.sync.set({ [STORAGE_KEY]: value });
  }

  /** 跳转间隔以可准确保存的正整数秒为单位。 */
  function isValidSkipSeconds(value) {
    return Number.isSafeInteger(value) && value > 0;
  }

  chrome.storage.sync.get({
    [STORAGE_KEY]: DEFAULT_SPEED,
    skipEnabled: true,
    skipSeconds: DEFAULT_SKIP_SECONDS
  }, (result) => {
    render(result[STORAGE_KEY]);
    skipToggle.checked = result.skipEnabled !== false;
    skipToggle.disabled = false;
    skipInput.disabled = !skipToggle.checked;
    if (isValidSkipSeconds(result.skipSeconds)) savedSkipSeconds = result.skipSeconds;
    skipInput.value = String(savedSkipSeconds);
  });

  slider.addEventListener('input', () => save(slider.value));
  presetButtons.forEach((button) => {
    button.addEventListener('click', () => save(button.dataset.speed));
  });

  skipToggle.addEventListener('change', () => {
    skipInput.disabled = !skipToggle.checked;
    chrome.storage.sync.set({ skipEnabled: skipToggle.checked });
  });
  skipInput.addEventListener('input', () => {
    const seconds = skipInput.valueAsNumber;
    if (!isValidSkipSeconds(seconds)) return;
    savedSkipSeconds = seconds;
    chrome.storage.sync.set({ skipSeconds: seconds });
  });
  skipInput.addEventListener('blur', () => {
    skipInput.value = String(savedSkipSeconds);
  });
})();
