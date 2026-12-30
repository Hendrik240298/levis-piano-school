const PracticeProfiles = (() => {
  const defaults = Object.freeze({ mode: 'wait', pace: 'free', rate: 1, view: 'scroll', fingering: false,
    split: 0.5, keysTop: false, zoom: 1, visiblePanes: 'both' });
  const keys = Object.keys(defaults);
  const between = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
  function read(value) {
    if (!value || !['wait', 'tempo'].includes(value.mode) || !['free', 'timed'].includes(value.pace)
      || ![0.25, 0.5, 0.75, 1].includes(value.rate) || !['scroll', 'page'].includes(value.view)
      || typeof value.fingering !== 'boolean' || typeof value.keysTop !== 'boolean'
      || !between(value.split, 0.15, 0.85) || !between(value.zoom, 0.4, 2.5)
      || !['both', 'score', 'keys'].includes(value.visiblePanes)) return null;
    return Object.fromEntries(keys.map(key => [key, value[key]]));
  }
  return { defaults, read, same: (a, b) => keys.every(key => a[key] === b[key]) };
})();

if (typeof module !== 'undefined') module.exports = PracticeProfiles;
