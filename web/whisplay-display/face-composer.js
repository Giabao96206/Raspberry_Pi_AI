(() => {
  const form = document.getElementById('faceComposer');
  const input = document.getElementById('faceTextInput');
  const send = document.getElementById('faceTextSend');
  const main = document.getElementById('textInput');
  if (!form || !input || !send || !main) return;
  const connected = () => { send.disabled = !window.viraInputConnected; };
  const submit = () => {
    if (typeof submitChatText !== 'function' || !submitChatText(input.value)) return;
    input.value = main.value = '';
    input.focus();
  };
  input.value = main.value;
  input.addEventListener('input', () => { main.value = input.value; });
  main.addEventListener('input', () => { input.value = main.value; });
  form.addEventListener('submit', event => { event.preventDefault(); submit(); });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault(); if (!event.repeat) submit();
    }
  });
  window.addEventListener('vira-input-availability', connected);
  window.addEventListener('vira-draft-cleared', () => { input.value = ''; });
  connected();
})();
