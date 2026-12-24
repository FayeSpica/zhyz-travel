// Surface scars share one small texture atlas and a single transparent mesh.
// A shotgun pattern is one quad, not a raycast and a draw call per pellet.
(() => {
  "use strict";
  // Tile, world radius, lifetime (ms). These are gun IDs, not df_shot FX IDs.
  const types = {
    0:[0,.17,7500], 1:[1,.48,8100], 2:[2,1.14,12000],
    5:[3,.135,6800], 6:[4,.275,9500], 7:[5,.102,4900],
    8:[6,.38,5800], 9:[7,.32,7600]
  };
  const max = 64, cell = 128;

  function atlas(kit) {
    const canvas = document.createElement("canvas");
    canvas.width = 4*cell;
    canvas.height = 2*cell;
    const ctx = canvas.getContext("2d");
    let seed = 647;
    const rand = () => ((seed = Math.imul(seed,1664525)+1013904223) >>> 0)/4294967296;
    function haze(r,center,body,edge) {
      const gradient = ctx.createRadialGradient(0,0,0,0,0,r);
      gradient.addColorStop(0,center);
      gradient.addColorStop(.55,body);
      gradient.addColorStop(1,edge);
      ctx.fillStyle = gradient;
      ctx.fillRect(-r,-r,2*r,2*r);
    }
    function chip(r,fill,jag=.28) {
      ctx.fillStyle = fill;
      ctx.beginPath();
      for(let i=0;i<19;i++){
        const a=i*2*Math.PI/19, size=r*(1-jag*rand());
        ctx.lineTo(Math.cos(a)*size,Math.sin(a)*size);
      }
      ctx.closePath();
      ctx.fill();
    }
    function fractures(n,reach,color) {
      ctx.strokeStyle=color;
      for(let i=0;i<n;i++){
        ctx.save();
        ctx.rotate((i+rand())*2*Math.PI/n);
        const length=reach*(.54+rand()*.44);
        ctx.lineWidth=1.2+rand()*1.7;
        ctx.beginPath();
        ctx.moveTo(0,0);
        for(let j=1;j<=5;j++)ctx.lineTo(length*j/5,rand()*9-4.5);
        ctx.stroke();
        ctx.restore();
      }
    }
    function hole(n,r) {
      haze(56,"#151419f5","#33291e79","#150c0300");
      fractures(n,56,"#221c18c8");
      chip(r*1.45,"#e5d6b89a",.51);
      chip(r*1.18,"#66594a");
      chip(r,"#1b1617");
      chip(r*.74,"#06080d");
      for(let i=0;i<n+3;i++){
        ctx.save();
        ctx.rotate(rand()*6.28);
        ctx.translate(r+rand()*(52-r),0);
        chip(1+rand()*3,i%2?"#473734ba":"#e6dbc69d");
        ctx.restore();
      }
    }
    for(let tile=0;tile<8;tile++){
      ctx.save();
      ctx.translate((tile%4+.5)*cell,(Math.floor(tile/4)+.5)*cell);
      if(tile===1){
        for(let j=0;j<8;j++){
          ctx.save();
          const a=j*2.4,r=j?Math.sqrt(j)*16:0,scale=j?.18+rand()*.1:.29;
          ctx.translate(Math.cos(a)*r,Math.sin(a)*r);
          ctx.scale(scale,scale);
          hole(3,26);
          ctx.restore();
        }
      }else if(tile===2){
        // Powder-black centre and an uneven fringe of ejecta.
        haze(59,"#090809fb","#301d13a7","#40241000");
        for(let j=0;j<32;j++){
          ctx.save();
          ctx.rotate(j*2.4);
          ctx.translate(16+rand()*13,0);
          ctx.scale(1,.09+rand()*.28);
          chip(12+rand()*18,j%4?"#17100f62":"#a35c2a71",.51);
          ctx.restore();
        }
        fractures(10,51,"#2e180fa6");
        chip(22,"#211211ba");
        chip(14,"#0a090cee");
      }else if(tile===6||tile===7){
        const rail=tile===7;
        if(rail)ctx.scale(.48,1);
        haze(60,"#050715","#15122dd7","#0d142800");
        fractures(rail?8:5,53,rail?"#b998ffba":"#51ffecb2");
        chip(36,rail?"#8c6af6b7":"#00aca6b7");
        chip(29,rail?"#e1d1ff":"#a1ffff");
        chip(25,"#111326");
        chip(15,"#060612");
      }else if(tile===4){
        fractures(9,59,"#211719aa");
        hole(6,16);
      }else if(tile===3){
        ctx.scale(.77,1);
        hole(6,22);
      }else if(tile===5){
        hole(2,27);
      }else hole(8,24);
      ctx.restore();
    }
    const tex=new kit.CanvasTex(canvas);
    tex.colorSpace=kit.SRGB;
    tex.anisotropy=2;
    return tex;
  }

  window.__createDefenseDecals = function(kit) {
    const {Vector3:V,scene}=kit;
    const geo=new kit.BufferGeo(),positions=new kit.F32(new Float32Array(max*12),3);
    const uv=new kit.F32(new Float32Array(max*8),2),color=new kit.F32(new Float32Array(max*16).fill(1),4);
    const indices=[];
    for(let i=0;i<max*4;i+=4)indices.push(i,i+1,i+2,i,i+2,i+3);
    geo.setIndex(indices);
    geo.setAttribute("position",positions);
    geo.setAttribute("uv",uv);
    geo.setAttribute("color",color);
    const mat=new kit.Basic({map:atlas(kit),vertexColors:true,transparent:true,depthWrite:false,
      polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2});
    const mesh=new kit.Mesh(geo,mat);
    mesh.name="Defense impacts";
    mesh.frustumCulled=false; // Quads are already in world space and change with each hit.
    mesh.visible=false;
    scene.add(mesh);

    const normal=new V(),direction=new V(),right=new V(),up=new V(),center=new V(),probe=new V();
    const ray={origin:[0,0,0],direction:[0,0,0]};
    // Four short probes in the neighbourhood of a confirmed hit. A difference
    // across each pair gives the slope, an inconsistent midpoint indicates
    // an edge or a separate surface. Never fall back to a camera-facing sprite.
    function fit(point,origin){
      center.fromArray(point);
      direction.fromArray(origin).sub(center).negate();
      if(direction.lengthSq()<.0001)return false;
      direction.normalize();
      if(Math.abs(direction.y)<.9)right.set(direction.z,0,-direction.x).normalize();
      else right.set(0,-direction.z,direction.y).normalize();
      up.crossVectors(direction,right);
      direction.toArray(ray.direction);
      const depth=.68,step=.025;
      function sample(axis,sign){
        probe.copy(center).addScaledVector(direction,-depth).addScaledVector(axis,sign*step).toArray(ray.origin);
        return window.__campusWorld.sightDistance(ray,depth*2)-depth;
      }
      const u=sample(right,1),v=sample(right,-1),s=sample(up,1),t=sample(up,-1);
      if(!(Math.max(Math.abs(u),Math.abs(v),Math.abs(s),Math.abs(t))<depth-.001 &&
           Math.max(Math.abs(u+v),Math.abs(s+t))<.018))return false;
      right.addScaledVector(direction,(u-v)/(2*step)).normalize();
      up.addScaledVector(direction,(s-t)/(2*step)).normalize();
      normal.crossVectors(right,up).normalize();
      if(normal.dot(direction)>0)normal.negate();
      center.addScaledVector(direction,(u+v+s+t)*.25).addScaledVector(normal,.003);
      return true;
    }
    // Large blast and scatter patterns should not hang off handrails or wrap
    // a wall corner. Test the outer footprint with short perpendicular rays.
    function supportedRadius(radius){
      if(radius<.28)return radius;
      probe.copy(normal).negate().toArray(ray.direction);
      for(const axis of [right,up])for(const sign of [-1,1]){
        probe.copy(center).addScaledVector(axis,radius*.72*sign).addScaledVector(normal,.08).toArray(ray.origin);
        if(Math.abs(window.__campusWorld.sightDistance(ray,.16)-.083)>.02)return .11;
      }
      return radius;
    }
    const slots=Array.from({length:max},()=>({point:new V(),until:0}));
    let count=0,nextFrame=0,disposed=false;
    const coarse=matchMedia("(pointer:coarse)").matches;
    const reduced=()=>coarse||document.body?.classList.contains("siege-low");
    function drawCount(){
      mesh.visible=count>0;
      geo.setDrawRange(0,count*6);
      window.__campusRequestRender?.();
    }
    function opacity(i,a){
      for(let j=i*4;j<i*4+4;j++)color.setW(j,a);
      color.needsUpdate=true;
    }
    function mark(k,point,origin){
      if(disposed||!types[k]||!point||!origin||!window.__campusWorld?.sightDistance)return;
      const now=performance.now(),limit=reduced()?24:max;
      const [tile,size,life]=types[k];
      let index=count,oldest=Infinity;
      center.fromArray(point);
      for(let i=0;i<count;i++){
        const slot=slots[i];
        // Sustained fire at a single spot refreshes it without extra queries or overdraw.
        if(slot.k===k&&slot.point.distanceToSquared(center)<.0004){
          slot.until=now+life;
          opacity(i,1);
          window.__campusRequestRender?.();
          return;
        }
        if(count>=limit&&slot.until<oldest){oldest=slot.until;index=i}
      }
      if(!fit(point,origin))return;
      right.applyAxisAngle(normal,Math.random()*Math.PI*2);
      up.crossVectors(normal,right).normalize();
      const radius=supportedRadius(size*(.91+Math.random()*.17));
      const slot=slots[index];
      slot.k=k;
      slot.until=now+life;
      slot.point.fromArray(point);
      for(let j=0;j<4;j++){
        const x=j===1||j===2?1:0,y=j>=2?1:0;
        probe.copy(center).addScaledVector(right,(2*x-1)*radius).addScaledVector(up,(2*y-1)*radius);
        positions.setXYZ(index*4+j,probe.x,probe.y,probe.z);
        uv.setXY(index*4+j,(tile%4+x)/4,1-(Math.floor(tile/4)+1-y)/2);
      }
      if(index===count)count++;
      positions.needsUpdate=uv.needsUpdate=true;
      opacity(index,1);
      drawCount();
    }
    function frame(now){
      if(disposed||!count||now<nextFrame)return;
      const low=reduced();
      nextFrame=now+(low?80:50);
      let changed=false;
      // Pack from the end so expired decals leave no transparent triangles.
      if(low&&count>24){count=24;changed=true}
      for(let i=count-1;i>=0;i--){
        const left=slots[i].until-now;
        if(left>1300)continue;
        changed=true;
        if(left>0){
          opacity(i,left/1300);
          continue;
        }
        count--;
        if(i!==count){
          const tail=slots[count];
          slots[count]=slots[i];
          slots[i]=tail;
          for(const attr of [positions,uv,color]){
            const step=4*attr.itemSize;
            attr.array.copyWithin(i*step,count*step,(count+1)*step);
            attr.needsUpdate=true;
          }
        }
      }
      if(changed)drawCount();
    }
    function dispose(){
      if(disposed)return;
      disposed=true;
      mesh.removeFromParent();
      geo.dispose();mat.map.dispose();mat.dispose();
      window.__campusRequestRender?.();
    }
    return {mark,frame,dispose};
  };
})();
