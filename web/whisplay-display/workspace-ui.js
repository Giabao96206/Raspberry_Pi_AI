(() => {
  const stage = document.getElementById('faceStage');
  const welcome = document.getElementById('faceWelcome');
  const quickInput = document.getElementById('faceTextInput');
  function modeChanged(mode) {
    document.querySelectorAll('[data-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === mode)));
  }
  document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('vira-display-mode', {detail:button.dataset.view}));
  }));
  window.addEventListener('vira-mode-changed', e => modeChanged(e.detail));
  modeChanged(document.body.classList.contains('face-mode') ? 'face' : 'chat');
  // Suggestions only fill the draft. The person still decides whether to send it.
  document.querySelectorAll('[data-prompt]').forEach(button => button.addEventListener('click', () => {
    quickInput.value = button.dataset.prompt;
    quickInput.dispatchEvent(new Event('input', {bubbles:true}));
    quickInput.focus();
  }));
  function stateChanged(data = {}) {
    const status = data.status || 'starting';
    const label = ['offline','error'].includes(status) ? 'Đang kết nối lại' : status === 'starting' ? 'Đang kết nối' : 'Đã kết nối';
    const state = ['offline','error','starting'].includes(status) ? 'connecting' : 'online';
    document.querySelectorAll('[data-connection-label]').forEach(node => { node.textContent = label; });
    document.querySelectorAll('[data-connection-state]').forEach(node => { node.dataset.connectionState = state; });
  }
  window.addEventListener('vira-face-state', e => stateChanged(e.detail));
  stateChanged(window.viraFaceState);
  function transcriptChanged(event = {}) {
    if (['turn','snapshot','start'].includes(event.phase)) {
      if (event.phase === 'start' && !event.turn) return;
      const active = Boolean(event.turn);
      welcome.hidden = active;
      stage.classList.toggle('has-active-turn', active);
    } else if (['clear','stop'].includes(event.phase)) {
      welcome.hidden = false; stage.classList.remove('has-active-turn');
    }
  }
  window.addEventListener('vira-speech-visual', e => transcriptChanged(e.detail));
  if (window.viraSpeechVisual) transcriptChanged(window.viraSpeechVisual);
  function updateDate() {
    const date = new Intl.DateTimeFormat('vi-VN', {weekday:'long',day:'numeric',month:'long'}).format(new Date());
    document.querySelectorAll('[data-workspace-date]').forEach(node => { node.textContent = date; });
  }
  updateDate(); const clock = setInterval(updateDate, 60000);
  window.addEventListener('pagehide', () => clearInterval(clock), {once:true});
})();
