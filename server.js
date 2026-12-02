'use strict';

// Servidor Node.js sin dependencias externas.
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || 'cambia-esta-clave';
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'store.json');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_BODY_BYTES = 100 * 1024;

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

function emptyStore() {
  return { event: null, participants: [] };
}

function readStore() {
  try {
    if (!fs.existsSync(DATA_FILE)) return emptyStore();
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (!parsed || !Array.isArray(parsed.participants)) return emptyStore();
    return parsed;
  } catch (error) {
    console.error('No se pudo leer data/store.json:', error.message);
    throw new Error('No se pudieron leer los datos del sorteo. Revisa data/store.json.');
  }
}

function writeStore(store) {
  const tempFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.renameSync(tempFile, DATA_FILE);
}

function hashCode(code) {
  return crypto.createHash('sha256').update(code).digest('hex');
}

function createCode() {
  let code = '';
  for (let i = 0; i < 10; i += 1) {
    code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return code;
}

function createUniqueCodes(count) {
  const result = [];
  const hashes = new Set();
  while (result.length < count) {
    const code = createCode();
    const hash = hashCode(code);
    if (hashes.has(hash)) continue;
    hashes.add(hash);
    result.push({ code, hash });
  }
  return result;
}

// Sattolo genera un ciclo aleatorio: nadie se asigna a sí mismo y cada
// participante aparece exactamente una vez como destinatario.
function createDerangement(items) {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i); // j siempre es menor que i
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function cleanText(value, maxLength) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, maxLength);
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function requireAdmin(req, res) {
  const supplied = req.headers['x-admin-key'] || '';
  const expected = Buffer.from(ADMIN_KEY);
  const actual = Buffer.from(String(supplied));
  const valid = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  if (!valid) {
    sendJson(res, 401, { error: 'Clave de administrador incorrecta.' });
    return false;
  }
  return true;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('La petición es demasiado grande.'));
        req.destroy();
        return;
      }
      body += chunk.toString('utf8');
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('El cuerpo de la petición no contiene JSON válido.'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendJson(res, 400, { error: 'Ruta no válida.' });
    return;
  }

  const requestedPath = decoded === '/' ? '/index.html' : decoded;
  const filePath = path.resolve(PUBLIC_DIR, `.${requestedPath}`);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    sendJson(res, 403, { error: 'Acceso denegado.' });
    return;
  }

  fs.stat(filePath, (statError, stats) => {
    if (statError || !stats.isFile()) {
      sendJson(res, 404, { error: 'Recurso no encontrado.' });
      return;
    }
    const extension = path.extname(filePath).toLowerCase();
    const types = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.ico': 'image/x-icon'
    };
    res.writeHead(200, {
      'Content-Type': types[extension] || 'application/octet-stream',
      'Content-Length': stats.size,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': extension === '.html' ? 'no-cache' : 'public, max-age=3600'
    });
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) sendJson(res, 500, { error: 'No se pudo leer el archivo.' });
      else res.destroy();
    });
    stream.pipe(res);
  });
}

async function handleApi(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/health') {
    sendJson(res, 200, { ok: true, app: 'amigo-invisible-daw' });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/status') {
    if (!requireAdmin(req, res)) return;
    const store = readStore();
    if (!store.event) {
      sendJson(res, 200, { event: null, participants: [], drawn: false });
      return;
    }
    sendJson(res, 200, {
      event: {
        title: store.event.title,
        date: store.event.date,
        budgetMin: store.event.budgetMin,
        budgetMax: store.event.budgetMax,
        createdAt: store.event.createdAt
      },
      participants: store.participants.map((participant) => participant.name),
      drawn: store.participants.length > 0 && store.participants.every((participant) => Boolean(participant.assignedName))
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/draw') {
    if (!requireAdmin(req, res)) return;
    const body = await readJsonBody(req);
    const current = readStore();
    if (current.event && current.participants.length) {
      sendJson(res, 409, { error: 'Ya existe un sorteo. Bórralo antes de crear otro.' });
      return;
    }

    const title = cleanText(body.title, 60) || 'Amigo invisible DAW';
    const date = cleanText(body.date, 30);
    const budgetMin = Number(body.budgetMin);
    const budgetMax = Number(body.budgetMax);
    const rawNames = Array.isArray(body.names) ? body.names : [];
    const names = rawNames.map((name) => cleanText(name, 50)).filter(Boolean);

    if (names.length < 3) {
      sendJson(res, 400, { error: 'Añade al menos 3 participantes.' });
      return;
    }
    if (names.length > 60) {
      sendJson(res, 400, { error: 'El máximo es de 60 participantes.' });
      return;
    }
    const normalized = names.map((name) => name.toLocaleLowerCase('es-ES'));
    if (new Set(normalized).size !== normalized.length) {
      sendJson(res, 400, { error: 'Hay nombres repetidos. Cada participante debe tener un nombre único.' });
      return;
    }

    const validMin = Number.isFinite(budgetMin) && budgetMin >= 0 ? budgetMin : 0;
    const validMax = Number.isFinite(budgetMax) && budgetMax >= validMin ? budgetMax : validMin;
    const recipients = createDerangement(names);
    const codes = createUniqueCodes(names.length);
    const participants = names.map((name, index) => ({
      id: crypto.randomUUID(),
      name,
      tokenHash: codes[index].hash,
      assignedName: recipients[index]
    }));

    const store = {
      event: {
        title,
        date,
        budgetMin: validMin,
        budgetMax: validMax,
        createdAt: new Date().toISOString()
      },
      participants
    };
    writeStore(store);

    // Los códigos en claro se devuelven una sola vez. No se guardan en disco.
    const cards = participants.map((participant, index) => ({
      name: participant.name,
      code: codes[index].code,
      url: `/reveal.html?code=${codes[index].code}`
    }));
    sendJson(res, 201, {
      message: 'Sorteo creado. Guarda y reparte las tarjetas: los códigos solo se muestran esta vez.',
      event: store.event,
      cards
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/reset') {
    if (!requireAdmin(req, res)) return;
    writeStore(emptyStore());
    sendJson(res, 200, { message: 'Sorteo eliminado.' });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/reveal') {
    const body = await readJsonBody(req);
    const code = cleanText(body.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 10) {
      sendJson(res, 400, { error: 'El código debe tener 10 caracteres.' });
      return;
    }
    const store = readStore();
    const participant = store.participants.find((item) => item.tokenHash === hashCode(code));
    if (!participant || !participant.assignedName) {
      sendJson(res, 404, { error: 'Código no válido. Comprueba que lo has escrito correctamente.' });
      return;
    }
    sendJson(res, 200, {
      participant: participant.name,
      assignedName: participant.assignedName,
      event: {
        title: store.event.title,
        date: store.event.date,
        budgetMin: store.event.budgetMin,
        budgetMax: store.event.budgetMax
      }
    });
    return;
  }

  sendJson(res, 404, { error: 'Recurso no encontrado.' });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      serveStatic(req, res, url.pathname);
      return;
    }
    sendJson(res, 405, { error: 'Método no permitido.' });
  } catch (error) {
    console.error('Error procesando petición:', error);
    if (!res.headersSent) sendJson(res, 500, { error: error.message || 'Error interno del servidor.' });
    else res.destroy();
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🎁 Amigo Invisible DAW disponible en http://localhost:${PORT}`);
  if (ADMIN_KEY === 'cambia-esta-clave') {
    console.warn('⚠️  Estás usando la clave de demostración. Cámbiala antes de publicar la web.');
  }
});
