// Enemy nameplates: level, name and health for nearby enemies that are hurt, champions, or targeted.
import * as THREE from 'three';
const V = new THREE.Vector3();
export class Plates {
  constructor(g) { this.g = g; this.root = document.createElement('div'); this.root.id = 'plates'; document.getElementById('ui').appendChild(this.root); this.pool = []; }
  update() {
    const g = this.g, p = g.player; if (!p || g.mode !== 'play') { this.root.style.display = 'none'; return; } this.root.style.display = '';
    const list = g.area.enemies.filter((e) => !e.dead && !e.boss && e.group.visible && e.pos.distanceTo(p.pos) < 16 && (e.hp < e.maxhp || e.champion || e.state === 'chase')).slice(0, 14);
    while (this.pool.length < list.length) { const d = document.createElement('div'); d.className = 'plate'; d.innerHTML = '<b></b><div><i></i></div>'; this.root.appendChild(d); this.pool.push(d); }
    const pl = g.skills.level;
    this.pool.forEach((d, i) => {
      const e = list[i]; if (!e) { d.style.display = 'none'; return; } d.style.display = '';
      const s = g.px.toScreen(V.copy(e.pos).setY(e.pos.y + 2.25 * (e.actor.group.scale.y || 1)));
      d.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -100%)`;
      const diff = (e.lvl || 1) - pl, col = diff >= 5 ? '#ff4a4a' : diff >= 2 ? '#ffb04a' : diff <= -6 ? '#8a8a8a' : '#e8dcc8';
      const name = e.title || e.type[0].toUpperCase() + e.type.slice(1);
      const b = d.firstChild; const txt = `<span style="color:${col}">Lv ${e.lvl || 1}</span> ${name}`; if (b._t !== txt) { b.innerHTML = txt; b._t = txt; }
      d.classList.toggle('champ', !!e.champion);
      d.lastChild.firstChild.style.width = Math.max(0, e.hp / e.maxhp * 100) + '%';
    });
  }
}
