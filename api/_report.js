// Builds the AUCETS analytics report: replays every clip's stored analytics to its end
// (the same data the dashboard plays second by second) and renders an email-safe HTML summary.
// Email clients run no scripts and many drop SVG, so every chart is an HTML table.

const LABEL = {
  phone_at_ear: 'Phone at ear', looking_at_phone: 'Looking at phone', phone_in_hand: 'Phone in hand',
  head_down: 'Head down', leaning_back: 'Leaning back', turned_away: 'Not active', hand_raised: 'Hand raised',
};
const VIEW = { workspace: 'Workspace', classroom: 'Classroom', security: 'Security' };
const C = { blue: '#257de0', orange: '#f47230', ink: '#191919', mute: '#666666', line: '#e5e7eb', soft: '#f4f6f9', brand: '#0b4f8a', track: '#eef2f7' };
const PLURAL = { person: 'people', car: 'cars', motorcycle: 'motorcycles', bus: 'buses', truck: 'trucks', carry: 'carry vans' };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const len = s => { s = Math.max(0, Math.round(s)); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`; };
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const round1 = x => Math.round(x * 10) / 10;

async function getJSON(url, optional) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) { if (optional) return null; throw new Error(`${url} returned ${r.status}`); }
  return r.json();
}

// ---------- analytics: replay each clip's events to the end ----------
function analyse(meta, events, plates, register) {
  const dur = meta.duration_s;
  const cfg = events.find(e => e.type === 'config') || {};
  const occ = events.filter(e => e.type === 'occupancy');
  const counts = occ.map(e => (e.people_count ?? (e.zones || []).reduce((a, z) => a + (z.count || 0), 0)));
  const people = { avg: counts.length ? round1(counts.reduce((a, b) => a + b, 0) / counts.length) : 0, peak: counts.length ? Math.max(...counts) : 0,
    series: occ.map((e, i) => [e.video_t_ms / 1000, counts[i]]) };
  const byId = new Map();
  for (const e of events) if (e.type === 'flag') byId.set(e.flag_id, e);
  const flags = [...byId.values()].map(f => {
    const a = f.started_video_t_ms / 1000, b = (f.ended_video_t_ms ?? dur * 1000) / 1000;
    return { code: f.code, label: LABEL[f.code] || f.code, start: a, end: b, secs: Math.max(0, b - a) };
  }).sort((x, y) => x.start - y.start);
  const zones = (cfg.zones || []).map(z => {
    const s = occ.map(e => (e.zones || []).find(x => x.zone_id === z.zone_id)).filter(Boolean);
    return { name: z.name, share: pct(s.filter(x => x.state !== 'away').length, s.length) };
  });
  const gate = events.filter(e => e.type === 'gate_count');
  const totals = gate.length ? gate[gate.length - 1].totals : null;
  let vehicles = null;
  if (plates && plates.entries) {
    const en = plates.entries;
    vehicles = { total: en.length, cars: en.filter(e => e.vehicle_type === 'car').length, motorcycles: en.filter(e => e.vehicle_type === 'motorcycle').length,
      read: en.filter(e => e.plate).length, list: en.map(e => ({ t: e.entered_s, type: e.vehicle_type, plate: e.plate, conf: e.plate_conf })) };
  }
  // gate register read from the video's on-screen log: plate, vehicle, driver, gate time
  const gatelog = register && register.entries ? register.entries : null;
  return { id: meta.video_id, view: meta.view, title: meta.title, source: meta.source_label, dur, people, flags, zones, totals, vehicles, gatelog };
}

async function collect(base) {
  const data = base.replace(/\/$/, '') + '/data/';
  const index = await getJSON(data + 'index.json');
  const out = [];
  for (const m of index) { // one clip after another, as a full replay would
    const id = encodeURIComponent(m.video_id);
    const events = await getJSON(`${data}${id}/events.json`);
    const plates = await getJSON(`${data}${id}/plates.json`, true);
    const register = await getJSON(`${data}${id}/vehicles.json`, true);
    events.sort((a, b) => a.video_t_ms - b.video_t_ms);
    out.push(analyse(m, events, plates, register));
  }
  return out;
}

// ---------- email-safe charts ----------
const section = (title, intro, body) => `
<tr><td style="padding:28px 32px 4px"><h2 style="margin:0;font-size:19px;color:${C.ink}">${esc(title)}</h2>
${intro ? `<p style="margin:6px 0 0;font-size:13px;color:${C.mute};line-height:1.5">${esc(intro)}</p>` : ''}</td></tr>
<tr><td style="padding:12px 32px 4px">${body}</td></tr>`;
const h3 = t => `<p style="margin:18px 0 8px;font-size:14px;font-weight:bold;color:${C.ink}">${esc(t)}</p>`;

function kpis(items) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${items.map(([v, l]) => `
  <td width="${Math.floor(100 / items.length)}%" style="padding:4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.soft};border-radius:8px">
  <tr><td style="padding:14px 12px 2px;font-size:26px;font-weight:bold;color:${C.ink}">${esc(v)}</td></tr>
  <tr><td style="padding:0 12px 14px;font-size:12px;color:${C.mute}">${esc(l)}</td></tr></table></td>`).join('')}</tr></table>`;
}

// horizontal bars, one series; value text in ink beside the bar
function hbars(rows, { max, unit = '', color = C.blue } = {}) {
  const m = max ?? Math.max(1, ...rows.map(r => r[1]));
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;color:${C.ink}">${rows.map(([label, v, note]) => {
    const w = Math.max(v > 0 ? 1 : 0, Math.round((v / m) * 100));
    return `<tr><td width="34%" style="padding:5px 10px 5px 0;vertical-align:middle">${esc(label)}</td>
    <td style="padding:5px 0;vertical-align:middle"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    ${w ? `<td width="${w}%" height="14" style="background:${color};border-radius:0 4px 4px 0;font-size:0;line-height:0">&nbsp;</td>` : ''}
    <td style="padding-left:8px;font-size:13px;color:${C.ink};white-space:nowrap">${esc(v + unit)}${note ? ` <span style="color:${C.mute}">${esc(note)}</span>` : ''}</td></tr></table></td></tr>`;
  }).join('')}</table>`;
}

// grouped horizontal bars, two series with a legend
function hbars2(rows, names, colors = [C.blue, C.orange]) {
  const m = Math.max(1, ...rows.flatMap(r => [r[1], r[2]]));
  const bar = (v, col) => { const w = Math.max(v > 0 ? 1 : 0, Math.round((v / m) * 100));
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${w ? `<td width="${w}%" height="10" style="background:${col};border-radius:0 4px 4px 0;font-size:0;line-height:0">&nbsp;</td>` : ''}<td style="padding-left:8px;font-size:12px;color:${C.ink};white-space:nowrap">${v}</td></tr></table>`; };
  return `<p style="margin:0 0 6px;font-size:12px;color:${C.mute}">${names.map((n, i) => `<span style="display:inline-block;width:10px;height:10px;background:${colors[i]};border-radius:2px;vertical-align:middle"></span> ${esc(n)}&nbsp;&nbsp;&nbsp;`).join('')}</p>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;color:${C.ink}">${rows.map(([label, a, b]) => `
  <tr><td width="34%" rowspan="2" style="padding:5px 10px 5px 0;vertical-align:middle">${esc(label)}</td><td style="padding:4px 0 1px">${bar(a, colors[0])}</td></tr>
  <tr><td style="padding:1px 0 6px">${bar(b, colors[1])}</td></tr>`).join('')}</table>`;
}

// people over time as columns (step-sampled), single series
function columns(series, dur, { height = 70, cols = 26, color = C.blue } = {}) {
  if (!series.length) return '';
  const vals = Array.from({ length: cols }, (_, i) => {
    const t0 = (i * dur) / cols, t1 = ((i + 1) * dur) / cols;
    const inBin = series.filter(([t]) => t >= t0 && t < t1).map(p => p[1]);
    if (inBin.length) return Math.max(...inBin);
    const prev = series.filter(([t]) => t < t0).pop();
    return prev ? prev[1] : 0;
  });
  const m = Math.max(1, ...vals);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
  <td width="28" valign="top" style="font-size:11px;color:${C.mute};padding-right:4px;text-align:right">${m}</td>
  <td><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-bottom:1px solid ${C.line}"><tr>${vals.map(v => {
    const h = Math.round((v / m) * height);
    // the tallest column is the full height, so the row needs no height of its own
    return `<td valign="bottom" style="padding:0 1px">${h ? `<div style="height:${h}px;background:${color};font-size:0;line-height:0">&nbsp;</div>` : ''}</td>`;
  }).join('')}</tr></table>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="font-size:11px;color:${C.mute};padding-top:3px">0:00</td><td style="font-size:11px;color:${C.mute};padding-top:3px;text-align:right">${mmss(dur)}</td></tr></table></td></tr></table>`;
}

// flags on the clip's time axis: one lane per clip, segments where a flag was open
function lane(flags, dur) {
  const marks = [];
  let t = 0;
  for (const f of flags) {
    const a = Math.max(t, f.start), b = Math.max(a, f.end);
    if (a > t) marks.push([a - t, null]);
    if (b > a) marks.push([b - a, f]);
    t = Math.max(t, b);
  }
  if (t < dur) marks.push([dur - t, null]);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:4px"><tr>${marks.map(([w, f]) =>
    `<td width="${Math.max(0.5, (w / dur) * 100).toFixed(1)}%" height="12" title="${f ? esc(f.label) : ''}" style="background:${f ? C.orange : C.track};font-size:0;line-height:0">&nbsp;</td>`).join('')}</tr></table>`;
}

function table(head, rows) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;color:${C.ink};border-collapse:collapse">
  <tr>${head.map(h => `<td style="padding:6px 8px;border-bottom:1px solid ${C.line};font-size:12px;color:${C.mute};font-weight:bold">${esc(h)}</td>`).join('')}</tr>
  ${rows.map(r => `<tr>${r.map(c => `<td style="padding:6px 8px;border-bottom:1px solid ${C.line}">${c}</td>`).join('')}</tr>`).join('')}</table>`;
}

// ---------- the report ----------
function render(clips, { dashboardUrl, logoUrl, generated }) {
  const by = v => clips.filter(c => c.view === v);
  const allFlags = clips.flatMap(c => c.flags.map(f => ({ ...f, clip: c })));
  const footage = clips.reduce((a, c) => a + c.dur, 0);
  const gates = clips.filter(c => c.totals);
  const crossings = gates.reduce((a, c) => a + Object.values(c.totals.in).reduce((x, y) => x + y, 0) + Object.values(c.totals.out).reduce((x, y) => x + y, 0), 0);
  const road = clips.find(c => c.vehicles);
  const regs = clips.filter(c => c.gatelog);
  const regTotal = regs.reduce((a, c) => a + c.gatelog.length, 0);

  // key findings, written from the numbers
  const find = [];
  for (const c of by('workspace')) {
    const fl = c.flags.length ? `${c.flags.length} flag${c.flags.length > 1 ? 's' : ''} for review (${c.flags.map(f => `${f.label.toLowerCase()} ${len(f.secs)}`).join(', ')})` : 'no flags for review';
    if (c.zones.length === 1) find.push(`<b>${esc(c.title)}</b>: the desk was occupied ${c.zones[0].share}% of the ${len(c.dur)} recording; ${esc(fl)}.`);
    else if (c.zones.length) {
      const busy = c.zones.filter(z => z.share >= 80).length;
      find.push(`<b>${esc(c.title)}</b>: ${busy} of ${c.zones.length} desks were occupied at least 80% of the time; on average ${c.people.avg} people at the marked desks; ${esc(fl)}.`);
    }
  }
  for (const c of by('classroom')) {
    const k = {}; for (const f of c.flags) k[f.label] = (k[f.label] || 0) + 1;
    find.push(`<b>${esc(c.title)}</b>: about ${c.people.avg} people in view on average (peak ${c.people.peak}); ${c.flags.length ? esc(Object.entries(k).map(([l, n]) => `${n} × ${l.toLowerCase()}`).join(', ')) + ' flagged for review' : 'no flags for review'}.`);
  }
  for (const c of gates) {
    const kinds = Object.keys(c.totals.in).filter(k => c.totals.in[k] || c.totals.out[k]);
    find.push(`<b>${esc(c.title)}</b>: ${kinds.map(k => `${c.totals.in[k]} ${PLURAL[k] || k} in, ${c.totals.out[k]} out`).join('; ')}${c.vehicles ? `; ${c.vehicles.total} vehicles logged by the plate reader, ${c.vehicles.read} plates read` : ''}${c.gatelog ? `; ${c.gatelog.length} vehicles in the gate register with plate and driver details` : ''}.`);
  }

  // flags by type across all recordings
  const types = {};
  for (const f of allFlags) { const t = (types[f.label] ||= { n: 0, s: 0 }); t.n++; t.s += f.secs; }
  const typeRows = Object.entries(types).sort((a, b) => b[1].n - a[1].n);

  const ws = by('workspace');
  const deskRows = ws.flatMap(c => c.zones.map(z => [c.zones.length > 1 ? `${c.title} · ${z.name}` : c.title, z.share]));

  const body = [
    section('Executive summary', `All ${clips.length} recordings were run through the analytics from start to end. Every figure below comes from the stored results of those runs.`,
      kpis([[clips.length, 'recordings analysed'], [`${Math.round(footage / 60)} min`, 'footage analysed'], [allFlags.length, 'flags for human review']]) +
      kpis([[crossings, 'gate crossings counted'], [(road ? road.vehicles.total : 0) + regTotal, 'vehicles logged'], [(road ? road.vehicles.read : 0) + regTotal, 'number plates read']])),
    section('Key findings', '', `<ul style="margin:0;padding-left:18px;font-size:14px;line-height:1.6;color:${C.ink}">${find.map(f => `<li style="margin-bottom:6px">${f}</li>`).join('')}</ul>`),
    typeRows.length ? section('Flags for review by type', 'All recordings together. Bar length is the number of flags; the time beside it is how long they lasted in total.',
      hbars(typeRows.map(([l, t]) => [l, t.n, `· ${len(t.s)}`]))) : '',
    section('Workspace: time at desk', 'Share of the recording in which someone was at each marked desk.',
      hbars(deskRows, { max: 100, unit: '%' }) +
      ws.filter(c => c.flags.length || c.zones.length === 1).map(c => h3(`${c.title} · flag timeline (${mmss(c.dur)})`) + lane(c.flags, c.dur) +
        (c.flags.length ? `<div style="height:8px"></div>` + table(['When', 'Flag', 'Length'], c.flags.map(f => [`${mmss(f.start)}–${mmss(f.end)}`, esc(f.label), len(f.secs)])) : `<p style="font-size:13px;color:${C.mute}">No flags.</p>`)).join('')),
    section('People in view over each recording', 'Highest count in each slice of the recording. Counts are approximate; far-away people are often missed.',
      clips.filter(c => c.people.series.length).map(c => h3(`${c.title} · ${VIEW[c.view]} · average ${c.people.avg}, peak ${c.people.peak}`) + columns(c.people.series, c.dur)).join('')),
    by('classroom').length ? section('Classroom', 'Flags raised in each classroom recording.',
      by('classroom').map(c => h3(`${c.title} (${mmss(c.dur)})`) + lane(c.flags, c.dur) + `<div style="height:8px"></div>` +
        (c.flags.length ? hbars(Object.entries(c.flags.reduce((k, f) => (k[f.label] = (k[f.label] || 0) + 1, k), {}))) : `<p style="font-size:13px;color:${C.mute}">No flags.</p>`)).join('')) : '',
    gates.length ? section('Security: entries and exits', 'Line crossings counted at each entrance, per kind.',
      gates.map(c => h3(c.title) + hbars2(Object.keys(c.totals.in).filter(k => c.totals.in[k] || c.totals.out[k]).map(k => [PLURAL[k] || k, c.totals.in[k], c.totals.out[k]]), ['in', 'out'])).join('')) : '',
    road ? section('Vehicle and number plate log', `${road.title}: from the plate reader (ALPR) database.`,
      hbars([['Cars', road.vehicles.cars], ['Motorcycles', road.vehicles.motorcycles], ['Plates read', road.vehicles.read]]) + '<div style="height:12px"></div>' +
      table(['Time', 'Vehicle', 'Number plate'], road.vehicles.list.map(v => [mmss(v.t), esc(v.type), v.plate ? `<b style="font-family:Consolas,monospace">${esc(v.plate)}</b>${v.conf != null && v.conf < 0.6 ? ` <span style="color:${C.mute}">(uncertain)</span>` : ''}` : `<span style="color:${C.mute}">not read</span>`]))) : '',
    ...regs.map(c => section(`Gate register: ${c.title}`, 'Every vehicle at the security check, read from the gate log shown in the video: number plate, vehicle, driver and gate time.',
      hbars(Object.entries(c.gatelog.reduce((k, e) => (k[e.vehicle_type] = (k[e.vehicle_type] || 0) + 1, k), {})).sort((a, b) => b[1] - a[1])) + '<div style="height:12px"></div>' +
      table(['Gate time', 'In / out', 'Vehicle', 'Number plate', 'Driver'], c.gatelog.map(e => [esc(`${e.time}, ${e.date}`), e.direction === 'in' ? 'In' : 'Out', esc(e.vehicle_type),
        `<b style="font-family:Consolas,monospace">${esc(e.plate)}</b>`, esc(e.driver) + (e.driver_id ? ` <span style="color:${C.mute}">(ID ${esc(e.driver_id)})</span>` : '')])))),
    section('Recordings analysed', '', table(['Recording', 'View', 'Length', 'Flags'], clips.map(c => [esc(c.title), VIEW[c.view], mmss(c.dur), String(c.flags.length)]))),
  ].join('');

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AUCETS analytics report</title></head>
<body style="margin:0;padding:0;background:#f1f3f6;font-family:Segoe UI,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f3f6"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="680" cellpadding="0" cellspacing="0" style="width:100%;max-width:680px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:${C.brand};padding:24px 32px;color:#ffffff">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
  <td><p style="margin:0;font-size:13px;opacity:.85">AUCETS monitor · analytics report</p>
  <h1 style="margin:6px 0 0;font-size:24px;color:#ffffff">Recorded clips: analytics overview</h1>
  <p style="margin:6px 0 0;font-size:13px;opacity:.85">Generated ${esc(generated)}</p></td>
  ${logoUrl ? `<td width="56" align="right"><img src="${esc(logoUrl)}" width="48" height="48" alt="CONVSYS" style="border-radius:8px;display:block"></td>` : ''}
  </tr></table></td></tr>
${body}
<tr><td style="padding:24px 32px 8px">${dashboardUrl ? `<a href="${esc(dashboardUrl)}" style="display:inline-block;background:${C.brand};color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold;font-size:14px">Open the live dashboard</a>` : ''}</td></tr>
<tr><td style="padding:12px 32px 28px;font-size:12px;color:${C.mute};line-height:1.5">Flags are prompts for human review, never verdicts. People are not identified; counts are approximate.
Offline replay of recorded clips. Powered by CONVSYS (Pvt) Ltd.</td></tr>
</table></td></tr></table></body></html>`;
}

function text(clips, generated) {
  return [`AUCETS analytics report, generated ${generated}`, '',
    ...clips.map(c => `${c.title} (${VIEW[c.view]}, ${mmss(c.dur)}): ${c.flags.length} flags; people avg ${c.people.avg}, peak ${c.people.peak}` +
      (c.zones.length ? `; at desk ${c.zones.map(z => `${z.name} ${z.share}%`).join(', ')}` : '') +
      (c.vehicles ? `; ${c.vehicles.total} vehicles, ${c.vehicles.read} plates read` : '')), '',
    'Flags are prompts for human review, never verdicts.'].join('\n');
}

async function buildReport(base, opts = {}) {
  const clips = await collect(base);
  const generated = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'long', timeStyle: 'short' }) + ' (PKT)';
  const html = render(clips, { generated, dashboardUrl: opts.dashboardUrl, logoUrl: opts.logoUrl });
  const flags = clips.reduce((a, c) => a + c.flags.length, 0);
  return { html, text: text(clips, generated), subject: `AUCETS analytics report: ${clips.length} recordings, ${flags} flags for review`, clips: clips.length, flags };
}

module.exports = { buildReport };
