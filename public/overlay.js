// Pop-up windows that close the way a phone app's do: each one adds a history
// step, so swiping back or pressing Back closes it, one level at a time.
(function () {
  const layers = [];
  let leaving = false; // a Back we asked for hasn't happened yet

  // close() puts the screen back as it was. canClose() may refuse, for example
  // to keep unsaved edits.
  function open({ close, canClose }) {
    layers.push({ close, canClose });
    history.pushState({ overlay: layers.length }, '');
  }

  function back(steps = 1) {
    if (leaving || !layers.length) return;
    leaving = true;
    history.go(-Math.min(steps, layers.length));
  }

  // A reload closes every window but leaves their history steps behind, which
  // would swallow the next Back presses. Step back past them.
  if (history.state?.overlay) history.go(-history.state.overlay);

  window.addEventListener('popstate', (e) => {
    leaving = false;
    const depth = e.state?.overlay || 0;
    while (layers.length > depth) {
      const layer = layers[layers.length - 1];
      if (layer.canClose && !layer.canClose()) {
        // Stay open, and put back the history steps just taken
        for (let d = depth + 1; d <= layers.length; d++) history.pushState({ overlay: d }, '');
        return;
      }
      layers.pop();
      layer.close();
    }
  });

  document.addEventListener('click', (e) => {
    if (e.target.closest('.modal-close, .modal-backdrop')) back();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') back();
  });

  // On phones a window can also be dragged down by its top edge
  const phone = window.matchMedia('(max-width: 600px)');
  const GRAB_HEIGHT = 72;
  const CLOSE_AFTER = 110;
  let drag = null;

  document.addEventListener('touchstart', (e) => {
    const sheet = e.target.closest?.('.modal-content');
    if (!sheet || !phone.matches || e.touches.length !== 1 || e.target.closest('button, input, textarea, select, a')) return;
    const y = e.touches[0].clientY;
    if (sheet.scrollTop > 0 || y - sheet.getBoundingClientRect().top > GRAB_HEIGHT) return;
    drag = { sheet, start: y, distance: 0 };
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!drag) return;
    drag.distance = Math.max(0, e.touches[0].clientY - drag.start);
    if (drag.distance === 0) return;
    e.preventDefault(); // move the window rather than scroll it
    drag.sheet.style.animation = 'none'; // the opening animation would override this
    drag.sheet.style.transform = `translateY(${drag.distance}px)`;
  }, { passive: false });

  function endDrag(e) {
    if (!drag) return;
    const { sheet, distance } = drag;
    drag = null;
    sheet.style.transform = '';
    if (e.type === 'touchend' && distance > CLOSE_AFTER) back();
  }
  document.addEventListener('touchend', endDrag);
  document.addEventListener('touchcancel', endDrag);

  window.Overlay = { open, back, closeAll: () => back(layers.length), get depth() { return layers.length; } };
})();
