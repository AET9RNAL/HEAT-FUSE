/*
 * HEAT Stats leave hook - page-side script for the battle page (battle_app).
 *
 * The game counts a battle the player leaves as a loss and gives no result for it. A battle page that closes
 * looks the same after a leave as after a crash or a lost connection, so the recorder must hear about the
 * leave before the page closes. The page closes within a second of the call, which is too fast for a poll,
 * so each event goes out at once through the CDP binding the plugin adds. The queue is the fallback when
 * the binding is missing.
 *
 * The controller's methods are non-configurable MobX getters, so the hook puts a Proxy in place of the
 * controller on the shared context. The leave and quit dialogs read the controller from that context
 * at call time. The game's own method always runs after the report.
 *
 *   window.__fuseLeaveCfg       - written by the plugin: sig, binding name
 *   window.__fuseLeave.take()   - drained by the plugin: events since the last call
 */
(function () {
  var CFG = window.__fuseLeaveCfg || {};
  var TAG = "__fuseLeave";
  if (window[TAG] && window[TAG].dispose) window[TAG].dispose();

  var BINDING = String(CFG.binding || "");
  /** Controller method -> the kind the recorder files. */
  var KINDS = { leaveMatch: "leave", quitBattle: "quit_battle", quitGame: "quit_game" };

  /** Climbs React fibers until an object passes `test`. Read only. */
  function findBag(test) {
    var roots = document.querySelectorAll("#root, body > div, [class]");
    var visited = new Set();
    function check(v) {
      try { return v && typeof v === "object" && test(v) ? v : null; } catch (e) { return null; }
    }
    for (var i = 0; i < roots.length; i++) {
      var keys = Object.keys(roots[i]);
      var key = null;
      for (var j = 0; j < keys.length; j++) {
        if (keys[j].indexOf("__reactFiber$") === 0) { key = keys[j]; break; }
      }
      for (var f = key && roots[i][key], n = 0; f && n < 900 && !visited.has(f); n++, f = f.return) {
        visited.add(f);
        var cands = [f.memoizedProps, f.stateNode];
        for (var c = 0; c < cands.length; c++) {
          var o = cands[c];
          if (!o || typeof o !== "object") continue;
          if (check(o)) return o;
          var ok = Object.keys(o);
          for (var k = 0; k < ok.length; k++) {
            var d = Object.getOwnPropertyDescriptor(o, ok[k]);
            if (d && "value" in d && check(d.value)) return d.value;
          }
        }
        for (var h = f.memoizedState, q = 0; h && q < 60; h = h.next, q++) {
          var m = h.memoizedState;
          var hit = check(m) || (m && (check(m.current) || check(m.ctx)));
          if (hit) return hit;
        }
      }
    }
    return null;
  }

  var ctx = findBag(function (v) { return v.BattleAppController; });
  if (!ctx) return "no controller";
  var real = ctx.BattleAppController;
  var queue = [];

  function penalty() {
    try { return !!ctx.store.GameInfoStore.gameInfo.value.isAbandonPenaltyEnabled; } catch (e) { return null; }
  }

  function report(kind) {
    try {
      var ev = { kind: kind, penalty: penalty(), at: Date.now() };
      queue.push(ev);
      if (BINDING && typeof window[BINDING] === "function") window[BINDING](JSON.stringify(ev));
    } catch (e) {}
  }

  var wrapped = {};
  Object.keys(KINDS).forEach(function (name) {
    wrapped[name] = function () {
      report(KINDS[name]);
      return Reflect.get(real, name, real).apply(real, arguments);
    };
  });

  // Reflect.get with the real controller as receiver, so MobX getters never see the Proxy as `this`.
  var proxy = new Proxy(real, {
    get: function (target, key) {
      return Object.prototype.hasOwnProperty.call(wrapped, key) ? wrapped[key] : Reflect.get(target, key, target);
    },
  });
  ctx.BattleAppController = proxy;

  window[TAG] = {
    sig: String(CFG.sig || ""),
    take: function () {
      var out = queue;
      queue = [];
      return out;
    },
    dispose: function () {
      if (ctx.BattleAppController === proxy) ctx.BattleAppController = real;
      window[TAG] = null;
    },
  };
  return "installed: penalty=" + penalty();
})();
