'use strict';

const accessForm = document.querySelector('#access-form');
const accessCode = document.querySelector('#access-code');
const accessError = document.querySelector('#access-error');

accessCode.addEventListener('input', () => {
  accessCode.value = accessCode.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
  accessError.hidden = true;
});

accessForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const code = accessCode.value.trim();
  if (code.length !== 10) {
    accessError.textContent = 'El código debe tener exactamente 10 caracteres.';
    accessError.hidden = false;
    return;
  }
  window.location.href = `/reveal.html?code=${encodeURIComponent(code)}`;
});
