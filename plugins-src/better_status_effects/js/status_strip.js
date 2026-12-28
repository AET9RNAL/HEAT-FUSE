/*
 * Better Status Effects - page-side script for the vehicle markers (coui://ui/build/markers/index.html).
 *
 * The game keeps one <vehicle-effect> in the marker's <effects-panel> for each listed effect. This script replaces
 * the markup of that element, moves the panel below the health bar, and gives each effect its place in the strip:
 * the newest effect is wide, the older ones are squares. The bars bind to the game's own models, so the game moves
 * them in its own frame.
 *
 * The plugin writes window.__fuseBseCfg ({ css, sig }) in the same evaluate. Sizes are in rem, a 1080p pixel.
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
  var PER_ROW = 4;
  var NAME_SIZE = 10;
  var MIN_NAME_SIZE = 7.5;
  var NAME_LEFT = 21; // frame, icon and margin before the name
  var NAME_RIGHT = 4;

  var OFF = 0;
  var BUILD = 1;
  var ACTIVE = 2;
  var MAJOR_EFFECT_LABEL = 4;

  // The plugin process can end with no chance to clean up, so the strip removes itself when the checks stop.
  var LEASE_MS = 5000;
  var leaseStart = Date.now();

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
  var GROUPS = ["damage", "control", "weak", "shield"];

  var seq = 0;
  var frame = 0;
  var waiting = [];
  var nameSizes = {};
  var stockRender = Effect.prototype.render;

  function toggle(el, name, on) {
    if (el.classList.contains(name) !== on) el.classList[on ? "add" : "remove"](name);
  }

  function place(el, prop, rem) {
    var value = rem + "rem";
    if (el.style[prop] !== value) el.style[prop] = value;
  }

  /** Upper case here and not in CSS: the renderer applies text-transform late, so the measured width is wrong. */
  function effectName(key) {
    var text = key ? engine.translate(key) : "";
    return text && text !== key ? String(text).toUpperCase() : "";
  }

  function face(ink) {
    return (
      '<div class="fbse-face"><div class="fbse-icon' + (ink ? " fbse-icon-ink" : "") + '"></div>' +
      '<div class="fbse-name' + (ink ? " fbse-name-ink" : "") + '"></div></div>'
    );
  }

  function render() {
    var panel = this.parentElement;
    var bind = this.getAttribute("model");
    var parts = /^\{\{([^.}]+)\.statusEffects\}\}\['(.*)'\]$/.exec(bind || "");
    if (!panel || !parts) return stockRender.call(this);

    this.__fbse = { panel: panel, model: parts[1], key: parts[2], state: OFF, seq: 0, label: -1, icon: "", name: "" };
    this.classList.add("fbse-chip");
    this.classList.add("fbse-off");

    var view = "{{" + parts[1].replace("StatusEffects", "DefaultView") + "}}";
    // An effect with no end reports no progress. It draws a full bar.
    var share = "(" + bind + ".phase === 1 || " + bind + ".progress > 0 ? " + bind + ".progress : 100)";
    var ending = bind + ".phase !== 1 && " + bind + ".progress > 0 && " + bind + ".progress < 25";
    return (
      '<div class="fbse-box" data-bind-class-toggle="fbse-box-ending:' + ending + '"' +
      ' data-bind-fuse-bse-state="' + bind + ".isActive ? (" + bind + '.phase === 1 ? 1 : 2) : 0">' +
      '<div class="fbse-track" data-bind-class-toggle="fbse-track-ending:' + ending + '"' +
      ' data-bind-fuse-bse-label="' + view + ".isEffectBarSlotVisible ? " + view + '.infoLabelSlotType : -1">' +
      face(false) +
      '<div class="fbse-fill" data-bind-style-width="Math.min(Math.max(' + share + ", 0), 100) + '%'\">" + face(true) + "</div>" +
      "</div></div>"
    );
  }

  /** The game can use a key again for another effect, so each start reads the effect from the model. */
  function identify(chip) {
    var data = chip.__fbse;
    var model = window[data.model];
    var effect = model && model.statusEffects && model.statusEffects[data.key];
    var icon = String((effect && effect.icon) || "");
    if (!icon || icon === data.icon) return;
    var known = EFFECTS[icon.slice(icon.lastIndexOf("/") + 1).replace(/\.\w+$/, "")];
    var group = known ? known[0] : effect.isBuff ? "shield" : "";
    data.icon = icon;
    data.name = effectName(known && known[1]);
    for (var i = 0; i < GROUPS.length; i++) toggle(chip, "fbse-" + GROUPS[i], GROUPS[i] === group);
    chip.style.setProperty("--fbse-icon", "url('coui:/" + icon + "')");
    var names = chip.querySelectorAll(".fbse-name");
    for (var n = 0; n < names.length; n++) names[n].textContent = data.name;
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
    var next = value === null ? (kind === "state" ? OFF : data.label) : Number(value);
    if (data[kind] === next) return;
    data[kind] = next;
    if (kind === "state" && next !== OFF) {
      data.seq = ++seq;
      identify(chip);
    }
    schedule(data.panel);
  }

  function schedule(panel) {
    if (waiting.indexOf(panel) < 0) waiting.push(panel);
    if (!frame) frame = requestAnimationFrame(flush);
  }

  function flush() {
    frame = 0;
    var panels = waiting;
    waiting = [];
    for (var i = 0; i < panels.length; i++) layout(panels[i]);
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
      hero: find("heroLabel"),
      role: find("roleSlot"),
      below: find("bottomSlot"),
      major: primary.querySelector("marker-major-effect"),
    });
  }

  function mark(el, name, on) {
    if (el) toggle(el, name, on);
  }

  function layout(panel) {
    var parts = markerParts(panel);
    if (!parts) return;
    var shown = shownChips(panel);
    var first = Math.min(shown.length, PER_ROW);
    var lead = WIDTH - (first - 1) * (SLOT + GAP);

    for (var i = 0; i < panel.children.length; i++) {
      var hidden = panel.children[i];
      if (hidden.__fbse && shown.indexOf(hidden) < 0) {
        toggle(hidden, "fbse-off", true);
        toggle(hidden, "fbse-moves", false);
      }
    }
    for (var n = 0; n < shown.length; n++) {
      var chip = shown[n];
      var row = Math.floor(n / PER_ROW);
      var col = n % PER_ROW;
      var isNew = chip.classList.contains("fbse-off");
      place(chip, "top", row * (SLOT + GAP));
      place(chip, "left", row || !col ? col * (SLOT + GAP) : lead + GAP + (col - 1) * (SLOT + GAP));
      place(chip, "width", n ? SLOT : lead);
      toggle(chip, "fbse-build", chip.__fbse.state === BUILD);
      toggle(chip, "fbse-off", false);
      if (isNew) moveLater(chip);
      showName(chip, n === 0 && first <= 2 ? lead : 0);
    }

    var label = shown.length ? shown[0].__fbse.label : -1;
    mark(parts.below, "fbse-below-1", label >= 0 && shown.length <= PER_ROW);
    mark(parts.below, "fbse-below-2", label >= 0 && shown.length > PER_ROW);
    mark(parts.major, "fbse-major-off", label === MAJOR_EFFECT_LABEL);
    mark(parts.hero, "fbse-hero-on", label === MAJOR_EFFECT_LABEL);
    mark(parts.role, "fbse-role-on", label === MAJOR_EFFECT_LABEL);
  }

  /** A chip that appears takes its place at once. It slides only from there on. */
  function moveLater(chip) {
    requestAnimationFrame(function () {
      if (!chip.classList.contains("fbse-off")) toggle(chip, "fbse-moves", true);
    });
  }

  function showName(chip, width) {
    var key = chip.__fbse.name;
    if (!width || !key) return applyName(chip, 0);
    var id = key + "|" + width;
    if (nameSizes[id] !== undefined) return applyName(chip, nameSizes[id]);
    applyName(chip, NAME_SIZE);
    measureName(chip, id, width, 4);
  }

  function applyName(chip, size) {
    var names = chip.querySelectorAll(".fbse-name");
    for (var i = 0; i < names.length; i++) {
      if (size) place(names[i], "fontSize", size);
      toggle(names[i], "fbse-name-on", size > 0);
    }
  }

  /** A name that is too long gets a smaller size, or no name below the smallest one. Layout runs after the script. */
  function measureName(chip, id, width, tries) {
    requestAnimationFrame(function () {
      if (nameSizes[id] !== undefined || !window[TAG]) return;
      var name = chip.querySelector(".fbse-name");
      var icon = chip.querySelector(".fbse-icon");
      var rem = icon ? icon.offsetWidth / 17 : 0;
      var used = name && rem ? name.offsetWidth / rem : 0;
      if (!used) return tries > 0 ? measureName(chip, id, width, tries - 1) : undefined;
      var size = Math.floor(Math.min(1, (width - NAME_LEFT - NAME_RIGHT) / used) * NAME_SIZE * 10) / 10;
      nameSizes[id] = size < MIN_NAME_SIZE ? 0 : size;
      schedule(chip.__fbse.panel);
    });
  }

  function rerender() {
    var chips = document.querySelectorAll("vehicle-effect");
    for (var i = 0; i < chips.length; i++) chips[i].update();
  }

  /** The texts of a new game language are ready. */
  function renameAll() {
    nameSizes = {};
    rerender();
  }

  // The page keeps a binding attribute until it closes, so the handler outlives a reload of the plugin and looks up
  // the current script on each call.
  if (!window.__fuseBseBound) {
    window.__fuseBseBound = true;
    ["state", "label"].forEach(function (kind) {
      var call = function (el, value) {
        if (window.__fuseBse) window.__fuseBse.onBinding(kind, el, value);
      };
      engine.registerBindingAttribute("fuse-bse-" + kind, class {
        init(el, value) { call(el, value); }
        update(el, value) { call(el, value); }
        deinit(el) { call(el, null); }
      });
    });
  }

  var style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = String(CFG.css || "");
  document.head.appendChild(style);
  engine.on("cpp.l10n.ready", renameAll);

  var leaseTimer = setInterval(function () {
    if (Date.now() - leaseStart > LEASE_MS) window[TAG].dispose();
  }, 1000);

  window[TAG] = {
    onBinding: onBinding,
    /** Renews the lease. False when the page has a strip from another plugin version. */
    keep: function (sig) {
      leaseStart = Date.now();
      return sig === CFG.sig;
    },
    dispose: function () {
      clearInterval(leaseTimer);
      if (frame) cancelAnimationFrame(frame);
      engine.off("cpp.l10n.ready", renameAll);
      Effect.prototype.render = stockRender;
      window[TAG] = null;
      var old = document.getElementById(STYLE_ID);
      if (old) old.parentElement.removeChild(old);
      var touched = document.querySelectorAll('[class*="fbse-"]');
      for (var i = 0; i < touched.length; i++) {
        var el = touched[i];
        el.className = el.className.split(/\s+/).filter(function (c) { return c.indexOf("fbse-") !== 0; }).join(" ");
        el.__fbseParts = null;
        if (!el.__fbse) continue;
        el.__fbse = null;
        el.style.top = el.style.left = el.style.width = "";
      }
      rerender();
    },
  };
  Effect.prototype.render = render;
  rerender();
  return "installed:" + document.querySelectorAll("effects-panel").length;
})();
