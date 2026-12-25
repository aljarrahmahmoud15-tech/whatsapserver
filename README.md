# Self-Hosted WhatsApp Contact Form Server (Baileys + Docker)

Sends you a WhatsApp message whenever someone submits your portfolio's contact form — lightweight, self-hosted, and designed to run comfortably within Render's 512 MB Free Tier (no Chromium / Puppeteer required).

## Why Baileys

Earlier versions used `whatsapp-web.js` + `puppeteer`, which launches a full Chromium browser and exceeds Render's 512 MB memory limit (causing continuous OOM restarts). This version uses **`@whiskeysockets/baileys`**, connecting directly to WhatsApp Web over WebSockets with ~100–130 MB RAM total.

## Files
- `server.js` — Express + `@whiskeysockets/baileys` server
- `package.json` / `package-lock.json` — lightweight Node.js dependencies
- `Dockerfile` — minimal `node:22-slim` image
- `index.html` — ready-to-open test page with the contact form wired up
- `frontend-example.html` / `portfolio-contact-script.html` — snippets to copy into your site

## Environment Variables
- `NOTIFY_NUMBER` — WhatsApp recipient phone number in international format without `+` (e.g. `9627XXXXXXXX`).
- `SESSION_PATH` — Directory for WhatsApp auth state (default: `/app/session`).
- `API_SECRET` *(optional)* — If set, protects `GET /qr` and `POST /send-whatsapp` via `x-api-key` header, `Authorization: Bearer <secret>`, or `?key=<secret>`.
- `ALLOWED_ORIGINS` *(optional)* — Comma-separated list of allowed CORS origins.
- `PORT` — HTTP port (set automatically by Render, default `3000`).

## Endpoints
- `GET /` — Service status & memory info
- `GET /health` — Health check (`ready`, `status`, `hasQr`, `memoryMB`)
- `GET /qr` — Scannable WhatsApp QR code page (also printed in container logs)
- `POST /send-whatsapp` — Send a contact form message (`{ name, email, subject, message, to? }`)

## Pairing WhatsApp
1. Deploy the service on Render.
2. Open `https://<your-service>.onrender.com/qr` (or check the application logs).
3. Scan the QR code from WhatsApp (**Linked Devices → Link a Device**).
4. Verify `GET /health` returns `"ready": true`.

## Notes
- On Render's Free Tier, the filesystem is ephemeral and the service spins down after inactivity; redeploying or restarting clears `/app/session` and requires re-scanning the QR code unless a Persistent Disk is attached.
