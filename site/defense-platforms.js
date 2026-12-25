// Fixed upper decks give a stable foothold even while a gun turns or recoils.
// Index each footprint into every touched 4 m cell, only on roster changes.
(() => {
  "use strict";
  const cells = new Map();
  const key = (x,z) => Math.floor(x/4) + 4096*Math.floor(z/4);
  function update(towers, config) {
    const world = window.__campusWorld;
    const feet = cells.size && world?.getPlayer()?.position;
    const pos = feet && {x:feet[0], z:feet[2]};
    const stood = feet && Math.abs(ground(pos,feet[1]+.025,-Infinity)-feet[1]) < .03;
    cells.clear();
    for (const [,kind,,[x,y,z]] of towers) {
      const trap = kind === 14;
      const top = y + (trap ? .22 : config.towerHeights[kind]) * config.unit;
      const radius = (trap ? .97 : .55) * config.unit;
      const pad = {x,y,z,top,radius,trap};
      const range = radius + .4;
      for (let i=Math.floor((x-range)/4); i<=Math.floor((x+range)/4); i++) {
        for (let j=Math.floor((z-range)/4); j<=Math.floor((z+range)/4); j++) {
          const id = i + 4096*j;
          if (!cells.has(id)) cells.set(id, []);
          cells.get(id).push(pad);
        }
      }
    }
    if (stood && ground(pos,feet[1]+.025,-Infinity) < feet[1]-.03) world.recheckFooting();
  }

  function ground(pos, limit, floor) {
    const pads = cells.get(key(pos.x,pos.z));
    if (!pads) return floor;
    for (const t of pads) {
      if (t.top > limit || t.top <= floor) continue;
      const dx=pos.x-t.x, dz=pos.z-t.z;
      if (t.trap ? Math.max(Math.abs(dx),Math.abs(dz)) <= t.radius :
          dx*dx+dz*dz <= (t.radius+.14)**2) floor=t.top;
    }
    return floor;
  }

  function slide(prev, next, air, config, contact) {
    const pads = cells.get(key(next.x,next.z));
    if (!pads) return;
    for (const t of pads) {
      if (t.trap || prev.y+config.height <= t.y || prev.y+(air ? .025 : config.stepUp) >= t.top) continue;
      const dx=next.x-t.x, dz=next.z-t.z, radius=t.radius+config.radius;
      const distance2=dx*dx+dz*dz;
      if (distance2 >= radius*radius || distance2 < 1e-9) continue;
      // A player already inside a newly placed tower must be able to walk out.
      const distance=Math.sqrt(distance2), nx=dx/distance, nz=dz/distance;
      const depth=Math.min(radius-distance,(prev.x-next.x)*nx+(prev.z-next.z)*nz);
      if (depth<=0) continue;
      next.x+=nx*depth;
      next.z+=nz*depth;
      if (contact && contact.depth<depth) {
        contact.depth=depth;
        contact.x=nx;
        contact.z=nz;
      }
    }
  }

  // Probe both ways starting just above the surface. A ray cast down from
  // above a ceiling would incorrectly approve a turret that pierces the floor.
  function clearSite(world, point, height) {
    const [x,y,z]=point;
    const ray={origin:[x,y+.32,z],direction:[0,-1,0]};
    for (const [a,b] of [[0,0],[.8,.8],[-.8,.8],[.8,-.8],[-.8,-.8]]) {
      ray.origin[0]=x+a;
      ray.origin[2]=z+b;
      ray.direction[1]=-1;
      if (Math.abs(world.sightDistance(ray,.7)-.32)>.22) return false;
      ray.direction[1]=1;
      const limit=Math.max(.02,height-.32);
      if (world.sightDistance(ray,limit)<limit-.01) return false;
    }
    return true;
  }

  window.__defensePlatforms = {update, ground, slide, clearSite};
})();
