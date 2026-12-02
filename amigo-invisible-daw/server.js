'use strict';

require('dotenv').config();

const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { Pool } = require('pg');
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const DATABASE_URL = process.env.DATABASE_URL || '';
const APP_URL = (process.env.APP_URL || '').replace(/\/+$/, '');
const PUBLIC_DIR = path.join(__dirname, 'public');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_BODY_BYTES = 250 * 1024;

if (!DATABASE_URL) {
  console.error('Falta DATABASE_URL. Configura la URL interna de PostgreSQL en las variables de entorno.');
  process.exit(1);
}
if (!ADMIN_KEY || ADMIN_KEY.length < 12) {
  console.error('Falta ADMIN_KEY o es demasiado corta. Configura una clave privada de al menos 12 caracteres.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  ...(process.env.PGSSL === 'require' ? { ssl: { rejectUnauthorized: false } } : {})
});

pool.on('error', (error) => {
  console.error('Error inesperado en una conexión PostgreSQL inactiva:', error.message);
});

async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS events (
      id UUID PRIMARY KEY,
      title VARCHAR(60) NOT NULL,
      event_date VARCHAR(30) NOT NULL DEFAULT '',
      budget_min NUMERIC(10,2) NOT NULL DEFAULT 0,
      budget_max NUMERIC(10,2) NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS participants (
      id UUID PRIMARY KEY,
      event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      position SMALLINT NOT NULL,
      name VARCHAR(50) NOT NULL,
      code_hash CHAR(64) NOT NULL UNIQUE,
      assigned_participant_id UUID REFERENCES participants(id) DEFERRABLE INITIALLY DEFERRED,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (event_id, position),
      UNIQUE (event_id, name)
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS participants_event_id_idx ON participants(event_id)');
  await pool.query('CREATE INDEX IF NOT EXISTS participants_code_hash_idx ON participants(code_hash)');
  console.log('PostgreSQL listo: tablas comprobadas/creadas.');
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

// Sattolo crea un ciclo aleatorio: nadie recibe su propio nombre y cada
// participante aparece exactamente una vez como destinatario.
function createDerangement(items) {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function cleanText(value, maxLength) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, maxLength);
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store, max-age=0',
    'Pragma': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  });
  res.end(body);
}

function requireAdmin(req, res) {
  const supplied = String(req.headers['x-admin-key'] || '');
  const expected = Buffer.from(ADMIN_KEY);
  const actual = Buffer.from(supplied);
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

function publicBaseUrl(req) {
  if (APP_URL) return APP_URL;
  const host = String(req.headers.host || 'localhost:3000');
  const safeHost = /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(host) ? host : 'localhost:3000';
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const protocol = forwardedProto === 'http' || forwardedProto === 'https'
    ? forwardedProto
    : (safeHost.startsWith('localhost') ? 'http' : 'https');
  return `${protocol}://${safeHost}`;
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
      'Referrer-Policy': 'no-referrer',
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

function pdfText(doc, value, x, y, width, options = {}) {
  doc.text(String(value ?? ''), x, y, { width, ...options });
}

async function buildCardsPdf(cards, event, baseUrl, res) {
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const marginX = 29;
  const marginY = 28;
  const columnGap = 11;
  const rowGap = 9;
  const columns = 2;
  const rows = 4;
  const cardWidth = (pageWidth - marginX * 2 - columnGap) / columns;
  const cardHeight = (pageHeight - marginY * 2 - rowGap * (rows - 1)) / rows;

  const qrImages = await Promise.all(cards.map(async (card) => {
    const revealUrl = `${baseUrl}/reveal.html?code=${encodeURIComponent(card.code)}`;
    return QRCode.toBuffer(revealUrl, {
      type: 'png',
      errorCorrectionLevel: 'Q',
      margin: 1,
      width: 300,
      color: { dark: '#101827', light: '#FFFFFF' }
    });
  }));

  const doc = new PDFDocument({ size: 'A4', margin: 0, compress: true, info: {
    Title: 'Tarjetas privadas - Secret/Santa DAW',
    Author: 'Secret/Santa DAW',
    Subject: 'Tarjetas individuales con código QR'
  }});

  res.writeHead(200, {
    'Content-Type': 'application/pdf',
    'Content-Disposition': 'attachment; filename="secret-santa-tarjetas.pdf"',
    'Cache-Control': 'no-store, max-age=0',
    'Pragma': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  });
  doc.pipe(res);

  const drawCard = (card, index, x, y, qrBuffer) => {
    const inner = 14;
    const qrSize = 69;
    const qrX = x + cardWidth - inner - qrSize;
    const qrY = y + 51;
    const textWidth = cardWidth - (inner * 2) - qrSize - 12;

    // Marco y fondo para recortar las tarjetas después de imprimirlas.
    doc.save();
    doc.roundedRect(x + 2, y + 2, cardWidth - 4, cardHeight - 4, 5)
      .lineWidth(0.75)
      .dash(3, { space: 2 })
      .strokeColor('#8A96A8')
      .stroke();
    doc.undash();

    doc.font('Helvetica').fontSize(7.2).fillColor('#667085');
    pdfText(doc, `ACCESS TICKET / ${String(index + 1).padStart(2, '0')}`, x + inner, y + 15, cardWidth - 92);
    doc.roundedRect(x + cardWidth - 61, y + 11, 45, 14, 3).lineWidth(0.6).strokeColor('#77B9A5').stroke();
    doc.font('Helvetica-Bold').fontSize(6.5).fillColor('#18765B');
    pdfText(doc, 'PRIVATE', x + cardWidth - 57, y + 15, 37, { align: 'center' });

    doc.moveTo(x + inner, y + 35).lineTo(x + cardWidth - inner, y + 35).lineWidth(0.5).strokeColor('#E1E6ED').stroke();

    doc.font('Helvetica-Bold').fontSize(7).fillColor('#6B7280');
    pdfText(doc, 'ENTREGAR A', x + inner, y + 47, textWidth);
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#111827');
    pdfText(doc, card.name, x + inner, y + 60, textWidth, { height: 34, ellipsis: true, lineGap: 1 });

    doc.font('Helvetica-Bold').fontSize(7).fillColor('#6B7280');
    pdfText(doc, 'CÓDIGO PERSONAL', x + inner, y + 103, textWidth);
    doc.font('Courier-Bold').fontSize(12).fillColor('#087C86');
    pdfText(doc, card.code, x + inner, y + 116, textWidth, { characterSpacing: 0.6 });

    const revealUrl = `${baseUrl}/reveal.html?code=${encodeURIComponent(card.code)}`;
    doc.font('Helvetica').fontSize(5.8).fillColor('#667085');
    pdfText(doc, revealUrl, x + inner, y + 139, textWidth, { height: 22, lineGap: 1, ellipsis: true });

    doc.image(qrBuffer, qrX, qrY, { fit: [qrSize, qrSize] });
    doc.font('Helvetica-Bold').fontSize(5.7).fillColor('#087C86');
    pdfText(doc, 'ESCANEA PARA ABRIR', qrX - 2, qrY + qrSize + 4, qrSize + 4, { align: 'center' });

    doc.moveTo(x + inner, y + cardHeight - 29).lineTo(x + cardWidth - inner, y + cardHeight - 29)
      .lineWidth(0.5).strokeColor('#D5DCE5').stroke();
    doc.font('Helvetica-Bold').fontSize(6.4).fillColor('#475467');
    pdfText(doc, `${cleanText(event.title, 60).toUpperCase()}  |  DAW 2026`, x + inner, y + cardHeight - 20, cardWidth - inner * 2, { align: 'center', ellipsis: true });
    doc.restore();
  };

  cards.forEach((card, index) => {
    const pageIndex = Math.floor(index / (columns * rows));
    const positionInPage = index % (columns * rows);
    if (index > 0 && positionInPage === 0) doc.addPage({ size: 'A4', margin: 0 });
    const col = positionInPage % columns;
    const row = Math.floor(positionInPage / columns);
    const x = marginX + col * (cardWidth + columnGap);
    const y = marginY + row * (cardHeight + rowGap);
    drawCard(card, index, x, y, qrImages[index]);
  });

  doc.end();
}

async function handleApi(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/health') {
    try {
      await pool.query('SELECT 1');
      sendJson(res, 200, { ok: true, database: 'connected', app: 'amigo-invisible-daw' });
    } catch (error) {
      console.error('Health check PostgreSQL:', error.message);
      sendJson(res, 503, { ok: false, database: 'unavailable' });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/status') {
    if (!requireAdmin(req, res)) return;
    const eventResult = await pool.query(`
      SELECT id, title, event_date, budget_min, budget_max, created_at
      FROM events ORDER BY created_at DESC LIMIT 1
    `);
    if (eventResult.rowCount === 0) {
      sendJson(res, 200, { event: null, participants: [], drawn: false });
      return;
    }
    const event = eventResult.rows[0];
    const participantResult = await pool.query(`
      SELECT name, (assigned_participant_id IS NOT NULL) AS assigned
      FROM participants WHERE event_id = $1 ORDER BY position ASC
    `, [event.id]);
    sendJson(res, 200, {
      event: {
        title: event.title,
        date: event.event_date,
        budgetMin: Number(event.budget_min),
        budgetMax: Number(event.budget_max),
        createdAt: event.created_at
      },
      participants: participantResult.rows.map((participant) => participant.name),
      drawn: participantResult.rowCount > 0 && participantResult.rows.every((participant) => participant.assigned)
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/draw') {
    if (!requireAdmin(req, res)) return;
    const body = await readJsonBody(req);
    const title = cleanText(body.title, 60) || 'Amigo invisible DAW';
    const eventDate = cleanText(body.date, 30);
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
    if (!Number.isFinite(budgetMin) || !Number.isFinite(budgetMax) || budgetMin < 0 || budgetMax < budgetMin) {
      sendJson(res, 400, { error: 'Revisa el presupuesto mínimo y máximo.' });
      return;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Evita que dos administradores creen dos sorteos al mismo tiempo.
      await client.query('SELECT pg_advisory_xact_lock($1)', [2026120201]);
      const existing = await client.query('SELECT id FROM events LIMIT 1');
      if (existing.rowCount > 0) {
        await client.query('ROLLBACK');
        sendJson(res, 409, { error: 'Ya existe un sorteo. Elimínalo antes de crear otro.' });
        return;
      }

      const eventId = crypto.randomUUID();
      await client.query(`
        INSERT INTO events (id, title, event_date, budget_min, budget_max)
        VALUES ($1, $2, $3, $4, $5)
      `, [eventId, title, eventDate, budgetMin, budgetMax]);

      const ids = names.map(() => crypto.randomUUID());
      const codes = createUniqueCodes(names.length);
      const recipientOrder = createDerangement(names.map((_, index) => index));

      for (let index = 0; index < names.length; index += 1) {
        await client.query(`
          INSERT INTO participants (id, event_id, position, name, code_hash)
          VALUES ($1, $2, $3, $4, $5)
        `, [ids[index], eventId, index + 1, names[index], codes[index].hash]);
      }
      for (let index = 0; index < names.length; index += 1) {
        await client.query(
          'UPDATE participants SET assigned_participant_id = $1 WHERE id = $2',
          [ids[recipientOrder[index]], ids[index]]
        );
      }
      await client.query('COMMIT');

      const cards = names.map((name, index) => ({
        name,
        code: codes[index].code,
        url: `/reveal.html?code=${codes[index].code}`
      }));
      sendJson(res, 201, {
        message: 'Sorteo creado. Descarga el PDF y reparte cada tarjeta de forma individual. Los códigos solo se muestran esta vez.',
        event: { title, date: eventDate, budgetMin, budgetMax },
        cards
      });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/cards.pdf') {
    if (!requireAdmin(req, res)) return;
    const body = await readJsonBody(req);
    const cards = Array.isArray(body.cards) ? body.cards : [];
    if (cards.length < 3 || cards.length > 60) {
      sendJson(res, 400, { error: 'No se han recibido entre 3 y 60 tarjetas.' });
      return;
    }
    const normalizedCards = cards.map((card) => ({
      name: cleanText(card?.name, 50),
      code: cleanText(card?.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, '')
    }));
    if (normalizedCards.some((card) => !card.name || card.code.length !== 10)) {
      sendJson(res, 400, { error: 'Hay una tarjeta con nombre o código no válido.' });
      return;
    }
    const event = {
      title: cleanText(body.event?.title, 60) || 'Amigo invisible DAW'
    };
    try {
      await buildCardsPdf(normalizedCards, event, publicBaseUrl(req), res);
    } catch (error) {
      console.error('Error generando PDF:', error);
      if (!res.headersSent) sendJson(res, 500, { error: 'No se ha podido generar el PDF. Inténtalo de nuevo.' });
      else res.destroy();
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/reset') {
    if (!requireAdmin(req, res)) return;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1)', [2026120201]);
      await client.query('DELETE FROM events');
      await client.query('COMMIT');
      sendJson(res, 200, { message: 'Sorteo eliminado.' });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/reveal') {
    const body = await readJsonBody(req);
    const code = cleanText(body.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 10) {
      sendJson(res, 400, { error: 'El código debe tener 10 caracteres.' });
      return;
    }
    const result = await pool.query(`
      SELECT giver.name AS participant,
             recipient.name AS assigned_name,
             e.title,
             e.event_date,
             e.budget_min,
             e.budget_max
      FROM participants giver
      JOIN participants recipient ON recipient.id = giver.assigned_participant_id
      JOIN events e ON e.id = giver.event_id
      WHERE giver.code_hash = $1
      LIMIT 1
    `, [hashCode(code)]);
    if (result.rowCount === 0) {
      sendJson(res, 404, { error: 'Código no válido. Comprueba que lo has escaneado o escrito correctamente.' });
      return;
    }
    const participant = result.rows[0];
    sendJson(res, 200, {
      participant: participant.participant,
      assignedName: participant.assigned_name,
      event: {
        title: participant.title,
        date: participant.event_date,
        budgetMin: Number(participant.budget_min),
        budgetMax: Number(participant.budget_max)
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
    if (!res.headersSent) sendJson(res, 500, { error: 'Error interno del servidor. Revisa los logs del servicio.' });
    else res.destroy();
  }
});

async function start() {
  try {
    await initializeDatabase();
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`Secret/Santa DAW escuchando en el puerto ${PORT}.`);
      console.log('Base de datos PostgreSQL conectada.');
    });
  } catch (error) {
    console.error('No se pudo iniciar la aplicación:', error);
    process.exit(1);
  }
}

process.on('SIGTERM', async () => {
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
});

start();
