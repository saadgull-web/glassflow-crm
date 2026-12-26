/**
 * GlassFlow CRM — 24/7 Meta WhatsApp Cloud API Auto-Reply & Follow-Up Server
 *
 * Uses the exact `glassflow-bot-config.json` exported from the GlassFlow CRM app.
 *
 * What it does:
 *  1. Verifies the Meta Webhook (GET /webhook/meta)
 *  2. Receives incoming WhatsApp messages (POST /webhook/meta)
 *  3. Instantly replies with:
 *       - Welcome message + Photo/Video/PDF catalogue links
 *       - Auto-calculated price estimate if customer mentions size/type/price
 *       - Polite request for Location / Area & bathroom photo
 *  4. Tracks last customer reply time and runs a scheduled follow-up loop
 *     (outside Meta's 24-hour customer-care window, WhatsApp requires an
 *      approved Meta Message Template name — configured via env vars below).
 *
 * Zero external npm dependencies required — runs on Node.js 18+!
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT || 3000);
const VERIFY_TOKEN = process.env.META_VERIFY_TOKEN || 'glassflow_verify_2026';
const ACCESS_TOKEN = process.env.META_ACCESS_TOKEN || '';
const PHONE_NUMBER_ID = process.env.META_PHONE_NUMBER_ID || '';
const GRAPH_API_VERSION = process.env.META_GRAPH_VERSION || 'v21.0';
// Approved WhatsApp template name for follow-ups sent >24h after last customer message
const FOLLOWUP_TEMPLATE_NAME = process.env.META_FOLLOWUP_TEMPLATE_NAME || '';
const FOLLOWUP_TEMPLATE_LANG = process.env.META_FOLLOWUP_TEMPLATE_LANG || 'en';

const CONFIG_PATH = process.env.BOT_CONFIG_PATH || path.join(__dirname, 'glassflow-bot-config.json');
const STORE_PATH = path.join(__dirname, 'leads-state.json');

function loadConfig() {
  if (fs.existsSync(CONFIG_PATH)) {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  }
  return {
    business: 'Emerald Shower Glass',
    ownerPhone: '+971 56 784 9171',
    secondaryPhone: '+971 54 171 8435',
    currency: 'AED',
    automation: {
      enabled: true,
      includeMedia: true,
      includeAutoPrice: true,
      askLocation: true,
      mediaItems: [
        { id: 'm1', type: 'Gallery', title: 'Full Photo Catalogue (10 Real Designs)', url: 'https://saadgull-web.github.io/glassflow-crm/gallery.html' },
        { id: 'm2', type: 'Website', title: 'Emerald Builders Official Website', url: 'https://www.emeraldbuildersae.com' }
      ],
      rateCard: {
        sliding: { baseSqm: 520, minPrice: 1100 },
        hinged: { baseSqm: 480, minPrice: 950 },
        fixed: { baseSqm: 360, minPrice: 650 },
        walkin: { baseSqm: 430, minPrice: 850 },
        lshape: { baseSqm: 580, minPrice: 1450 },
        bifold: { baseSqm: 620, minPrice: 1500 },
        mirror: { baseSqm: 290, minPrice: 450 },
      },
      sequence: [
        { id: 'seq1', enabled: true, delayHours: 0 },
        { id: 'seq2', enabled: true, delayHours: 24, template: 'Hi! Just checking if you received our shower glass designs. Please share your location for a free site measurement.' },
        { id: 'seq3', enabled: true, delayHours: 72, template: 'Hi! Following up on your shower glass inquiry. Reply anytime if you would like a quote or visit.' },
      ],
    },
  };
}

function loadStore() {
  if (fs.existsSync(STORE_PATH)) {
    try { return JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')); } catch {}
  }
  return { contacts: {} };
}

function saveStore(store) {
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
}

function calculateEstimate(cfg, userMsg) {
  const low = userMsg.toLowerCase();
  let gType = 'sliding';
  if (/l[\s-]?shape|corner/.test(low)) gType = 'lshape';
  else if (/hinge|swing|frameless/.test(low)) gType = 'hinged';
  else if (/fixed|partition|panel/.test(low)) gType = 'fixed';
  else if (/walk[\s-]?in/.test(low)) gType = 'walkin';
  else if (/fold|bi[\s-]?fold/.test(low)) gType = 'bifold';
  else if (/mirror|led/.test(low)) gType = 'mirror';

  const dimMatch = low.match(/(\d{2,3})\s*[x×*]\s*(\d{2,3})/);
  const w = dimMatch ? Number(dimMatch[1]) : 140;
  const h = dimMatch ? Number(dimMatch[2]) : 200;
  const sqm = (w / 100) * (h / 100);

  let extraSqm = 0;
  if (/frost|acid/.test(low)) extraSqm = 70;
  else if (/bronze|smoke|grey|gray/.test(low)) extraSqm = 85;
  else if (/flut|reed/.test(low)) extraSqm = 140;

  let extraFlat = 0;
  if (/black|matte/.test(low)) extraFlat = 150;
  else if (/gold/.test(low)) extraFlat = 250;

  const rate = (cfg.automation.rateCard && cfg.automation.rateCard[gType]) || { baseSqm: 480, minPrice: 950 };
  const raw = sqm * (Number(rate.baseSqm) + extraSqm) + extraFlat;
  const price = Math.max(Number(rate.minPrice), Math.round(raw / 10) * 10);
  return { gType, w, h, sqm: sqm.toFixed(2), price };
}

function buildAutoReply(cfg, text) {
  const cur = cfg.currency || 'AED';
  const low = text.toLowerCase();
  const parts = [`Salam! Thank you for contacting ${cfg.business || 'us'} ✨`];

  if (cfg.automation.includeMedia && Array.isArray(cfg.automation.mediaItems) && cfg.automation.mediaItems.length) {
    const links = cfg.automation.mediaItems.map((m) => `• [${m.type}] ${m.title}: ${m.url}`).join('\n');
    parts.push(`📸 *Photos & Videos:*\n${links}`);
  }

  if (cfg.automation.includeAutoPrice && (/(\d{2,3})\s*[x×*]\s*(\d{2,3})/.test(low) || /price|rate|cost|quote|how much/.test(low))) {
    const est = calculateEstimate(cfg, text);
    parts.push(`💰 *Estimated Price (${est.gType.toUpperCase()}):*\n• Size: ${est.w}×${est.h} cm (${est.sqm} m²)\n• Estimate: *${cur} ${est.price.toLocaleString('en-US')}* (supply + installation)`);
  }

  const hasLocation = /(dubai|jvc|marina|barsha|sharjah|ajman|abu dhabi|deira|mirdif|location|pin)/.test(low);
  if (cfg.automation.askLocation && !hasLocation) {
    parts.push('📍 For an exact quote & *FREE Site Measurement*, please send:\n1) Your *Location / Area* (or Google Maps pin)\n2) A quick photo of your bathroom\n3) Preferred time for visit');
  } else if (hasLocation) {
    parts.push('✅ Great! We cover your area for free laser measurement. Please share your building/villa number and preferred visit time!');
  }

  return parts.join('\n\n');
}

async function sendWhatsAppText(to, body) {
  if (!ACCESS_TOKEN || !PHONE_NUMBER_ID) {
    console.log(`[DRY-RUN] Would send text to ${to}:\n${body}\n`);
    return { dryRun: true };
  }
  const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: { body },
    }),
  });
  return res.json();
}

async function sendWhatsAppTemplate(to, templateName, langCode, params = []) {
  if (!ACCESS_TOKEN || !PHONE_NUMBER_ID || !templateName) {
    console.log(`[DRY-RUN] Would send approved template "${templateName}" to ${to}`);
    return { dryRun: true };
  }
  const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: {
        name: templateName,
        language: { code: langCode },
        components: params.length ? [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: String(p) })) }] : [],
      },
    }),
  });
  return res.json();
}

// Background Follow-Up Scheduler (checks every 15 minutes)
async function runFollowupScheduler() {
  const cfg = loadConfig();
  if (!cfg.automation?.enabled) return;
  const store = loadStore();
  const now = Date.now();
  const steps = (cfg.automation.sequence || []).filter((s) => s.enabled && s.delayHours > 0);
  let changed = false;

  for (const [phone, contact] of Object.entries(store.contacts)) {
    if (contact.stopped) continue;
    contact.sentSteps = contact.sentSteps || [];
    for (const step of steps) {
      if (contact.sentSteps.includes(step.id)) continue;
      const elapsedHours = (now - contact.firstSeenAt) / 3600000;
      if (elapsedHours >= step.delayHours) {
        const hoursSinceLastReply = (now - contact.lastCustomerMsgAt) / 3600000;
        if (hoursSinceLastReply <= 24) {
          await sendWhatsAppText(phone, (step.template || 'Checking in on your shower glass inquiry!').replace('{name}', contact.name || 'there'));
        } else if (FOLLOWUP_TEMPLATE_NAME) {
          await sendWhatsAppTemplate(phone, FOLLOWUP_TEMPLATE_NAME, FOLLOWUP_TEMPLATE_LANG, [contact.name || 'there']);
        } else {
          console.log(`[SKIP] ${phone} is outside 24h window — set META_FOLLOWUP_TEMPLATE_NAME to send approved template.`);
          continue;
        }
        contact.sentSteps.push(step.id);
        changed = true;
      }
    }
  }
  if (changed) saveStore(store);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  // Health check
  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'GlassFlow Meta Auto-Reply Webhook' }));
    return;
  }

  // Meta Webhook Verification
  if (req.method === 'GET' && url.pathname === '/webhook/meta') {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');
    if (mode === 'subscribe' && token === VERIFY_TOKEN) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(challenge || '');
    } else {
      res.writeHead(403);
      res.end('Forbidden');
    }
    return;
  }

  // Incoming Meta Webhook Event
  if (req.method === 'POST' && url.pathname === '/webhook/meta') {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', async () => {
      res.writeHead(200);
      res.end('EVENT_RECEIVED');
      try {
        const body = JSON.parse(raw || '{}');
        const cfg = loadConfig();
        if (!cfg.automation?.enabled) return;

        const entries = body.entry || [];
        for (const entry of entries) {
          for (const change of entry.changes || []) {
            const val = change.value || {};
            const messages = val.messages || [];
            const contactsMeta = val.contacts || [];
            for (const msg of messages) {
              const from = msg.from;
              const text = msg.text?.body || '';
              if (!from) continue;

              const store = loadStore();
              const isNew = !store.contacts[from];
              const profileName = contactsMeta[0]?.profile?.name || '';
              store.contacts[from] = {
                name: profileName || store.contacts[from]?.name || '',
                firstSeenAt: store.contacts[from]?.firstSeenAt || Date.now(),
                lastCustomerMsgAt: Date.now(),
                sentSteps: store.contacts[from]?.sentSteps || [],
                stopped: false,
              };
              saveStore(store);

              if (isNew || /price|photo|video|pic|quote|rate|cost|size|location/i.test(text)) {
                const reply = buildAutoReply(cfg, text);
                await sendWhatsAppText(from, reply);
              }
            }
          }
        }
      } catch (err) {
        console.error('Webhook handling error:', err);
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

server.listen(PORT, () => {
  console.log(`GlassFlow Auto-Reply Webhook running on http://localhost:${PORT}`);
  setInterval(runFollowupScheduler, 15 * 60 * 1000);
});
