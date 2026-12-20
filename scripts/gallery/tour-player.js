'use strict';

// The native controls work independently. A chapter starts all recordings
// at the same scene, even if they were made from different timelines.
(() => {
  const section = document.getElementById('tours');
  const films = Array.from(section.querySelectorAll('video'));
  const toggle = section.querySelector('#play-all');
  const status = section.querySelector('[role=status]');
  let linked = false;
  let offsets = films.map(() => 0);
  const seeks = new Set();

  function update() {
    toggle.textContent = linked && films.every(video => !video.paused) ? 'Pause all' : 'Play all';
  }

  function seek(video, time) {
    seeks.add(video);
    video.currentTime = time;
  }

  function start(times) {
    offsets = times.map(time => time - times[0]);
    linked = true;
    status.textContent = '';
    films.forEach((video, i) => {
      seek(video, times[i]);
      video.play().catch(error => {
        if (error.name === 'AbortError') return; // a second click paused playback
        linked = false;
        status.textContent = 'Could not play all tours. Use the individual players or download the MP4s.';
        update();
      });
    });
    update();
  }

  for (const button of section.querySelectorAll('[data-times]')) {
    button.addEventListener('click', () => start(button.dataset.times.split(',').map(Number)));
  }
  toggle.addEventListener('click', () => {
    if (linked && films.every(video => !video.paused)) {
      films.forEach(video => video.pause());
    } else {
      const time = films.some(video => video.ended) ? 0 : films[0].currentTime;
      start(offsets.map(offset => time ? Math.max(0, time + offset) : 0));
    }
  });
  for (const video of films) {
    video.addEventListener('play', update);
    video.addEventListener('seeking', () => {
      if (!seeks.has(video)) linked = false;
      update();
    });
    video.addEventListener('seeked', () => seeks.delete(video));
    video.addEventListener('pause', () => {
      if (video.paused) linked = false;
      update();
    });
  }
  // Correct startup skew from separate downloads. A user seeking with the
  // native controls chooses a new position, so leave that player alone.
  const [first, ...others] = films;
  first.addEventListener('timeupdate', () => {
    if (!linked || first.seeking || first.paused || first.readyState < 3) return;
    others.forEach((video, i) => {
      if (video.seeking || video.paused || video.readyState < 3) return;
      const target = first.currentTime + offsets[i + 1];
      if (Math.abs(video.currentTime - target) > .15) seek(video, target);
    });
  });
})();
