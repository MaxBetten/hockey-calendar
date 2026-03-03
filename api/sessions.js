// Hockey Calendar - Acuity Proxy (Vercel Serverless Function)
//
// SETUP:
//   1. Add environment variables in Vercel:
//      Project Settings > Environment Variables
//        ACUITY_USER_ID  =  your Acuity user ID
//        ACUITY_API_KEY  =  your Acuity API key
//
//   2. Update CATEGORY_MAP to match your exact Acuity category
//      names (case-sensitive, left side must match Acuity exactly)
//
//   3. Deploy - done.

const CATEGORY_MAP = {
  "Skills Training":  "skills",
  "Goalie Sessions":  "goalie",
  "Scrimmage":        "scrimmage",
  "Private Lessons":  "private",
  "Open Skate":       "open",
};

const MONTHS_AHEAD  = 2;
const CACHE_SECONDS = 3600;

let memCache = { data: null, expires: 0 };

module.exports = async function(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "public, max-age=" + CACHE_SECONDS);
  if (req.method === "OPTIONS") return res.status(204).end();

  const forceRefresh = req.query.refresh === "1";
  if (!forceRefresh && memCache.data && Date.now() < memCache.expires) {
    return res.status(200).json(Object.assign({}, memCache.data, { cached: true }));
  }

  const userId = process.env.ACUITY_USER_ID;
  const apiKey = process.env.ACUITY_API_KEY;
  if (!userId || !apiKey) {
    return res.status(500).json({ error: "Missing ACUITY_USER_ID or ACUITY_API_KEY.", sessions: [] });
  }

  const auth = Buffer.from(userId + ":" + apiKey).toString("base64");
  const sessions = [], errors = [];

  const dateRanges = [];
  for (let i = 0; i <= MONTHS_AHEAD; i++) {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + i);
    const minDate = d.toISOString().slice(0, 10);
    const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(lastDay);
    dateRanges.push({ minDate, maxDate: d.toISOString().slice(0, 10) });
  }

  await Promise.all(dateRanges.map(async function(range) {
    const url = "https://acuityscheduling.com/api/v1/availability/classes"
      + "?minDate=" + range.minDate + "&maxDate=" + range.maxDate + "&includeUnavailable=false";
    let r;
    try { r = await fetch(url, { headers: { "Authorization": "Basic " + auth } }); }
    catch(e) { errors.push("Network error: " + e.message); return; }
    if (!r.ok) { errors.push("Acuity HTTP " + r.status); return; }
    let classes;
    try { classes = await r.json(); } catch(e) { errors.push("Bad JSON"); return; }
    if (!Array.isArray(classes)) return;
    classes.forEach(function(cls) {
      const type = CATEGORY_MAP[cls.category || ""] || "skills";
      const date = (cls.time || "").slice(0, 10);
      if (!date) return;
      function fmt(iso) { return new Date(iso).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",hour12:true}); }
      const avail = parseInt(cls.slotsAvailable || 0), total = parseInt(cls.slots || 0);
      let spots = "";
      if (total > 0) {
        if (avail === 0) spots = "Full";
        else if (avail <= 3) spots = avail + " spot" + (avail===1?"":"s") + " left";
        else spots = avail + " spots left";
      }
      sessions.push({
        date, type, name: cls.name || "Session",
        time: fmt(cls.time) + " - " + fmt(cls.endTime),
        location: cls.location || "", spots, full: avail === 0,
        url: "https://app.acuityscheduling.com/schedule.php?owner=" + userId
          + "&appointmentType=" + (cls.appointmentTypeID||"")
          + "&calendarID=" + (cls.calendarID||""),
      });
    });
  }));

  sessions.sort(function(a,b){ return (a.date+a.time).localeCompare(b.date+b.time); });
  const payload = { sessions, updated_at: Math.floor(Date.now()/1000), errors, cached: false };
  memCache = { data: payload, expires: Date.now() + CACHE_SECONDS * 1000 };
  return res.status(200).json(payload);
};
