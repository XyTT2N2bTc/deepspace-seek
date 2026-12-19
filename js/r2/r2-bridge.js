// @ts-check
// R2 跨模块桥：世界层开局后同步玩家文化到科技层；科技层造出舰船后激活世界层舰船。
// 只做运行时挂钩，不修改 R1/其他模块源码；所有目标模块缺失时安静降级。
(function () {
  'use strict';
  const R2 = globalThis.R2 = globalThis.R2 || {};

  /** 当前是否还在世界层；只在已开局时同步。 */
  function syncPlayer() {
    const T = R2.tech;
    const W = R2.world;
    if (!T || !W) return null;
    try {
      if (typeof T.syncPlayerFromWorld === 'function') {
        const result = T.syncPlayerFromWorld();
        if (result) return result;
      }
      const leader = typeof W.playerLeader === 'function' ? W.playerLeader() : null;
      if (leader && typeof T.setPlayer === 'function') return T.setPlayer(leader);
    } catch (err) {
      console.warn('[R2.bridge] syncPlayer failed', err);
    }
    return null;
  }

  /** 科技层舰船完成：把最新的玩家舰船激活到世界层。 */
  function activatePlayerShip(ship) {
    const W = R2.world;
    const T = R2.tech;
    if (!W || !T || !ship || typeof W.enableShip !== 'function') return { ok: false, reason: 'no_bridge' };
    let leader = ship.owner || null;
    try {
      const player = typeof W.playerLeader === 'function' ? W.playerLeader() : null;
      if (!player) return { ok: false, reason: 'no_world_start' };
      // 科技层只造玩家舰；owner 为空时按玩家处理。
      if (leader && leader !== player) return { ok: false, reason: 'not_player_ship' };
      leader = player;
      const stats = ship.stats || {};
      const attack = Math.max(0, Math.round(Number(stats.dps) || 0));
      const defense = Math.max(0, Math.round((Number(stats.maxShield) || Number(stats.shieldMax) || 0) + (Number(stats.maxArmor) || Number(stats.armorMax) || 0)));
      const fuelCap = Math.max(0, Math.round(Number(stats.fuel) || 0));
      const cargoCap = Math.max(0, Math.round(Number(stats.cargo) || 0));
      const enabled = W.enableShip(leader, { attack, defense, fuelCap, cargoCap });
      if (!enabled || enabled.ok === false) {
        console.warn('[R2.bridge] enableShip failed', enabled);
        return enabled || { ok: false, reason: 'enable_failed' };
      }
      // 若世界中该舰仍没有燃料且核心库存里有能量块，不自动消耗；由星图 HUD 的加注按钮决定。
      if (typeof W.syncShip === 'function') {
        try { W.syncShip(leader, { attack, defense, fuelCap, cargoCap }); } catch (err) { console.warn('[R2.bridge] syncShip failed', err); }
      }
      console.info('[R2.bridge] player ship activated', { leader, shipId: ship.id, attack, defense, fuelCap, cargoCap });
      return enabled;
    } catch (err) {
      console.warn('[R2.bridge] activatePlayerShip failed', err);
      return { ok: false, reason: 'bridge_error' };
    }
  }

  /** 注册所有桥接钩子；重复调用不重复挂。 */
  function install() {
    if (R2.bridge && R2.bridge.installed) return;
    R2.bridge = R2.bridge || {};
    R2.bridge.syncPlayer = syncPlayer;
    R2.bridge.activatePlayerShip = activatePlayerShip;
    R2.bridge.installed = true;
    if (typeof dss !== 'undefined' && dss && typeof dss.on === 'function') {
      dss.on('boot', function () {
        syncPlayer();
        // 启动/读档后，把已完成的科技船同步给仍处于未激活的世界层舰船（若有）。
        const T = R2.tech;
        if (T && typeof T.getShips === 'function' && R2.world && typeof R2.world.playerLeader === 'function') {
          try {
            const ships = T.getShips() || [];
            const leader = R2.world.playerLeader();
            const ship = ships.filter(function (s) { return s && s.owner === leader; }).slice(-1)[0];
            const cur = R2.world.ship ? R2.world.ship() : null;
            if (ship && cur && cur.active === false && cur.destroyed === false && typeof R2.world.enableShip === 'function') {
              activatePlayerShip(ship);
            }
          } catch (err) { console.warn('[R2.bridge] boot ship sync failed', err); }
        }
      });
      dss.on('r2_world_start', function () { syncPlayer(); });
      dss.on('r2_research_done', function () {
        try { if (R2.world && typeof R2.world.refreshPlayerTech === 'function') R2.world.refreshPlayerTech(); } catch (err) { /* 不阻塞 */ }
      });
      dss.on('r2_ship_built', function (payload) {
        activatePlayerShip(payload && payload.ship);
      });
    }
  }

  install();
})();
