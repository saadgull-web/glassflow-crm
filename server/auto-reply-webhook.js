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
        sliding: { baseSqm: 580, minPrice: 1750 },
        hinged: { baseSqm: 580, minPrice: 1750 },
        fixed: { baseSqm: 420, minPrice: 750 },
        walkin: { baseSqm: 480, minPrice: 1100 },
        lshape: { baseSqm: 620, minPrice: 1770 },
        bifold: { baseSqm: 720, minPrice: 2200 },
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

const DESIGN_SPECS = {
  1: { title: '3-Piece Fluted Sliding — Brushed Gold', price: 2200, floor: 1980 },
  2: { title: '1 Fixed + 1 Sliding Door — Brushed Gold', price: 1750, floor: 1580 },
  3: { title: 'Matte Black Framed Walk-In Partition (Small)', price: 750, floor: 680 },
  4: { title: 'Brushed Gold Hinged Partition', price: 1750, floor: 1580 },
  5: { title: '1 Fixed + 1 Sliding — Antique Bronze', price: 1750, floor: 1580 },
  6: { title: 'Box Partition Hinged (100×80 / 100×90)', price: 1770, floor: 1600 },
  7: { title: '1 Fixed + 1 Sliding — Copper Bronze', price: 1750, floor: 1580 },
  8: { title: 'Matte Black Fixed Glass Screen (Large)', price: 1100, floor: 990 },
  9: { title: 'Gold Hinged Partition — Full View', price: 1750, floor: 1580 },
  10: { title: 'Matte Black Hinged Partition', price: 1750, floor: 1580 },
};

function detectDesign(userMsg) {
  const low = userMsg.toLowerCase();
  const numMatch = low.match(/(?:design\s*#?|#)\s*(10|[1-9])\b/);
  if (numMatch && DESIGN_SPECS[Number(numMatch[1])]) {
    const id = Number(numMatch[1]);
    return { id, ...DESIGN_SPECS[id] };
  }
  if (/3[\s-]?piece|three[\s-]?piece|flut|reed|double/.test(low)) return { id: 1, ...DESIGN_SPECS[1] };
  if (/box|corner|l[\s-]?shape|100\s*[x×*]\s*(80|90)/.test(low)) return { id: 6, ...DESIGN_SPECS[6] };
  if (/small\s*fix/.test(low)) return { id: 3, ...DESIGN_SPECS[3] };
  if (/large\s*fix|big\s*fix/.test(low)) return { id: 8, ...DESIGN_SPECS[8] };
  if (/hinge|swing/.test(low)) return { id: 4, ...DESIGN_SPECS[4] };
  if (/sliding|slide/.test(low)) return { id: 2, ...DESIGN_SPECS[2] };
  return null;
}

function buildAutoReply(cfg, text) {
  const cur = cfg.currency || 'AED';
  const low = text.toLowerCase();
  const selected = detectDesign(text);
  const isMulti = /(\b[2-9]\s*(bath|bathroom|shower|washroom|piece)|two\s*bath|three\s*bath|villa|multiple)/.test(low);
  const isBargain = /(expensive|too high|discount|last price|final price|best price|reduce|kam|budget|offer|less|deal)/.test(low);
  const offerMatch = low.match(/(?:budget|offer|pay|aed|dirham|around|max|only)\s*(?:is|of|around|about|:|=|-)?\s*(\d{3,4})|(\d{3,4})\s*(?:aed|dirham|dhs)/);
  const clientOffer = offerMatch ? Number(offerMatch[1] || offerMatch[2]) : null;
  const hasLocation = /(dubai|jvc|marina|barsha|sharjah|ajman|abu dhabi|deira|mirdif|location|pin)/.test(low);

  const parts = [];

  if (isMulti) {
    parts.push(`Salam! For *2+ bathrooms*, we offer a *special package discount* (AED 100–150 off per partition) + FREE laser measurement. Please share your location & Design # for each bathroom!`);
  } else if (isBargain) {
    const ref = selected || { id: 2, ...DESIGN_SPECS[2] };
    if (clientOffer && clientOffer >= ref.price) {
      parts.push(`Perfect! *${cur} ${clientOffer.toLocaleString('en-US')}* works great for *Design #${ref.id}*. Share your location pin to book your FREE measurement!`);
    } else if (clientOffer && clientOffer >= ref.floor) {
      const mid = Math.round((ref.price + clientOffer) / 2 / 10) * 10;
      parts.push(`Thank you for your offer (${cur} ${clientOffer})! Standard rate for *Design #${ref.id}* is *${cur} ${ref.price}*. To confirm your slot today, our special counter-offer is *${cur} ${mid}*. Shall we book your free visit?`);
    } else {
      parts.push(`Thank you for asking! For *Design #${ref.id}*, we use genuine 10mm tempered safety glass + heavy-duty hardware & full warranty. Our best final price our team can offer is *${cur} ${ref.floor}*. Would you like to proceed?`);
    }
  } else if (selected) {
    // Step 2: Quote ONLY the selected design!
    parts.push(`Great choice! ✨ *Design #${selected.id}: ${selected.title}*\n💰 Price: *${cur} ${selected.price.toLocaleString('en-US')}* (supply + installation)`);
    parts.push(`📍 Please share your *Location / Area* (or a quick bathroom photo) to book a FREE laser site measurement!`);
  } else {
    // Step 1: Photo-First! No upfront price dump
    parts.push(`Salam! Thank you for contacting ${cfg.business || 'us'} ✨`);
    if (cfg.automation.includeMedia && Array.isArray(cfg.automation.mediaItems) && cfg.automation.mediaItems.length) {
      const links = cfg.automation.mediaItems.map((m) => `• [${m.type}] ${m.title}: ${m.url}`).join('\n');
      parts.push(`📸 *Please check our 10 real shower glass designs:*\n${links}`);
    }
    parts.push(`Which design do you like? Reply with the *Design Number (#1 to #10)* and I will share the exact price for your bathroom! 😊`);
  }

  if (hasLocation) {
    parts.push('✅ Great! We cover your area for free laser measurement. Share your building/villa number & best visit time!');
  }

  parts.push(`📞 Call/WhatsApp: ${cfg.ownerPhone || '+971 56 784 9171'} | ${cfg.secondaryPhone || '+971 54 171 8435'}`);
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
