'use strict';

const loginPanel = document.querySelector('#login-panel');
const loginForm = document.querySelector('#login-form');
const loginError = document.querySelector('#login-error');
const dashboard = document.querySelector('#dashboard');
const drawForm = document.querySelector('#draw-form');
const drawError = document.querySelector('#draw-error');
const cardsSection = document.querySelector('#cards-section');
const cardsGrid = document.querySelector('#cards-grid');
const existingEvent = document.querySelector('#existing-event');
const participantsInput = document.querySelector('#participants');
const participantCount = document.querySelector('#participant-count');
const drawButton = document.querySelector('#draw-button');
const resetButton = document.querySelector('#reset-button');
const downloadPdfButton = document.querySelector('#download-pdf-button');
const pdfStatus = document.querySelector('#pdf-status');

let generatedCards = [];
let generatedEvent = null;

let adminKey = sessionStorage.getItem('secretSantaAdminKey') || '';

function showMessage(element, message) {
  element.textContent = message;
  element.hidden = false;
}

function showPdfStatus(message, isError = false) {
  pdfStatus.textContent = message;
  pdfStatus.hidden = false;
  pdfStatus.classList.toggle('form-error', isError);
}

function hideMessage(element) {
  element.hidden = true;
  element.textContent = '';
}

async function adminFetch(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-admin-key': adminKey,
      ...(options.headers || {})
    }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Ha ocurrido un error.');
  return data;
}

function countParticipants() {
  const names = participantsInput.value.split('\n').map((name) => name.trim()).filter(Boolean);
  participantCount.textContent = `${names.length} / 60`;
  participantCount.classList.toggle('counter-over', names.length > 60);
}
participantsInput.addEventListener('input', countParticipants);

function renderCards(cards) {
  cardsGrid.replaceChildren();
  cards.forEach((card, index) => {
    const article = document.createElement('article');
    article.className = 'access-card';

    const top = document.createElement('div');
    top.className = 'access-card-top';
    const serial = document.createElement('span');
    serial.textContent = `ACCESS TICKET / ${String(index + 1).padStart(2, '0')}`;
    const stamp = document.createElement('span');
    stamp.className = 'ticket-stamp';
    stamp.textContent = 'PRIVATE';
    top.append(serial, stamp);

    const label = document.createElement('span');
    label.className = 'ticket-label';
    label.textContent = 'ENTREGAR A';
    const name = document.createElement('h3');
    name.textContent = card.name;
    const codeLabel = document.createElement('span');
    codeLabel.className = 'ticket-label';
    codeLabel.textContent = 'CÓDIGO PERSONAL';
    const code = document.createElement('div');
    code.className = 'ticket-code';
    code.textContent = card.code;
    const qrNote = document.createElement('p');
    qrNote.className = 'ticket-link';
    qrNote.textContent = 'QR PERSONAL INCLUIDO EN EL PDF';
    const link = document.createElement('p');
    link.className = 'ticket-link';
    link.textContent = `${window.location.origin}${card.url}`;
    const copyButton = document.createElement('button');
    copyButton.className = 'button button-small button-secondary';
    copyButton.type = 'button';
    copyButton.textContent = 'Copiar enlace ↗';
    copyButton.addEventListener('click', async () => {
      const fullUrl = `${window.location.origin}${card.url}`;
      try {
        await navigator.clipboard.writeText(fullUrl);
        copyButton.textContent = 'Enlace copiado ✓';
      } catch {
        copyButton.textContent = 'No se pudo copiar';
      }
    });
    const divider = document.createElement('div');
    divider.className = 'ticket-divider';
    const footer = document.createElement('div');
    footer.className = 'ticket-footer';
    footer.textContent = 'SECRET/SANTA · DAW 2026';
    article.append(top, label, name, codeLabel, code, qrNote, link, copyButton, divider, footer);
    cardsGrid.append(article);
  });
}

function showExistingEvent(status) {
  existingEvent.hidden = false;
  existingEvent.replaceChildren();
  const header = document.createElement('div');
  header.className = 'existing-header';
  const titleWrap = document.createElement('div');
  const label = document.createElement('span');
  label.className = 'panel-index';
  label.textContent = 'ACTIVE EVENT';
  const title = document.createElement('h3');
  title.textContent = status.event.title;
  titleWrap.append(label, title);
  const drawn = document.createElement('span');
  drawn.className = 'admin-indicator';
  drawn.textContent = status.drawn ? 'DRAW COMPLETED ✓' : 'WAITING';
  header.append(titleWrap, drawn);
  const detail = document.createElement('p');
  detail.className = 'panel-description';
  detail.textContent = `${status.participants.length} participantes · Presupuesto: ${status.event.budgetMin}–${status.event.budgetMax} € · Fecha: ${status.event.date || 'Sin definir'}`;
  const info = document.createElement('p');
  info.className = 'field-note';
  info.textContent = 'Por seguridad, el panel no recupera los códigos ni muestra los emparejamientos. Si has perdido las tarjetas, puedes eliminar este sorteo y crear uno nuevo.';
  existingEvent.append(header, detail, info);
  drawForm.querySelectorAll('input, textarea, button').forEach((field) => { field.disabled = true; });
  drawButton.textContent = 'Sorteo ya realizado';
}

async function loadStatus() {
  const status = await adminFetch('/api/admin/status');
  if (status.event) showExistingEvent(status);
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  hideMessage(loginError);
  adminKey = document.querySelector('#admin-key').value;
  try {
    await adminFetch('/api/admin/status');
    sessionStorage.setItem('secretSantaAdminKey', adminKey);
    loginPanel.hidden = true;
    dashboard.hidden = false;
    await loadStatus();
  } catch (error) {
    showMessage(loginError, error.message);
  }
});

if (adminKey) {
  document.querySelector('#admin-key').value = adminKey;
  adminFetch('/api/admin/status').then(() => {
    loginPanel.hidden = true;
    dashboard.hidden = false;
    loadStatus().catch((error) => showMessage(drawError, error.message));
  }).catch(() => {
    sessionStorage.removeItem('secretSantaAdminKey');
    adminKey = '';
  });
}

// Se mantiene visible el recuento desde el primer momento.
countParticipants();

drawForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  hideMessage(drawError);
  const names = participantsInput.value.split('\n').map((name) => name.trim()).filter(Boolean);
  if (names.length < 3) return showMessage(drawError, 'Añade al menos 3 participantes.');
  if (names.length > 60) return showMessage(drawError, 'El máximo es de 60 participantes.');
  if (new Set(names.map((name) => name.toLocaleLowerCase('es-ES'))).size !== names.length) {
    return showMessage(drawError, 'Hay nombres repetidos. Revisa la lista.');
  }

  drawButton.disabled = true;
  drawButton.textContent = 'Ejecutando algoritmo...';
  try {
    const result = await adminFetch('/api/admin/draw', {
      method: 'POST',
      body: JSON.stringify({
        title: document.querySelector('#event-title').value,
        budgetMin: document.querySelector('#budget-min').value,
        budgetMax: document.querySelector('#budget-max').value,
        date: document.querySelector('#event-date').value,
        names
      })
    });
    generatedCards = result.cards;
    generatedEvent = result.event;
    renderCards(result.cards);
    downloadPdfButton.disabled = false;
    downloadPdfButton.textContent = 'Descargar PDF con QR ↓';
    pdfStatus.hidden = true;
    cardsSection.hidden = false;
    existingEvent.hidden = true;
    drawForm.querySelectorAll('input, textarea, button').forEach((field) => { field.disabled = true; });
    drawButton.textContent = 'Sorteo completado ✓';
    cardsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    showMessage(drawError, error.message);
    drawButton.disabled = false;
    drawButton.innerHTML = 'Generar sorteo <span>⤨</span>';
  }
});

downloadPdfButton.addEventListener('click', async () => {
  if (!generatedCards.length) {
    showPdfStatus('No hay tarjetas disponibles. Realiza el sorteo antes de descargar el PDF.', true);
    return;
  }
  downloadPdfButton.disabled = true;
  downloadPdfButton.textContent = 'Generando PDF...';
  pdfStatus.hidden = true;
  try {
    const response = await fetch('/api/admin/cards.pdf', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-key': adminKey
      },
      body: JSON.stringify({ cards: generatedCards, event: generatedEvent })
    });
    if (!response.ok) {
      let message = 'No se ha podido generar el PDF.';
      try {
        const data = await response.json();
        message = data.error || message;
      } catch { /* respuesta inesperada */ }
      throw new Error(message);
    }
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = 'secret-santa-tarjetas.pdf';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    showPdfStatus('PDF descargado. Contiene una tarjeta con QR por participante. Reparte cada tarjeta individualmente.');
  } catch (error) {
    showPdfStatus(error.message, true);
  } finally {
    downloadPdfButton.disabled = false;
    downloadPdfButton.textContent = 'Descargar PDF con QR ↓';
  }
});

resetButton.addEventListener('click', async () => {
  const accepted = window.confirm('¿Seguro que quieres eliminar el sorteo? Se borrarán todos los códigos y resultados.');
  if (!accepted) return;
  try {
    await adminFetch('/api/admin/reset', { method: 'POST', body: '{}' });
    window.location.reload();
  } catch (error) {
    window.alert(error.message);
  }
});
