'use strict';

const loadingState = document.querySelector('#loading-state');
const errorState = document.querySelector('#error-state');
const successState = document.querySelector('#success-state');
const revealError = document.querySelector('#reveal-error');

function showError(message) {
  loadingState.hidden = true;
  successState.hidden = true;
  revealError.textContent = message;
  errorState.hidden = false;
}

function formatBudget(min, max) {
  const money = (value) => `${Number(value).toLocaleString('es-ES')} €`;
  if (Number(min) === Number(max)) return money(min);
  return `${money(min)} – ${money(max)}`;
}

async function reveal() {
  const params = new URLSearchParams(window.location.search);
  const code = (params.get('code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) {
    showError('No se ha encontrado ningún código en el enlace. Vuelve al inicio e introduce tu código personal.');
    return;
  }

  try {
    const response = await fetch('/api/reveal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'No se pudo consultar el resultado.');

    document.querySelector('#assigned-name').textContent = data.assignedName;
    document.querySelector('#participant-name').textContent = data.participant;
    document.querySelector('#event-title-result').textContent = data.event.title;
    document.querySelector('#budget-result').textContent = formatBudget(data.event.budgetMin, data.event.budgetMax);
    document.querySelector('#date-result').textContent = data.event.date
      ? new Date(`${data.event.date}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })
      : 'Por confirmar';

    loadingState.hidden = true;
    errorState.hidden = true;
    successState.hidden = false;
  } catch (error) {
    showError(error.message);
  }
}

reveal();
