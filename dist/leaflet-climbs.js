// src/leaflet-climbs.js
import { Control, DivIcon, DomEvent, LayerGroup, Marker, Polyline, Util, version } from "leaflet";

// src/find.js
var EARTH_KM = 6371;
var rad = (deg) => deg * Math.PI / 180;
var round = (n, d = 0) => Math.round(n * 10 ** d) / 10 ** d;
function distanceKm(a, b) {
  const x = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(x)));
}
function parseTrack(text) {
  const number = (s) => s === void 0 ? NaN : Number(s);
  const points = [];
  const add = (lat, lon, ele) => {
    if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return;
    const point = { lat, lon, ele, km: 0 }, last = points[points.length - 1];
    if (last) point.km = last.km + distanceKm(last, point);
    points.push(point);
  };
  const tag = /<trkpt\b/i.test(text) ? "trkpt" : "rtept";
  for (const m of text.matchAll(new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}>)`, "gi")))
    add(number(m[1].match(/\blat\s*=\s*["']([^"']+)/i)?.[1]), number(m[1].match(/\blon\s*=\s*["']([^"']+)/i)?.[1]), number(m[2]?.match(/<ele>\s*([^<\s]+)/i)?.[1]));
  if (!points.length)
    for (const [m] of text.matchAll(/<Trackpoint\b[\s\S]*?<\/Trackpoint>/gi))
      add(number(m.match(/<LatitudeDegrees>\s*([^<\s]+)/i)?.[1]), number(m.match(/<LongitudeDegrees>\s*([^<\s]+)/i)?.[1]), number(m.match(/<AltitudeMeters>\s*([^<\s]+)/i)?.[1]));
  return points;
}
function profile(points, { stepKm = 0.05, smoothKm = 0.3 } = {}) {
  if (!(stepKm > 0)) throw new RangeError("stepKm must be above 0");
  const known = points.filter((p) => Number.isFinite(p.ele));
  if (known.length < 2) return [];
  const from = known[0].km, count = Math.floor((known[known.length - 1].km - from) / stepKm + 1e-9), grid = [];
  for (let i = 0, j = 0; i <= count; i++) {
    const km = from + i * stepKm;
    while (j < known.length - 2 && known[j + 1].km < km) j++;
    const a = known[j], b = known[j + 1], t = b.km > a.km ? Math.min(1, Math.max(0, (km - a.km) / (b.km - a.km))) : 0;
    grid.push({ km, ele: a.ele + (b.ele - a.ele) * t });
  }
  const sum = [0];
  for (const p of grid) sum.push(sum[sum.length - 1] + p.ele);
  const half = Math.round(smoothKm / stepKm / 2);
  return grid.map((p, i) => {
    const w = Math.min(half, i, grid.length - 1 - i);
    return { km: p.km, ele: (sum[i + w + 1] - sum[i - w]) / (2 * w + 1) };
  });
}
var climbScore = (lengthKm, avgGrade) => Math.round(lengthKm * 1e3 * avgGrade);
function climbCategory(score) {
  return score >= 8e4 ? "HC" : score >= 64e3 ? "1" : score >= 32e3 ? "2" : score >= 16e3 ? "3" : score >= 8e3 ? "4" : null;
}
function findClimbs(points, options = {}) {
  const { minGainM = 50, minLengthKm = 0.5, minGrade = 3, baseGrade = 2, toleranceM = 30, steepKm = 0.5, stepKm = 0.05, smoothKm = 0.3 } = options;
  const p = profile(points, { stepKm, smoothKm }), climbs = [];
  if (p.length < 2) return climbs;
  const h = p.map((q) => q.ele - (q.km - p[0].km) * baseGrade * 10);
  let foot = 0, top = 0;
  const close = () => {
    const a = p[foot], b = p[top], lengthKm = b.km - a.km, gain = b.ele - a.ele;
    if (top <= foot || gain < minGainM || lengthKm < minLengthKm) return;
    const avg = gain / lengthKm / 10;
    if (avg < minGrade) return;
    const w = Math.max(1, Math.round(steepKm / stepKm));
    let steepest = { grade: avg, km: a.km };
    for (let i = foot; i + w <= top; i++) {
      const grade = (p[i + w].ele - p[i].ele) / (w * stepKm) / 10;
      if (grade > steepest.grade) steepest = { grade, km: p[i].km };
    }
    const score = climbScore(lengthKm, avg);
    climbs.push({
      startKm: round(a.km, 2),
      endKm: round(b.km, 2),
      lengthKm: round(lengthKm, 2),
      gainM: Math.round(gain),
      startEleM: Math.round(a.ele),
      topEleM: Math.round(b.ele),
      avgGrade: round(avg, 1),
      maxGrade: round(steepest.grade, 1),
      steepestAtKm: round(steepest.km, 2),
      score,
      category: climbCategory(score)
    });
  };
  for (let i = 1; i < p.length; i++) {
    if (h[i] < h[foot] && top === foot) foot = top = i;
    else if (h[i] > h[top]) top = i;
    else if (h[top] - h[i] > toleranceM || h[i] < h[foot]) {
      close();
      foot = top = i;
    }
  }
  close();
  return climbs;
}

// src/track.js
var isPair = (v) => Array.isArray(v) && typeof v[0] === "number" && typeof v[1] === "number";
function fromGeoJSON(g) {
  if (!g) {
    return [];
  }
  if (g.type === "FeatureCollection") {
    return g.features.flatMap(fromGeoJSON);
  }
  if (g.type === "Feature") {
    return fromGeoJSON(g.geometry);
  }
  if (g.type === "GeometryCollection") {
    return g.geometries.flatMap(fromGeoJSON);
  }
  if (g.type === "LineString") {
    return g.coordinates;
  }
  if (g.type === "MultiLineString") {
    return g.coordinates.flat();
  }
  return [];
}
function toPoints(track, lngFirst = true) {
  if (typeof track === "string") {
    return parseTrack(track);
  }
  const geo = track && !Array.isArray(track) && typeof track.type === "string";
  const raw = geo ? fromGeoJSON(track) : [...track ?? []], points = [];
  for (const p of raw) {
    const pair = isPair(p), swap = geo || lngFirst;
    const lat = pair ? p[swap ? 1 : 0] : p?.lat, lon = pair ? p[swap ? 0 : 1] : p?.lng ?? p?.lon;
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) {
      continue;
    }
    const ele = pair ? p[2] : p.alt ?? p.ele, last = points.at(-1);
    const point = { lat, lon, ele: Number.isFinite(ele) ? ele : NaN, km: 0 };
    if (last) {
      point.km = last.km + distanceKm(last, point);
    }
    points.push(point);
  }
  return points;
}
var STEPS = [0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10];
var Track = class {
  constructor(track, options = {}, lngFirst = true) {
    this.points = toPoints(track, lngFirst);
    this.profile = profile(this.points, options);
    this.lengthKm = this.points.at(-1)?.km ?? 0;
    this.climbs = findClimbs(this.points, options).map((c, i) => ({ ...c, index: i, sections: this._sections(c) }));
  }
  _sections({ startKm, endKm }) {
    const length = endKm - startKm, step = STEPS.find((s) => length / s <= (s === 1 ? 22 : 14)) ?? length / 14;
    const count = Math.max(1, Math.round(length / step)), out = [];
    for (let i = 0; i < count; i++) {
      const a = startKm + i * step, b = i === count - 1 ? endKm : a + step;
      out.push({ startKm: a, endKm: b, grade: Math.round((this.eleAt(b) - this.eleAt(a)) / (b - a) / 10) });
    }
    return out;
  }
  eleAt(km) {
    const p = this.profile;
    if (p.length < 2) {
      return NaN;
    }
    const x = Math.min(p.length - 1, Math.max(0, (km - p[0].km) / (p[1].km - p[0].km))), i = Math.min(p.length - 2, Math.floor(x));
    return p[i].ele + (p[i + 1].ele - p[i].ele) * (x - i);
  }
  /** Index of the last point at or before `km`. */
  _before(km) {
    let a = 0, b = this.points.length - 1;
    while (a < b) {
      const m = a + b + 1 >> 1;
      if (this.points[m].km <= km) {
        a = m;
      } else {
        b = m - 1;
      }
    }
    return a;
  }
  pointAt(km) {
    const i = this._before(km), a = this.points[i], b = this.points[i + 1];
    if (!b || b.km === a.km) {
      return { lat: a.lat, lon: a.lon };
    }
    const t = Math.min(1, Math.max(0, (km - a.km) / (b.km - a.km)));
    return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
  }
  /** The line between two distances, with its ends cut exactly. */
  slice(fromKm, toKm) {
    return [this.pointAt(fromKm), ...this.points.filter((p) => p.km > fromKm && p.km < toKm), this.pointAt(toKm)];
  }
  /** The place on a climb that is nearest to a position on the map. */
  nearestKm(climb, { lat, lng }) {
    const k = Math.cos(lat * Math.PI / 180), line = [climb.startKm, ...this.points.filter((p) => p.km > climb.startKm && p.km < climb.endKm).map((p) => p.km), climb.endKm];
    let best = climb.startKm, min = Infinity;
    for (let i = 1; i < line.length; i++) {
      const a = this.pointAt(line[i - 1]), b = this.pointAt(line[i]);
      const dx = (b.lon - a.lon) * k, dy = b.lat - a.lat, px = (lng - a.lon) * k, py = lat - a.lat;
      const t = Math.min(1, Math.max(0, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
      const d = (px - dx * t) ** 2 + (py - dy * t) ** 2;
      if (d < min) {
        min = d;
        best = line[i - 1] + (line[i] - line[i - 1]) * t;
      }
    }
    return best;
  }
};

// src/panel.js
var COLORS = [[-Infinity, "#f2c230"], [4, "#f28c1e"], [7, "#e2520f"], [10, "#b51d24"], [13, "#6d1230"]];
var LABELS = {
  title: "Climbs",
  climb: "Climb {n}",
  count: (n) => n === 1 ? "1 climb" : `${n} climbs`,
  none: "No climbs on this route.",
  noHeights: "This track has no heights, so its climbs cannot be measured.",
  from: "starts at {at}",
  length: "Length",
  gain: "Gain",
  average: "Average",
  steepest: "Steepest",
  top: "Top",
  category: "Cat {c}",
  toTop: "{distance} to the top, {gain} still to climb",
  here: "{grade} here, {ele}",
  atTop: "The top, {ele}",
  back: "All climbs",
  previous: "Previous climb",
  next: "Next climb",
  collapse: "Hide the climbs",
  expand: "Show the climbs",
  profile: "Profile of the climb, move with the arrow keys"
};
var colorOf = (grade, colors = COLORS) => colors.reduce((c, [from, color]) => grade >= from ? color : c, colors[0][1]);
var fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, k) => values[k]);
function formats(units = "metric", locale) {
  const n = (v, d) => v.toLocaleString(locale, { minimumFractionDigits: d, maximumFractionDigits: d });
  const us = units === "imperial";
  return {
    km: (v, d = 1) => us ? `${n(v / 1.609344, d)} mi` : `${n(v, d)} km`,
    m: (v) => us ? `${n(v / 0.3048, 0)} ft` : `${n(v, 0)} m`,
    grade: (v, d = 1) => `${n(v, d)}%`
  };
}
function nameOf(climb, options) {
  return options.name?.(climb) || fill(options.labels.climb, { n: climb.index + 1 });
}
function describe(climb, options) {
  const f = formats(options.units, options.locale);
  return `${nameOf(climb, options)}: ${f.km(climb.lengthKm)}, ${f.grade(climb.avgGrade)}, ${f.m(climb.gainM)}`;
}
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) {
      node.addEventListener(k.slice(2), v);
    } else if (v !== null && v !== void 0 && v !== false) {
      node.setAttribute(k, v === true ? "" : v);
    }
  }
  node.append(...children.filter((c) => c !== null));
  return node;
}
var NS = "http://www.w3.org/2000/svg";
function svg(tag, props, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props)) {
    node.setAttribute(k, v);
  }
  node.append(...children);
  return node;
}
var icon = (d) => svg("svg", { viewBox: "0 0 16 16", width: 16, height: 16, "aria-hidden": "true" }, svg("path", { d, fill: "none", stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round" }));
var LEFT = "M10 3.5 5.5 8l4.5 4.5";
var RIGHT = "M6 3.5 10.5 8 6 12.5";
var DOWN = "M3.5 6 8 10.5 12.5 6";
var UP = "M3.5 10 8 5.5 12.5 10";
var Panel = class {
  constructor(options, { onSelect, onMove }) {
    this.options = options;
    this.onSelect = onSelect;
    this.onMove = onMove;
    this.collapsed = !!options.collapsed;
    this.selected = null;
    this.element = el("section", { class: "climbs-panel", "aria-label": options.labels.title });
  }
  setTrack(track) {
    this.track = track;
    this.show(null);
  }
  /** Shows one climb, or the list when `index` is null. */
  show(index) {
    const hadFocus = this.element.contains(document.activeElement), last = this.selected;
    this.selected = index;
    this.render();
    if (hadFocus) {
      (index === null ? this.element.querySelector(`[data-climb="${last}"]`) : this.element.querySelector(".climbs-profile"))?.focus({ preventScroll: true });
    }
  }
  _button(label, path, onclick, disabled) {
    return el("button", { type: "button", class: "climbs-button", "aria-label": label, title: label, disabled, onclick }, icon(path));
  }
  render() {
    const { labels } = this.options, climbs = this.track?.climbs ?? [], climb = climbs[this.selected];
    const toggle = this._button(this.collapsed ? labels.expand : labels.collapse, this.collapsed ? UP : DOWN, () => {
      this.collapsed = !this.collapsed;
      this.render();
      this.element.querySelector(".climbs-toggle").focus();
    });
    toggle.classList.add("climbs-toggle");
    toggle.setAttribute("aria-expanded", String(!this.collapsed));
    const title = climb ? nameOf(climb, this.options) : climbs.length ? labels.count(climbs.length) : labels.title;
    const head = el(
      "div",
      { class: "climbs-head" },
      climb ? this._button(labels.back, LEFT, () => this.onSelect(null)) : null,
      el("strong", { class: "climbs-title", title }, title),
      toggle
    );
    this.element.classList.toggle("climbs-collapsed", this.collapsed);
    this.element.replaceChildren(head);
    this.readout = null;
    if (this.collapsed) {
      return;
    }
    if (climb) {
      this._detail(climb, climbs.length);
    } else {
      this._list(climbs);
    }
  }
  _list(climbs) {
    const { labels, colors } = this.options, f = formats(this.options.units, this.options.locale);
    if (!climbs.length) {
      this.element.append(el("p", { class: "climbs-note" }, this.track?.profile.length || !this.track?.points.length ? labels.none : labels.noHeights));
      return;
    }
    this.element.append(this._overview(climbs), el("ol", { class: "climbs-list" }, ...climbs.map((c) => el(
      "li",
      {},
      el(
        "button",
        { type: "button", "data-climb": c.index, onclick: () => this.onSelect(c.index) },
        el("span", { class: "climbs-number", "aria-hidden": "true" }, String(c.index + 1)),
        el("span", { class: "climbs-name" }, nameOf(c, this.options), el("small", {}, fill(labels.from, { at: f.km(c.startKm) }))),
        el("span", { class: "climbs-value" }, f.km(c.lengthKm), el("small", {}, f.m(c.gainM))),
        el("span", { class: "climbs-grade" }, el("i", { style: `background:${colorOf(c.avgGrade, colors)}` }), f.grade(c.avgGrade))
      )
    ))));
  }
  /** The whole ride in one strip: where in the day the climbs are. */
  _overview(climbs) {
    const p = this.track.profile, from = p[0].km, length = p.at(-1).km - from;
    const { low, high } = this._range(p), W = 300, H = 44, every = Math.max(1, Math.floor(p.length / 600));
    const X = (km) => (km - from) / length * W, Y = (e) => H - 3 - (e - low) / Math.max(80, high - low) * (H - 6);
    const area = (a, b) => {
      const part = p.filter((q, i) => q.km >= a && q.km <= b && i % every === 0);
      return part.length > 1 ? `M${X(part[0].km)} ${H}${part.map((q) => `L${X(q.km).toFixed(2)} ${Y(q.ele).toFixed(2)}`).join("")}L${X(part.at(-1).km)} ${H}Z` : "";
    };
    return svg(
      "svg",
      { class: "climbs-overview", viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", "aria-hidden": "true" },
      svg("path", { d: area(-1, Infinity), class: "climbs-ground" }),
      ...climbs.flatMap((c) => c.sections.map((s) => svg("path", { d: area(s.startKm - length / 600, s.endKm + length / 600), fill: colorOf(s.grade, this.options.colors) })))
    );
  }
  _range(p) {
    let low = Infinity, high = -Infinity;
    for (const { ele } of p) {
      low = Math.min(low, ele);
      high = Math.max(high, ele);
    }
    return { low, high };
  }
  _detail(climb, count) {
    const { labels, colors } = this.options, f = formats(this.options.units, this.options.locale);
    const fact = (name, value) => el("div", {}, el("dt", {}, name), el("dd", {}, value));
    const facts = el(
      "dl",
      { class: "climbs-facts" },
      fact(labels.length, f.km(climb.lengthKm)),
      fact(labels.gain, f.m(climb.gainM)),
      fact(labels.average, f.grade(climb.avgGrade)),
      fact(labels.steepest, f.grade(climb.maxGrade))
    );
    const W = 300, H = 96, FLOOR = 26, length = climb.endKm - climb.startKm;
    const part = this.track.profile.filter((q) => q.km > climb.startKm && q.km < climb.endKm);
    const line = [{ km: climb.startKm, ele: this.track.eleAt(climb.startKm) }, ...part, { km: climb.endKm, ele: this.track.eleAt(climb.endKm) }];
    const { low, high } = this._range(line);
    const X = (km) => (km - climb.startKm) / length * W, Y = (e) => H - FLOOR - (e - low) / Math.max(40, high - low) * (H - FLOOR - 8);
    this._y = (km) => Y(this.track.eleAt(km)) / H;
    const areas = climb.sections.map((s) => {
      const cut = [{ km: s.startKm, ele: this.track.eleAt(s.startKm) }, ...line.filter((q) => q.km > s.startKm && q.km < s.endKm), { km: s.endKm, ele: this.track.eleAt(s.endKm) }];
      return svg("path", { fill: colorOf(s.grade, colors), d: `M${X(s.startKm)} ${H}${cut.map((q) => `L${X(q.km).toFixed(2)} ${Y(q.ele).toFixed(2)}`).join("")}L${X(s.endKm)} ${H}Z` });
    });
    const gaps = climb.sections.slice(1).map((s) => svg("line", { x1: X(s.startKm), x2: X(s.startKm), y1: 0, y2: H, class: "climbs-gap", "vector-effect": "non-scaling-stroke" }));
    const grades = climb.sections.map((s) => {
      const color = colorOf(s.grade, colors), width = (s.endKm - s.startKm) / length * 100;
      return el("span", { style: `left:${(s.startKm - climb.startKm) / length * 100}%;width:${width}%;color:${dark(color) ? "#fff" : "#14171c"}` }, formats(void 0, this.options.locale).grade(s.grade, 0).replace("%", ""));
    });
    this.dot = el("i", { class: "climbs-dot", hidden: true });
    this.plot = el(
      "div",
      {
        class: "climbs-profile",
        role: "slider",
        tabindex: 0,
        "aria-label": labels.profile,
        "aria-valuemin": 0,
        "aria-valuemax": length.toFixed(2),
        onpointermove: (e) => this._point(e),
        onpointerdown: (e) => this._point(e),
        onpointerleave: (e) => {
          if (e.pointerType === "mouse" && document.activeElement !== this.plot) {
            this.move(null, true);
          }
        },
        onfocus: () => {
          if (this.km === null) {
            this.move(climb.startKm, true);
          }
        },
        onblur: () => this.move(null, true),
        onkeydown: (e) => this._key(e, climb)
      },
      svg("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", "aria-hidden": "true" }, ...areas, ...gaps),
      el("div", { class: `climbs-grades${climb.sections.length > 14 ? " climbs-many" : ""}`, "aria-hidden": "true" }, ...grades),
      this.dot
    );
    this.readout = el("p", { class: "climbs-readout" });
    const step = (d) => () => this.onSelect(climb.index + d);
    const badge = climb.category ? el("span", { class: "climbs-category" }, climb.category === "HC" ? "HC" : fill(labels.category, { c: climb.category })) : null;
    this.element.append(
      facts,
      this.plot,
      this.readout,
      el(
        "div",
        { class: "climbs-foot" },
        badge,
        el("span", { class: "climbs-where" }, fill(labels.from, { at: f.km(climb.startKm) })),
        this._button(labels.previous, LEFT, step(-1), climb.index === 0),
        this._button(labels.next, RIGHT, step(1), climb.index === count - 1)
      )
    );
    this.climb = climb;
    this.move(null);
  }
  _point(e) {
    const box = this.plot.getBoundingClientRect(), t = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    this.move(this.climb.startKm + t * (this.climb.endKm - this.climb.startKm), true);
  }
  _key(e, { startKm, endKm }) {
    const small = (endKm - startKm) / 50, km = this.km ?? startKm;
    const to = { ArrowRight: km + small, ArrowUp: km + small, ArrowLeft: km - small, ArrowDown: km - small, PageUp: km + small * 5, PageDown: km - small * 5, Home: startKm, End: endKm }[e.key];
    if (to === void 0) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    this.move(Math.min(endKm, Math.max(startKm, to)), true);
  }
  /** Puts the mark at a distance from the start of the track; `null` takes it off. */
  move(km, tell = false) {
    this.km = km;
    if (tell) {
      this.onMove(km);
    }
    if (!this.readout) {
      return;
    }
    const { climb, options: { labels } } = this, f = formats(this.options.units, this.options.locale);
    this.dot.hidden = km === null;
    if (km === null) {
      this.readout.replaceChildren(el("span", {}, `${labels.top} ${f.m(climb.topEleM)}`));
      this.plot.setAttribute("aria-valuenow", "0");
      this.plot.setAttribute("aria-valuetext", describe(climb, this.options));
      return;
    }
    const ele = this.track.eleAt(km), left = climb.endKm - km, section = climb.sections.find((s) => km <= s.endKm) ?? climb.sections.at(-1);
    const lines = left < 0.01 ? [fill(labels.atTop, { ele: f.m(climb.topEleM) })] : [
      fill(labels.toTop, { distance: f.km(left), gain: f.m(Math.max(0, this.track.eleAt(climb.endKm) - ele)) }),
      fill(labels.here, { grade: f.grade(section.grade, 0), ele: f.m(ele) })
    ];
    this.readout.replaceChildren(...lines.map((t) => el("span", {}, t)));
    this.dot.style.left = `${(km - climb.startKm) / (climb.endKm - climb.startKm) * 100}%`;
    this.dot.style.top = `${this._y(km) * 100}%`;
    this.plot.setAttribute("aria-valuenow", (km - climb.startKm).toFixed(2));
    this.plot.setAttribute("aria-valuetext", lines.join(", "));
  }
};
function dark(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.2;
}
function paddingFor(map, panel, base = 40) {
  const pad = { top: base, right: base, bottom: base, left: base };
  if (!panel?.isConnected) {
    return pad;
  }
  const m = map.getBoundingClientRect(), p = panel.getBoundingClientRect();
  const gaps = { left: p.right - m.left, right: m.right - p.left, top: p.bottom - m.top, bottom: m.bottom - p.top };
  const share = { left: gaps.left / m.width, right: gaps.right / m.width, top: gaps.top / m.height, bottom: gaps.bottom / m.height };
  const side = Object.keys(gaps).reduce((a, b) => share[b] < share[a] ? b : a);
  if (share[side] < 0.75) {
    pad[side] = gaps[side] + base / 2;
  }
  return pad;
}
function withDefaults(options = {}) {
  return { position: "bottomleft", panel: true, collapsed: false, fit: true, units: "metric", colors: COLORS, trackColor: "#3b6fd8", weight: 5, ...options, labels: { ...LABELS, ...options.labels } };
}

// src/leaflet-climbs.js
var [MOVE, OUT] = version.startsWith("1.") ? ["mousemove", "mouseout"] : ["pointermove", "pointerout"];
var latLngs = (points) => points.map((p) => [p.lat, p.lon]);
var Climbs = class extends LayerGroup {
  static COLORS = COLORS;
  static LABELS = LABELS;
  constructor(track, options) {
    super();
    Util.setOptions(this, withDefaults(options));
    this._selected = null;
    if (this.options.panel) {
      this._panel = new Panel(this.options, { onSelect: (i) => this.select(i), onMove: (km) => this._move(km, true) });
      this._control = new Control({ position: this.options.position });
      this._control.onAdd = () => {
        DomEvent.disableClickPropagation(this._panel.element);
        DomEvent.disableScrollPropagation(this._panel.element);
        return this._panel.element;
      };
    }
    this.setTrack(track);
  }
  onAdd(map) {
    super.onAdd(map);
    this._control?.addTo(map);
    return this;
  }
  onRemove(map) {
    this._move(null);
    this._control?.remove();
    return super.onRemove(map);
  }
  /** Replaces the track. */
  setTrack(track) {
    this._move(null);
    this._track = new Track(track, this.options, false);
    this._selected = null;
    this._draw();
    this._panel?.setTrack(this._track);
    this.fire("climbsfound", { climbs: this.getClimbs() });
    return this;
  }
  getClimbs() {
    return this._track.climbs;
  }
  getBounds() {
    return new Polyline(latLngs(this._track.points)).getBounds();
  }
  /** Chooses a climb by its number from 0 and moves the map to it; `null` goes back to the whole route. */
  select(index) {
    const climb = index === null ? null : this._track.climbs[index];
    if (climb === void 0) {
      return this;
    }
    this._move(null);
    this._selected = index;
    for (const { lines, badge, climb: c } of this._drawn) {
      const chosen = c === climb;
      for (const line of lines) {
        line.setStyle({ weight: this.options.weight + (chosen ? 3 : 1) });
        if (chosen && this._map) {
          line.bringToFront();
        }
      }
      badge.getElement()?.classList.toggle("climbs-chosen", chosen);
      badge.setZIndexOffset(chosen ? 1e3 : 0);
    }
    this._panel?.show(index);
    if (this.options.fit) {
      this.fit();
    }
    this.fire("climbselect", { climb });
    return this;
  }
  /** Moves the map to the chosen climb, or to the whole route, clear of the panel. */
  fit() {
    const map = this._map, climb = this._track.climbs[this._selected];
    if (!map || !this._track.points.length) {
      return this;
    }
    const pad = paddingFor(map.getContainer(), this._panel?.element);
    const bounds = climb ? new Polyline(latLngs(this._track.slice(climb.startKm, climb.endKm))).getBounds() : this.getBounds();
    map.fitBounds(bounds, { paddingTopLeft: [pad.left, pad.top], paddingBottomRight: [pad.right, pad.bottom] });
    return this;
  }
  _draw() {
    const { trackColor, weight, colors } = this.options, track = this._track;
    this.clearLayers();
    this._drawn = [];
    if (track.points.length < 2) {
      return;
    }
    const all = latLngs(track.points);
    this.addLayer(new Polyline(all, { color: "#fff", weight: weight + 3, opacity: 0.9, interactive: false }));
    this.addLayer(new Polyline(all, { color: trackColor, weight, opacity: 1, interactive: false }));
    for (const climb of track.climbs) {
      const lines = climb.sections.map((s) => new Polyline(latLngs(track.slice(s.startKm, s.endKm)), { color: colorOf(s.grade, colors), weight: weight + 1, opacity: 1, lineCap: "butt", bubblingPointerEvents: false, bubblingMouseEvents: false }));
      const badge = new Marker(latLngs([track.pointAt(climb.endKm)])[0], {
        title: describe(climb, this.options),
        icon: new DivIcon({ className: "climbs-badge", html: String(climb.index + 1), iconSize: [26, 26] })
      });
      badge.on("add", () => badge.getElement()?.setAttribute("aria-label", describe(climb, this.options)));
      badge.on("click", () => this.select(climb.index));
      for (const line of lines) {
        line.on("click", () => this.select(climb.index));
        line.on(MOVE, (e) => {
          if (climb.index === this._selected) {
            this._move(track.nearestKm(climb, e.latlng), true);
          }
        });
        line.on(OUT, () => this._move(null, true));
        this.addLayer(line);
      }
      this.addLayer(badge);
      this._drawn.push({ climb, lines, badge });
    }
  }
  /** Shows the same place on the map and on the profile. */
  _move(km, tell) {
    if (km === null) {
      this._here?.remove();
      this._here = null;
    } else if (this._map) {
      const at = latLngs([this._track.pointAt(km)])[0];
      this._here ??= new Marker(at, { icon: new DivIcon({ className: "climbs-here", iconSize: [16, 16] }), interactive: false, keyboard: false, zIndexOffset: 2e3 }).addTo(this._map);
      this._here.setLatLng(at);
    }
    if (!tell) {
      return;
    }
    this._panel?.move(km);
    this.fire("climbmove", { km, climb: this._track.climbs[this._selected] ?? null });
  }
};
export {
  Climbs,
  findClimbs,
  parseTrack
};
