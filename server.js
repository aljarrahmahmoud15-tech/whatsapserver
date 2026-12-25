import fs from "node:fs";
import path from "node:path";
import express from "express";
import cors from "cors";
import pino from "pino";
import QRCode from "qrcode";
import qrcodeTerminal from "qrcode-terminal";
import {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeWASocket,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";

const app = express();

const PORT = parseInt(process.env.PORT, 10) || 3000;
const NOTIFY_NUMBER = (process.env.NOTIFY_NUMBER || "923139401824")
  .trim()
  .replace(/[^\d]/g, "");
const SESSION_PATH = process.env.SESSION_PATH?.trim() || "/app/session";
const API_SECRET = process.env.API_SECRET?.trim() || "";
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors(
    ALLOWED_ORIGINS.length > 0
      ? {
          origin(origin, callback) {
            if (!origin || ALLOWED_ORIGINS.includes(origin)) {
              return callback(null, true);
            }
            return callback(new Error("Origin not allowed by CORS"));
          },
        }
      : undefined
  )
);
app.use(express.json({ limit: "64kb" }));

const logger = pino({ level: process.env.LOG_LEVEL?.trim() || "silent" });

let sock = null;
let isClientReady = false;
let connectionStatus = "initializing";
let latestQr = null;
let latestQrAt = null;
let reconnectTimer = null;
let reconnectAttempts = 0;
let isStarting = false;
let shuttingDown = false;

function ensureSessionDir() {
  fs.mkdirSync(SESSION_PATH, { recursive: true });
}

function clearSessionDir() {
  try {
    if (fs.existsSync(SESSION_PATH)) {
      for (const entry of fs.readdirSync(SESSION_PATH)) {
        fs.rmSync(path.join(SESSION_PATH, entry), {
          recursive: true,
          force: true,
        });
      }
    }
  } catch (err) {
    console.error("Failed to clear session directory:", err.message);
  }
}

function getMemoryUsageMB() {
  const mem = process.memoryUsage();
  return {
    rss: Math.round(mem.rss / 1024 / 1024),
    heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
    heapTotal: Math.round(mem.heapTotal / 1024 / 1024),
  };
}

function requireApiSecret(req, res, next) {
  if (!API_SECRET) return next();

  const headerKey =
    req.get("x-api-key") ||
    (req.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const queryKey = typeof req.query.key === "string" ? req.query.key.trim() : "";

  if (headerKey === API_SECRET || queryKey === API_SECRET) {
    return next();
  }

  return res.status(401).json({ error: "Unauthorized" });
}

function scheduleReconnect(delayMs) {
  if (shuttingDown || reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startWhatsApp().catch((err) => {
      console.error("WhatsApp reconnect error:", err.message);
      scheduleReconnect(Math.min(30000, 3000 * ++reconnectAttempts));
    });
  }, delayMs);
}

async function startWhatsApp() {
  if (isStarting || shuttingDown) return;
  isStarting = true;

  try {
    ensureSessionDir();
    connectionStatus = "connecting";
    const { state, saveCreds } = await useMultiFileAuthState(SESSION_PATH);

    let version;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
      console.log(`Using WhatsApp Web version: ${version.join(".")}`);
    } catch (err) {
      console.warn(
        "Could not fetch latest WhatsApp Web version, using bundled default:",
        err.message
      );
    }

    const currentSock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger,
      browser: Browsers.ubuntu("Chrome"),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000,
      keepAliveIntervalMs: 25000,
    });

    sock = currentSock;

    currentSock.ev.on("creds.update", saveCreds);

    currentSock.ev.on("connection.update", (update) => {
      if (sock !== currentSock) return;

      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        latestQr = qr;
        latestQrAt = new Date().toISOString();
        isClientReady = false;
        connectionStatus = "awaiting_qr";
        console.log("Scan this QR code (or open /qr in your browser):");
        qrcodeTerminal.generate(qr, { small: true });
      }

      if (connection === "open") {
        isClientReady = true;
        connectionStatus = "ready";
        latestQr = null;
        latestQrAt = null;
        reconnectAttempts = 0;
        console.log(
          "WhatsApp client is ready.",
          JSON.stringify(getMemoryUsageMB())
        );
      }

      if (connection === "close") {
        isClientReady = false;
        const statusCode =
          lastDisconnect?.error?.output?.statusCode ??
          lastDisconnect?.error?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;

        console.log(
          `WhatsApp connection closed (code=${statusCode ?? "unknown"}, loggedOut=${loggedOut})`
        );

        if (shuttingDown) {
          connectionStatus = "stopped";
          return;
        }

        if (loggedOut) {
          connectionStatus = "logged_out";
          latestQr = null;
          latestQrAt = null;
          clearSessionDir();
          reconnectAttempts = 0;
          scheduleReconnect(3000);
        } else {
          connectionStatus = "reconnecting";
          reconnectAttempts += 1;
          const delay = Math.min(30000, 2000 * reconnectAttempts);
          scheduleReconnect(delay);
        }
      }
    });
  } catch (err) {
    connectionStatus = "error";
    console.error("Failed to start WhatsApp client:", err);
    reconnectAttempts += 1;
    scheduleReconnect(Math.min(30000, 3000 * reconnectAttempts));
  } finally {
    isStarting = false;
  }
}

app.get("/", (req, res) => {
  res.json({
    service: "whatsappserver",
    engine: "baileys",
    ready: isClientReady,
    status: connectionStatus,
    hasQr: Boolean(latestQr),
    qrUrl: "/qr",
    healthUrl: "/health",
    memoryMB: getMemoryUsageMB(),
  });
});

app.get("/health", (req, res) => {
  res.json({
    ready: isClientReady,
    status: connectionStatus,
    hasQr: Boolean(latestQr),
    memoryMB: getMemoryUsageMB(),
  });
});

app.get("/qr", requireApiSecret, async (req, res) => {
  if (isClientReady) {
    return res
      .type("html")
      .send(
        "<!doctype html><html><body style='font-family:sans-serif;text-align:center;padding:40px'><h2>WhatsApp is connected and ready.</h2></body></html>"
      );
  }

  if (!latestQr) {
    return res
      .status(503)
      .type("html")
      .send(
        `<!doctype html><html><head><meta http-equiv="refresh" content="3"></head><body style='font-family:sans-serif;text-align:center;padding:40px'><h2>Waiting for QR code...</h2><p>Status: ${connectionStatus}</p></body></html>`
      );
  }

  try {
    const dataUrl = await QRCode.toDataURL(latestQr, { width: 320, margin: 2 });
    return res.type("html").send(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="refresh" content="20" />
  <title>WhatsApp QR Login</title>
</head>
<body style="font-family:sans-serif;text-align:center;padding:32px;background:#f7f7f7">
  <h2>Scan with WhatsApp</h2>
  <p>Linked Devices &rarr; Link a Device</p>
  <img src="${dataUrl}" alt="WhatsApp QR Code" style="background:#fff;padding:12px;border-radius:12px;box-shadow:0 2px 10px rgba(0,0,0,.1)" />
  <p style="color:#666;font-size:13px">Generated at ${latestQrAt}</p>
</body>
</html>`);
  } catch (err) {
    return res.status(500).json({ error: "Failed to render QR code" });
  }
});

app.post("/send-whatsapp", requireApiSecret, async (req, res) => {
  if (!isClientReady || !sock) {
    return res.status(503).json({
      error: "WhatsApp client not ready.",
      status: connectionStatus,
    });
  }

  const { name, email, subject, message, to } = req.body || {};

  if (!name || !message) {
    return res.status(400).json({
      error: "Name and message are required.",
    });
  }

  const targetDigits = String(to || NOTIFY_NUMBER)
    .trim()
    .replace(/[^\d]/g, "");

  if (!targetDigits) {
    return res.status(400).json({
      error: "No valid recipient phone number configured.",
    });
  }

  const jid = `${targetDigits}@s.whatsapp.net`;
  const text = `📩 New Portfolio Message

👤 Name: ${name}
📧 Email: ${email || "N/A"}
📝 Subject: ${subject || "N/A"}

💬 Message:
${message}`;

  try {
    await sock.sendMessage(jid, { text });
    return res.json({ success: true });
  } catch (err) {
    console.error("Failed to send WhatsApp message:", err);
    return res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

console.log(`Using session path: ${SESSION_PATH}`);
if (!process.env.NOTIFY_NUMBER?.trim()) {
  console.warn(
    `WARNING: NOTIFY_NUMBER env var is not set; falling back to default (${NOTIFY_NUMBER}).`
  );
}

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
  startWhatsApp();
});

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down gracefully...`);
  if (reconnectTimer) clearTimeout(reconnectTimer);
  try {
    sock?.end?.();
  } catch {
    // ignore
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
