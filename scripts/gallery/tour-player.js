'use strict';

// The native controls work independently. A chapter starts both recordings
// at the same scene, even if they were made from different timelines.
(() => {
  const section = document.getElementById('tours');
  const films = Array.from(section.querySelectorAll('video'));
  const toggle = section.querySelector('#play-both');
  const status = section.querySelector('[role=status]');
  let paired = false;
  let offset = 0;
  const seeks = new Set();

  function update() {
    toggle.textContent = paired && films.every(video => !video.paused) ? 'Pause both' : 'Play both';
  }

  function seek(video, time) {
    seeks.add(video);
    video.currentTime = time;
  }

  function start(times) {
    offset = times[1] - times[0];
    paired = true;
    status.textContent = '';
    films.forEach((video, i) => {
      seek(video, times[i]);
      video.play().catch(error => {
        if (error.name === 'AbortError') return; // a second click paused playback
        paired = false;
        status.textContent = 'Could not play both tours. Use the individual players or download the MP4s.';
        update();
      });
    });
    update();
  }

  for (const button of section.querySelectorAll('[data-times]')) {
    button.addEventListener('click', () => start(button.dataset.times.split(',').map(Number)));
  }
  toggle.addEventListener('click', () => {
    if (paired && films.every(video => !video.paused)) {
      films.forEach(video => video.pause());
    } else {
      const time = films.some(video => video.ended) ? 0 : films[0].currentTime;
      start([time, time + (time ? offset : 0)]);
    }
  });
  for (const video of films) {
    video.addEventListener('play', update);
    video.addEventListener('seeking', () => {
      if (!seeks.has(video)) paired = false;
      update();
    });
    video.addEventListener('seeked', () => seeks.delete(video));
    video.addEventListener('pause', () => {
      if (video.paused) paired = false;
      update();
    });
  }
  // Correct startup skew from the two downloads. A user seeking with the
  // native controls chooses a new position, so leave that player alone.
  const [first, second] = films;
  first.addEventListener('timeupdate', () => {
    if (!paired || films.some(video => video.seeking || video.paused || video.readyState < 3)) return;
    const target = first.currentTime + offset;
    if (Math.abs(second.currentTime - target) > .25) seek(second, target);
  });
})();
