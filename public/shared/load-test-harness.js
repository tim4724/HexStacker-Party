'use strict';

// The app entry lists either one hashed bundle or the ordered dev scripts.
function loadTestHarness(entry, onReady) {
  var sources = entry.dataset.testHarness;
  if (!sources) {
    if (onReady) onReady();
    return;
  }
  var loads = sources.split(' ').map(function (src) {
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.async = false; // Preserve execution order when dev loads the fixtures separately.
      script.src = src;
      script.onload = resolve;
      script.onerror = function () { reject(new Error('Could not load test harness script: ' + src)); };
      document.head.appendChild(script);
    });
  });
  Promise.all(loads).then(onReady, function (error) {
    console.error(error);
    if (onReady) onReady();
  });
}
