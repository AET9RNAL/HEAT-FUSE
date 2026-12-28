/*
 * Better Status Effects - page-side script for the vehicle markers (coui://ui/build/markers/index.html).
 *
 * The game keeps one <vehicle-effect> in the marker's <effects-panel> for each listed effect. This script replaces
 * the markup of that element, moves the panel next to the health bar, and gives each effect its place in the strip.
 *
 * A build-up is a dark square with an outline that fills. An applied effect is a solid tile that drains. The tiles
 * move only when the game does something: a hit, a start, or one second of time that passes.
 *
 * The plugin writes window.__fuseBseCfg ({ css, sig, position }) in the same evaluate. Sizes are in rem, a 1080p pixel.
 */
(function () {
  var CFG = window.__fuseBseCfg || {};
  var TAG = "__fuseBse";
  var STYLE_ID = "__fuse_bse__";
  if (window[TAG]) window[TAG].dispose();

  var Effect = window.customElements && customElements.get("vehicle-effect");
  if (!Effect || !window.engine) return "no-elements";

  var WIDTH = 90;
  var SLOT = 21;
  var GAP = 2;
  var STEP = SLOT + GAP;
  var PER_ROW = 4;
  var OUTLINE = 2;
  var NAME_SIZE = 10;
  var MIN_NAME_SIZE = [7.5, 9]; // for one effect, for two effects
  var NAME_LEFT = 21; // frame, icon and margin before the name
  var NAME_RIGHT = 4;

  var OFF = 0;
  var BUILD = 1;
  var ACTIVE = 2;
  var MAJOR_EFFECT_LABEL = 4;
  var POSITIONS = ["below", "above", "right"];

  var TICK_MS = 1000;
  var BITE_MS = 200;
  var FLASH_MS = 300;
  var FRAME_FLASH_MS = 500;
  var HIT_MS = 350;
  var SAME_HIT_MS = 100; // the game can send one hit in several steps
  var FALL_HOLD_MS = 1500;
  var NAME_HOLD_MS = 250;
  var FALL_END = 7; // share of the outline that marks the end of a falling build-up
  var RENEWED = 3; // a smaller rise is a correction from the server and not a renewed effect
  var LAST_QUARTER = 25;

  // The plugin process can end with no chance to clean up, so the strip removes itself when the checks stop.
  var LEASE_MS = 5000;
  var leaseStart = Date.now();

  var INK = "#12191D";
  var PAPER = "#F8F7F6";
  var PAPER_RGB = [248, 247, 246];
  var GROUPS = {
    damage: { hue: [253, 230, 138], edge: [185, 168, 101] },
    control: { hue: [125, 211, 252], edge: [91, 154, 184] },
    weak: { hue: [196, 181, 253], edge: [143, 132, 185] },
    shield: { hue: [132, 255, 177], edge: [106, 184, 134] },
    other: { hue: PAPER_RGB, edge: [181, 180, 179] },
  };

  var CAPTION = ".cw.hud.battle.HUDStatusEffectComponent.caption.";
  // Icon file -> [group, localization key of the game's own effect name].
  var EFFECTS = {
    ico_fire: ["damage", "e_burning_status_effect.prefab.e_burning_status_effect.status_effect" + CAPTION + "27b80a39020b8732"],
    ico_radiation: ["damage", "e_irradiated_status_effect.prefab.E_irradiated_effect.status_effect" + CAPTION + "463d3c15a9ed34b7"],
    ico_jammed: ["control", "e_jammed_status_effect.prefab.jammed_status_effect.status_effect" + CAPTION + "8136cb354a1589aa"],
    ico_slowed: ["control", "e_slowed_status_effect.prefab.e_slowed_status_effect.status_effect" + CAPTION + "6d22720c9407f97e"],
    ico_immobilize: ["control", "status_effect_immobilized.prefab.status_effect" + CAPTION + "9f57096c3a4f6a89"],
    ico_vulnerable: ["weak", "e_vulnerable_status_effect.prefab.e_vulnerable_status_effect.status_effect" + CAPTION + "c9331a7d871324a5"],
    ico_fragility: ["weak", "e_fragility_status_effect.prefab.fragility_status_effect.status_effect" + CAPTION + "e379ee4f613ec309"],
    ico_warded: ["shield", "e_warded_status_effect.prefab.e_warded_status_effect.status_effect" + CAPTION + "6bd4e9dff28a1b94"],
    ico_invincibility: ["shield", "e_invincibility_status_effect.prefab.base_status_effect.status_effect" + CAPTION + "a98f2074a84aea16"],
    ico_shield_recovery: ["shield", "e_shield_recovery_status_effect.prefab.e_shield_recovery_status_effect.status_effect" + CAPTION + "a787a9c67889c43b"],
    repair: ["shield", "status_effect_repairing.prefab.status_effect" + CAPTION + "f339afd81af53f61"],
  };

  var position = POSITIONS.indexOf(CFG.position) < 0 ? POSITIONS[0] : CFG.position;
  var seq = 0;
  var layoutFrame = 0;
  var motionFrame = 0;
  var waiting = [];
  var live = [];
  var nameWidths = {};
  var probe = null;
  var stockRender = Effect.prototype.render;

  function toggle(el, name, on) {
    if (el.classList.contains(name) !== on) el.classList[on ? "add" : "remove"](name);
  }

  /** The motion runs on each frame, so a style goes to the renderer only when its value changes. */
  function style(el, prop, value) {
    var written = el.__fbseStyle || (el.__fbseStyle = {});
    if (written[prop] === value) return;
    written[prop] = value;
    el.style[prop] = value;
  }

  function place(el, prop, rem) {
    style(el, prop, rem + "rem");
  }

  function clearStyle(el) {
    for (var prop in el.__fbseStyle) el.style[prop] = "";
    el.__fbseStyle = null;
  }

  function rgba(color, alpha) {
    return "rgba(" + color.join(", ") + ", " + alpha.toFixed(2) + ")";
  }

  /** The color with `amount` (0 to 1) of white in it. */
  function whiten(color, amount) {
    return rgba(color.map(function (c, i) { return Math.round(c + (PAPER_RGB[i] - c) * amount); }), 1);
  }

  /** 1 at the event, 0 after `ms`. */
  function fade(since, ms) {
    return Math.max(0, 1 - since / ms);
  }

  /** Upper case here and not in CSS: the renderer applies text-transform late, so the measured width is wrong. */
  function effectName(key) {
    var text = key ? engine.translate(key) : "";
    return text && text !== key ? String(text).toUpperCase() : "";
  }

  var ICON = '<div class="fbse-icon"></div>';
  var FACE = '<div class="fbse-face">' + ICON + '<div class="fbse-name"></div></div>';
  var EDGES = new Array(11).join('<div class="fbse-edge"></div>');

  function render() {
    var panel = this.parentElement;
    var bind = this.getAttribute("model");
    var parts = /^\{\{([^.}]+)\.statusEffects\}\}\['(.*)'\]$/.exec(bind || "");
    if (!panel || !parts) return stockRender.call(this);

    this.__fbse = { panel: panel, model: parts[1], key: parts[2], state: OFF, seq: 0, label: -1, share: 0, icon: null, name: "", group: GROUPS.other };
    this.classList.add("fbse-chip");
    this.classList.add("fbse-off");

    var view = "{{" + parts[1].replace("StatusEffects", "DefaultView") + "}}";
    // An effect with no end reports no progress. It draws a full bar.
    var share = "Math.min(Math.max(" + bind + ".phase === 1 || " + bind + ".progress > 0 ? " + bind + ".progress : 100, 0), 100)";
    return (
      '<div class="fbse-tile" data-bind-fuse-bse-share="' + share + '"' +
      ' data-bind-fuse-bse-state="' + bind + ".isActive ? (" + bind + '.phase === 1 ? 1 : 2) : 0"' +
      ' data-bind-fuse-bse-label="' + view + ".isEffectBarSlotVisible ? " + view + '.infoLabelSlotType : -1">' +
      '<div class="fbse-build"><div class="fbse-ring"></div>' + ICON + EDGES + "</div>" +
      '<div class="fbse-box"><div class="fbse-track">' + FACE +
      '<div class="fbse-bite">' + FACE + "</div>" +
      '<div class="fbse-fill" data-bind-style-width="' + share + " + '%'\">" + FACE + "</div>" +
      "</div></div>" +
      '<div class="fbse-flash"></div></div>'
    );
  }

  function partsOf(chip) {
    var data = chip.__fbse;
    if (data.parts) return data.parts;
    var one = function (name) { return chip.querySelector(".fbse-" + name); };
    var all = function (name) { return [].slice.call(chip.querySelectorAll(".fbse-" + name)); };
    return (data.parts = {
      tile: one("tile"),
      build: one("build"),
      box: one("box"),
      track: one("track"),
      bite: one("bite"),
      fill: one("fill"),
      flash: one("flash"),
      edges: all("edge"),
      icons: all("icon"),
      names: all("name"),
    });
  }

  /** The game can use a key again for another effect, so each start reads the effect from the model. */
  function identify(chip) {
    var data = chip.__fbse;
    var parts = partsOf(chip);
    var model = window[data.model];
    var effect = model && model.statusEffects && model.statusEffects[data.key];
    var icon = String((effect && effect.icon) || "");
    if (!effect || icon === data.icon) return;
    var known = EFFECTS[icon.slice(icon.lastIndexOf("/") + 1).replace(/\.\w+$/, "")];
    data.icon = icon;
    data.name = effectName(known && known[1]);
    data.group = GROUPS[known ? known[0] : effect.isBuff ? "shield" : "other"];
    // Draw order: the build-up, the empty part of the bar, the bite, the fill.
    parts.icons.forEach(function (el, i) {
      style(el, "display", icon ? "flex" : "none");
      style(el, "maskImage", "url('coui:/" + icon + "')");
      style(el, "backgroundColor", i < 2 ? PAPER : INK);
    });
    parts.names.forEach(function (el, i) {
      el.textContent = data.name;
      style(el, "color", i < 1 ? PAPER : INK);
    });
    style(parts.fill, "backgroundColor", rgba(data.group.hue, 1));
  }

  function chipOf(el) {
    for (var n = 0; el && n < 4; n++, el = el.parentElement) if (el.__fbse) return el;
    return null;
  }

  /** Called by the binding handlers. `value` is null when the game drops the element. */
  function onBinding(kind, el, value) {
    var chip = el.__fbseChip || (el.__fbseChip = chipOf(el));
    var data = chip && chip.__fbse;
    if (!data) return;
    var next = value === null ? (kind === "state" ? OFF : data[kind]) : Number(value);
    if (data[kind] === next) return;
    data[kind] = next;
    if (kind === "share") return;
    var marker = data.panel.__fbseParts;
    if (kind === "state" && next !== OFF) {
      data.seq = ++seq;
      identify(chip);
      if (marker) marker.holdUntil = Infinity;
    }
    // In the same frame as the game's own change, so that the name does not blink.
    if (marker) holdVehicleName(data.panel);
    schedule(data.panel);
  }

  function schedule(panel) {
    if (waiting.indexOf(panel) < 0) waiting.push(panel);
    if (!layoutFrame) layoutFrame = requestAnimationFrame(flush);
  }

  function flush() {
    layoutFrame = 0;
    var panels = waiting;
    waiting = [];
    for (var i = 0; i < panels.length; i++) layout(panels[i]);
    if (live.length && !motionFrame) motionFrame = requestAnimationFrame(move);
  }

  /** Active effects first, then the ones that build up. The newest of each comes first. */
  function shownChips(panel) {
    var chips = [];
    var activeIcons = {};
    for (var i = 0; i < panel.children.length; i++) {
      var data = panel.children[i].__fbse;
      if (!data || data.state === OFF) continue;
      chips.push(panel.children[i]);
      if (data.state === ACTIVE) activeIcons[data.icon] = true;
    }
    return chips
      .filter(function (c) { return c.__fbse.state === ACTIVE || !activeIcons[c.__fbse.icon]; })
      .sort(function (a, b) { return b.__fbse.state - a.__fbse.state || b.__fbse.seq - a.__fbse.seq; });
  }

  /** The parts of the vehicle marker that change with the strip. Class names in the game carry a build hash. */
  function markerParts(panel) {
    if (panel.__fbseParts) return panel.__fbseParts;
    var slot = panel.parentElement;
    var primary = slot && slot.parentElement;
    if (!primary) return null;
    slot.classList.add("fbse-slot");
    panel.classList.add("fbse-panel");
    var find = function (name) { return primary.querySelector('[class*="VehicleMarker_' + name + '"]'); };
    return (panel.__fbseParts = {
      slot: slot,
      hero: find("heroLabel"),
      role: find("roleSlot"),
      over: find("topSlot"),
      under: find("bottomSlot"),
      major: primary.querySelector("marker-major-effect"),
      holds: false,
      holdUntil: 0,
    });
  }

  function mark(el, name, on) {
    if (el) toggle(el, name, on);
  }

  function layout(panel) {
    var parts = markerParts(panel);
    if (!parts) return;
    var shown = shownChips(panel);
    // More rows push the vehicle name too far from the health bar.
    if (position === "above") shown = shown.slice(0, PER_ROW);
    var cols = Math.min(shown.length, PER_ROW);
    var room = WIDTH - (cols - 1) * STEP;
    var size = cols && shown[0].__fbse.state === ACTIVE ? nameSize(shown[0].__fbse.name, cols, room) : 0;
    var lead = size ? room : SLOT;
    var origins = {};

    for (var i = 0; i < panel.children.length; i++) {
      var hidden = panel.children[i];
      var old = hidden.__fbse;
      if (!old || shown.indexOf(hidden) >= 0) continue;
      if (old.shown) origins[old.icon] = old;
      old.shown = false;
      toggle(hidden, "fbse-off", true);
      toggle(hidden, "fbse-moves", false);
    }
    for (var n = 0; n < shown.length; n++) {
      var chip = shown[n];
      var data = chip.__fbse;
      var row = Math.floor(n / PER_ROW);
      var col = n % PER_ROW;
      // The build-up and the effect that it starts are two elements. The effect grows out of the square of its build-up.
      var origin = data.shown ? null : origins[data.icon];
      data.left = origin ? origin.left : row || !col ? col * STEP : lead + GAP + (col - 1) * STEP;
      data.top = origin ? origin.top : row * (position === "above" ? -STEP : STEP);
      place(chip, "left", data.left);
      place(chip, "top", data.top);
      place(chip, "width", n || origin ? SLOT : lead);
      showName(chip, n ? 0 : size);
      if (!data.shown) {
        data.shown = true;
        toggle(chip, "fbse-off", false);
        moveLater(chip, !!origin);
      }
    }
    live = live.filter(function (c) { return c.__fbse && c.__fbse.panel !== panel; }).concat(shown);

    var label = shown.length ? shown[0].__fbse.label : -1;
    var height = label < 0 ? 0 : Math.ceil(shown.length / PER_ROW) * STEP;
    POSITIONS.forEach(function (p) { toggle(parts.slot, "fbse-" + p, p === position); });
    if (parts.over) place(parts.over, "marginTop", position === "above" && height ? -height - GAP : 0);
    if (parts.under) place(parts.under, "marginBottom", position === "below" ? -height : 0);

    // The label of the game changes some frames after the last effect ends, so the name stays until then.
    if (shown.length) parts.holdUntil = Infinity;
    else if (parts.holdUntil === Infinity) {
      parts.holdUntil = Date.now() + NAME_HOLD_MS;
      setTimeout(holdVehicleName, NAME_HOLD_MS + 50, panel);
    }
    holdVehicleName(panel);
  }

  function hasMajorLabel(panel) {
    for (var i = 0; i < panel.children.length; i++) {
      var data = panel.children[i].__fbse;
      if (data && data.label === MAJOR_EFFECT_LABEL) return true;
    }
    return false;
  }

  /** The game replaces the vehicle name with one large effect. The strip shows that effect, so the name can stay. */
  function holdVehicleName(panel) {
    var parts = panel.__fbseParts;
    if (!parts) return;
    var holds = hasMajorLabel(panel) && Date.now() < parts.holdUntil;
    if (holds === parts.holds) return;
    parts.holds = holds;
    mark(parts.hero, "fbse-hero-on", holds);
    mark(parts.role, "fbse-role-on", holds);
    if (holds) {
      // This class stays, because the name fades in again when its animation comes back.
      mark(parts.hero, "fbse-hero-still", true);
      mark(parts.major, "fbse-major-off", true);
      return;
    }
    // The large effect fades out after the label changes, and it must stay hidden during that time.
    setTimeout(function () {
      if (panel.__fbseParts === parts && !parts.holds) mark(parts.major, "fbse-major-off", false);
    }, NAME_HOLD_MS);
  }

  /** A chip that appears takes its first place at once. It slides only from there on. */
  function moveLater(chip, grows) {
    requestAnimationFrame(function () {
      if (!chip.__fbse || !chip.__fbse.shown) return;
      toggle(chip, "fbse-moves", true);
      if (grows) schedule(chip.__fbse.panel);
    });
  }

  function showName(chip, size) {
    partsOf(chip).names.forEach(function (el) {
      if (size) place(el, "fontSize", size);
      style(el, "display", size ? "flex" : "none");
    });
  }

  /** 0 when the name does not fit, because a wide tile with no name says nothing more than a square. */
  function nameSize(name, cols, room) {
    var width = nameWidths[name];
    if (!width || cols > MIN_NAME_SIZE.length) return 0;
    var size = Math.floor(Math.min(1, (room - NAME_LEFT - NAME_RIGHT) / width) * NAME_SIZE * 10) / 10;
    return size < MIN_NAME_SIZE[cols - 1] ? 0 : size;
  }

  function dropProbe() {
    if (probe && probe.parentElement) probe.parentElement.removeChild(probe);
    probe = null;
  }

  /** Measures all the names off the screen, so that a tile has its final width from its first frame. */
  function measureNames() {
    dropProbe();
    nameWidths = {};
    var box = (probe = document.createElement("div"));
    box.className = "fbse-probe";
    var ruler = document.createElement("div");
    ruler.className = "fbse-ruler";
    box.appendChild(ruler);
    var names = [];
    for (var icon in EFFECTS) {
      var text = effectName(EFFECTS[icon][1]);
      if (!text) continue;
      var el = document.createElement("div");
      el.className = "fbse-name";
      el.style.fontSize = NAME_SIZE + "rem";
      el.textContent = text;
      box.appendChild(el);
      names.push(el);
    }
    if (!names.length) return dropProbe();
    document.body.appendChild(box);
    var read = function (tries) {
      requestAnimationFrame(function () {
        if (probe !== box) return;
        // The ruler is 100rem wide.
        var rem = ruler.offsetWidth / 100;
        var ready = rem > 0 && names.every(function (el) { return el.offsetWidth > 0; });
        if (!ready && tries > 0) return read(tries - 1);
        if (rem > 0) names.forEach(function (el) { nameWidths[el.textContent] = el.offsetWidth / rem; });
        dropProbe();
        eachPanel(schedule);
      });
    };
    read(30);
  }

  function eachPanel(call) {
    var panels = document.querySelectorAll("effects-panel");
    for (var i = 0; i < panels.length; i++) if (panels[i].__fbseParts) call(panels[i]);
  }

  function move() {
    motionFrame = 0;
    var now = Date.now();
    for (var i = 0; i < live.length; i++) draw(live[i], now);
    if (live.length) motionFrame = requestAnimationFrame(move);
  }

  function draw(chip, now) {
    var data = chip.__fbse;
    if (!data || data.state === OFF) return;
    var parts = partsOf(chip);
    var builds = data.state === BUILD;
    if (data.begun !== data.seq) {
      data.begun = data.seq;
      data.level = data.from = data.hitAt = data.roseAt = data.fellAt = data.fallStart = 0;
      startTicks(data, now);
      style(parts.build, "display", builds ? "flex" : "none");
      style(parts.box, "display", builds ? "none" : "flex");
      style(parts.flash, "opacity", "0");
    }
    (builds ? drawBuild : drawActive)(data, parts, now);
  }

  function drawBuild(data, parts, now) {
    var share = data.share;
    if (share > data.level) {
      if (now - data.roseAt > SAME_HIT_MS || now - data.hitAt > HIT_MS) {
        data.from = data.level;
        data.hitAt = now;
      }
      data.roseAt = now;
      data.fallStart = 0;
    } else if (share < data.level) {
      if (!data.fallStart) data.fallStart = now;
      data.fellAt = now;
    } else if (data.fallStart && now - data.fellAt > FALL_HOLD_MS) data.fallStart = 0;
    data.level = share;

    var hue = data.group.hue;
    var falls = data.fallStart > 0;
    var hit = falls ? 0 : fade(now - data.hitAt, HIT_MS);
    var split = falls ? Math.max(0, share - FALL_END) : hit ? data.from : share;
    var end = falls ? whiten(hue, fade((now - data.fallStart) % TICK_MS, FRAME_FLASH_MS)) : PAPER;
    outline(parts.edges, 0, 0, split, rgba(hue, 1));
    outline(parts.edges, 5, split, share, end);
    style(parts.icons[0], "backgroundColor", rgba(PAPER_RGB, falls ? 0.45 : 1));
    scale(parts, 0.1 * hit * Math.min(1, (share - data.from) / 20));
  }

  /** Draws the share `from`..`to` of the outline with five of the edges, clockwise from the center of the top. */
  function outline(edges, first, from, to, color) {
    var half = SLOT / 2;
    var starts = [0, half, half + SLOT, half + 2 * SLOT, half + 3 * SLOT];
    for (var i = 0; i < 5; i++) {
      var el = edges[first + i];
      var length = i % 4 ? SLOT : half;
      var a = Math.max(0, (from / 100) * 4 * SLOT - starts[i]);
      var b = Math.min(length, (to / 100) * 4 * SLOT - starts[i]);
      style(el, "display", b - a > 0.05 ? "flex" : "none");
      if (b - a <= 0.05) continue;
      var upright = i === 1 || i === 3;
      style(el, "backgroundColor", color);
      place(el, "left", (i === 0 ? half + a : i === 1 ? SLOT - OUTLINE : i === 2 ? SLOT - b : i === 3 ? 0 : a).toFixed(2));
      place(el, "top", (i === 1 ? a : i === 2 ? SLOT - OUTLINE : i === 3 ? SLOT - b : 0).toFixed(2));
      place(el, "width", (upright ? OUTLINE : b - a).toFixed(2));
      place(el, "height", (upright ? b - a : OUTLINE).toFixed(2));
    }
  }

  /** The seconds count from the start of the effect, because the game deals its damage on that same clock. */
  function startTicks(data, now) {
    data.startedAt = now;
    data.ticks = 0;
    data.tickShare = data.last = data.share;
    data.loss = 0;
  }

  function drawActive(data, parts, now) {
    var share = data.share;
    if (share > data.last + RENEWED) startTicks(data, now);
    data.last = share;
    var ticks = Math.floor((now - data.startedAt) / TICK_MS);
    if (ticks !== data.ticks) {
      data.ticks = ticks;
      data.loss = Math.max(0, data.tickShare - share);
      data.tickShare = share;
    }

    // The share that the effect loses in one second stays behind the fill. On the tick it turns white and closes.
    var hue = data.group.hue;
    var edge = data.group.edge;
    var sinceTick = now - data.startedAt - ticks * TICK_MS;
    var bite = data.loss ? fade(sinceTick, BITE_MS) : 0;
    style(parts.bite, "width", Math.max(share, data.tickShare + data.loss * bite * bite).toFixed(1) + "%");
    style(parts.bite, "backgroundColor", bite ? PAPER : rgba(hue, 0.5));

    var ends = data.loss > 0 && data.tickShare - data.loss <= LAST_QUARTER;
    var beat = ends ? fade(sinceTick, FRAME_FLASH_MS) : 0;
    style(parts.track, "borderColor", beat ? rgba(PAPER_RGB, 0.45 + 0.55 * beat) : rgba(edge, 1));
    style(parts.box, "backgroundColor", beat ? rgba(PAPER_RGB, 0.2 + 0.4 * beat) : rgba(edge, 0.5));

    var flash = Math.pow(fade(now - data.startedAt, FLASH_MS), 2);
    style(parts.flash, "opacity", flash.toFixed(2));
    scale(parts, 0.12 * flash);
  }

  function scale(parts, more) {
    style(parts.tile, "transform", "scale(" + (1 + more).toFixed(3) + ")");
  }

  function rerender() {
    var chips = document.querySelectorAll("vehicle-effect");
    for (var i = 0; i < chips.length; i++) chips[i].update();
  }

  /** The texts of a new game language are ready. */
  function renameAll() {
    measureNames();
    rerender();
  }

  // The page keeps a binding attribute until it closes, so the handler outlives a reload of the plugin and looks up
  // the current script on each call.
  ["state", "label", "share"].forEach(function (kind) {
    var bound = "__fuseBseBound_" + kind;
    if (window[bound]) return;
    window[bound] = true;
    var call = function (el, value) {
      if (window.__fuseBse) window.__fuseBse.onBinding(kind, el, value);
    };
    engine.registerBindingAttribute("fuse-bse-" + kind, class {
      init(el, value) { call(el, value); }
      update(el, value) { call(el, value); }
      deinit(el) { call(el, null); }
    });
  });

  var sheet = document.createElement("style");
  sheet.id = STYLE_ID;
  sheet.textContent = String(CFG.css || "");
  document.head.appendChild(sheet);
  engine.on("cpp.l10n.ready", renameAll);

  var leaseTimer = setInterval(function () {
    if (Date.now() - leaseStart > LEASE_MS) window[TAG].dispose();
  }, 1000);

  window[TAG] = {
    onBinding: onBinding,
    /** Renews the lease and applies the position. False when the page has a strip from another plugin version. */
    keep: function (sig, nextPosition) {
      leaseStart = Date.now();
      if (sig !== CFG.sig) return false;
      if (nextPosition !== position && POSITIONS.indexOf(nextPosition) >= 0) {
        position = nextPosition;
        eachPanel(schedule);
      }
      return true;
    },
    dispose: function () {
      clearInterval(leaseTimer);
      if (layoutFrame) cancelAnimationFrame(layoutFrame);
      if (motionFrame) cancelAnimationFrame(motionFrame);
      live = [];
      dropProbe();
      engine.off("cpp.l10n.ready", renameAll);
      Effect.prototype.render = stockRender;
      window[TAG] = null;
      var old = document.getElementById(STYLE_ID);
      if (old) old.parentElement.removeChild(old);
      eachPanel(function (panel) {
        [panel.__fbseParts.over, panel.__fbseParts.under].forEach(function (el) { if (el) clearStyle(el); });
        panel.__fbseParts = null;
      });
      var touched = document.querySelectorAll('[class*="fbse-"]');
      for (var i = 0; i < touched.length; i++) {
        var el = touched[i];
        el.className = el.className.split(/\s+/).filter(function (c) { return c.indexOf("fbse-") !== 0; }).join(" ");
        if (!el.__fbse) continue;
        el.__fbse = null;
        clearStyle(el);
      }
      rerender();
    },
  };
  Effect.prototype.render = render;
  measureNames();
  rerender();
  return "installed:" + document.querySelectorAll("effects-panel").length;
})();
