// Defense overlay on the campus map. All coordinates use the map's 240 × 400 logical space.
// The main map draws the player, teammates and enemy markers after this pass.
(() => {
  "use strict";
  const ink="#0a1b29", pale="#e5fcff";
  const routes=["#ffac52","#c397ff","#46d9ff"], names=["南","东","西"];
  const towers=["#ffda7a","#58f4dc","#ff7761"];
  const W=240,H=400;
  let cache;

  function path(ctx,points,closed=false){
    ctx.beginPath();ctx.moveTo(...points[0]);
    for(let i=1;i<points.length;i++)ctx.lineTo(...points[i]);
    if(closed)ctx.closePath();
  }
  function fill(ctx,color){ctx.fillStyle=color;ctx.fill()}
  function line(ctx,color,width){ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke()}
  function dot(ctx,x,y,r,color,border,width){
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);fill(ctx,color);
    if(border)line(ctx,border,width);
  }
  function type(ctx,word,x,y,size,color){
    ctx.fillStyle=color;ctx.textAlign="center";ctx.textBaseline="middle";
    ctx.font='bold '+size+'px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(word,x,y);
  }
  function plate(ctx,x,y,w,h,c){
    const l=x-w/2,r=l+w,t=y-h/2,b=t+h;
    path(ctx,[[l+c,t],[r,t],[r,b-c],[r-c,b],[l,b],[l,t+c]],true);
  }
  function badge(ctx,gate,i,small,active){
    const {x,y,w,h}=gate,c=routes[i];
    plate(ctx,x,y,w,h,small?7:4);
    fill(ctx,active?c:ink);line(ctx,active?pale:c,small?2.7:1.4);
    if(!small){
      // Castle silhouette with an open arch.
      ctx.save();ctx.translate(x-13,y);
      path(ctx,[[-5,-5],[-3,-5],[-3,-3],[-1,-3],[-1,-5],[1,-5],[1,-3],[3,-3],[3,-5],[5,-5],[5,5],[2,5],[2,1],[0,-1],[-2,1],[-2,5],[-5,5]],true);
      fill(ctx,active?ink:c);ctx.restore();
    }
    type(ctx,names[i]+(small?"":"门"),x+(small?0:6),y+.6,small?24:11.4,active?ink:c);
  }
  function crystal(ctx,at,small){
    const [x,y]=at,r=small?16:11,py=y-(small?46:36);
    path(ctx,[[x,y],[x,py]]);line(ctx,ink,4);line(ctx,"#65f6ff",1.6);
    dot(ctx,x,y,small?5:3,"#c2ffff",ink,1);
    ctx.save();ctx.translate(x,py);ctx.scale(r,r);
    dot(ctx,0,0,1.16,ink,"#57e6ff",.109);
    path(ctx,[[0,-.99],[.69,-.19],[.47,.47],[0,1],[-.46,.47],[-.69,-.19]],true);
    fill(ctx,"#2477ec");line(ctx,"#b9ffff",.081);
    path(ctx,[[0,-.99],[-.66,-.18],[-.219,.03]],true);fill(ctx,"#9cffff");
    path(ctx,[[0,-.99],[.68,-.18],[.24,.03]],true);fill(ctx,"#3ecaff");
    path(ctx,[[0,-.99],[.24,.03],[0,.95],[-.23,.03]],true);fill(ctx,pale);
    path(ctx,[[-.219,.03],[0,.95],[-.47,.45]],true);fill(ctx,"#64beff");
    ctx.restore();
    if(!small)type(ctx,"水晶",x+26,py,11,pale);
  }

  function chevron(ctx,x,y,angle,size,color){
    ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(size,size);
    path(ctx,[[.9,0],[-.58,-.81],[-.21,0],[-.58,.81]],true);
    line(ctx,ink,.47);fill(ctx,color);ctx.restore();
  }
  function lane(ctx,points,color,small){
    const width=small?7.4:4.4;
    ctx.beginPath();ctx.moveTo(...points[0]);
    for(let i=1;i<points.length-1;i++){
      const [x,y]=points[i],a=points[i-1],b=points[i+1];
      const r=Math.min(5,Math.hypot(x-a[0],y-a[1])*.36,Math.hypot(x-b[0],y-b[1])*.36);
      ctx.arcTo(x,y,...b,r);
    }
    ctx.lineTo(...points.at(-1));
    line(ctx,ink,width+3);line(ctx,color,width);
    line(ctx,"#ffffff4a",width*.26);
    // Arc-length spacing keeps the route legible even on the short eastern branch.
    const segments=[];
    let total=0;
    for(let i=1;i<points.length;i++){
      const [x,y]=points[i-1],dx=points[i][0]-x,dy=points[i][1]-y,len=Math.hypot(dx,dy);
      if(!len)continue;
      segments.push({x,y,dx,dy,len,start:total});total+=len;
    }
    const count=Math.max(1,Math.round(total/(small?54:36)));
    for(let i=0;i<count&&total>0;i++){
      const d=total*(i+.5)/count,s=segments.find(v=>v.start+v.len>=d);
      if(!s)continue;
      const u=(d-s.start)/s.len;
      chevron(ctx,s.x+u*s.dx,s.y+u*s.dy,Math.atan2(s.dy,s.dx),small?7.2:4.65,pale);
    }
  }

  function towerMark(ctx,x,y,k,level,small){
    const c=towers[k];
    if(small){dot(ctx,x,y,4.2,c,ink,1.5);return}
    ctx.save();ctx.translate(x,y);
    path(ctx,[[-5,-3],[0,-6],[5,-3],[5,3],[0,6],[-5,3]],true);
    fill(ctx,ink);line(ctx,c,1.2);
    if(k===0){
      path(ctx,[[-2,2],[-2,-2.6],[2,-2.6],[2,2],[0,.8]],true);fill(ctx,c);
    }else if(k===1){
      for(let i=0;i<3;i++){
        ctx.rotate(Math.PI/3);path(ctx,[[0,-3.2],[0,3.2]]);line(ctx,c,1.15);
      }
    }else dot(ctx,0,0,1.94,c);
    ctx.restore();
    if(level>1)for(let i=0;i<level;i++)dot(ctx,x+(i-(level-1)/2)*3,y+7,1.11,c,ink,.55);
  }

  // Fixed callouts should not drift as a wave passes. Keep a small anchor on each
  // footprint and spread the expanded badges around crowded bends in build order.
  function towerLayout(gates,world,x,y,home,merge,paths){
    const reserved=[[...home,16],[...merge,11],[home[0],home[1]-36,18]];
    for(const road of paths)for(let i=1;i<road.length;i++){
      const [a,b]=road[i-1],dx=road[i][0]-a,dy=road[i][1]-b;
      const steps=Math.ceil(Math.hypot(dx,dy)/10);
      for(let j=0;j<steps;j++)reserved.push([a+dx*j/steps,b+dy*j/steps,10]);
    }
    const result=[];
    for(const [,kind,level,p] of world){
      if(!p)continue;
      const px=x(p[0]),py=y(-p[2]);
      let tx=px,ty=py;
      for(let i=0;i<41;i++){
        const angle=i*2.4,r=i?Math.sqrt(i)*8+7:0;
        const u=px+Math.cos(angle)*r,v=py+Math.sin(angle)*r;
        if(u<7||v<8||u>W-7||v>H-9)continue;
        if(gates.some(g=>Math.abs(u-g.x)<g.w/2+6&&Math.abs(v-g.y)<g.h/2+7))continue;
        if(reserved.some(([a,b,d])=>(u-a)**2+(v-b)**2<d*d))continue;
        tx=u;ty=v;break;
      }
      reserved.push([tx,ty,14]);
      result.push({kind,level,px,py,tx,ty});
    }
    return result;
  }

  function build(src,x,y,config,small){
    const layer=document.createElement("canvas");
    layer.width=src.width;layer.height=src.height;
    const ctx=layer.getContext("2d");
    ctx.setTransform(src.width/W,0,0,src.height/H,0,0);
    ctx.lineCap=ctx.lineJoin="round";
    // Reuse the exact roads, buildings and campus boundary already painted by the map.
    // Composite once per layout instead of redrawing shadows or recolouring pixels per tick.
    ctx.drawImage(src,0,0,W,H);
    ctx.globalCompositeOperation="source-atop";ctx.fillStyle="#143244d7";ctx.fillRect(0,0,W,H);
    ctx.globalCompositeOperation="destination-over";
    ctx.fillStyle="#0e1e2f";ctx.fillRect(0,0,W,H);
    ctx.globalCompositeOperation="source-over";
    const wash=ctx.createLinearGradient(0,0,W,H);
    wash.addColorStop(0,"#23435929");wash.addColorStop(1,"#18374742");
    ctx.fillStyle=wash;ctx.fillRect(0,0,W,H);
    ctx.beginPath();
    for(let i=0;i<W;i+=20){ctx.moveTo(i,0);ctx.lineTo(i,H)}
    for(let i=0;i<H;i+=20){ctx.moveTo(0,i);ctx.lineTo(W,i)}
    line(ctx,"#bceaff16",.52);
    ctx.strokeStyle="#aacbda69";ctx.lineWidth=1;ctx.strokeRect(.7,.7,W-1.4,H-1.4);
    if(!small){
      // Reserve the top-right corner for the map close button.
      type(ctx,"守晶战术图",132,22,13,pale);
      plate(ctx,132,42,96,17,3);fill(ctx,"#0a1726df");line(ctx,"#79b4c95e",.7);
      path(ctx,[[203,76],[209,93],[203,89],[197,93]],true);fill(ctx,pale);
      type(ctx,"N",203,67,10,pale);
      plate(ctx,181,160,86,73,6);fill(ctx,"#0c202ee6");line(ctx,"#abcbd647",.8);
      ["双联机炮","低温力场","爆破炮台"].forEach((name,k)=>{
        towerMark(ctx,152,139+21*k,k,1,false);
        type(ctx,name,189,139+21*k,10.5,pale);
      });
    }
    const points=config.roads.map(road=>road.map(p=>[x(p[0]),y(-p[2])]));
    const home=points[0].at(-1),merge=points[0].at(-3);
    const labels=small?[[121,374],[146,94],[23,342]]:[[119,374],[145,94],[27,339]];
    const gates=points.map((road,i)=>{
      // The south and west lanes join just before the arch, preserve the final bend.
      lane(ctx,road.slice(0,-2),routes[i],small);
      const [px,py]=road[0],[gx,gy]=labels[i];
      path(ctx,[[px,py],[gx,gy]]);line(ctx,ink,3);line(ctx,routes[i],1.69);
      dot(ctx,px,py,small?6:4,ink,routes[i],small?2.5:1.7);
      const gate={x:gx,y:gy,w:small?36:48,h:small?34:21};
      badge(ctx,gate,i,small,false);
      return gate;
    });
    path(ctx,[merge,home]);line(ctx,ink,6);line(ctx,pale,2.7);
    dot(ctx,...merge,small?6.3:4.3,ink,pale,small?2.6:1.5);
    crystal(ctx,home,small);
    return {layer,gates,small,home,merge,paths:points,roads:config.roads};
  }

  window.drawDefenseMap=function(ctx,players,x,y,config,state){
    if(!config?.roads?.length)return;
    const small=!document.getElementById("tourBox")?.classList.contains("map-expanded");
    if(!cache||cache.roads!==config.roads||cache.small!==small||cache.layer.width!==ctx.canvas.width){
      cache=build(ctx.canvas,x,y,config,small);
    }
    ctx.save();ctx.lineCap=ctx.lineJoin="round";
    ctx.drawImage(cache.layer,0,0,W,H);
    const lane=state?.lane;
    if(cache.gates[lane])badge(ctx,cache.gates[lane],lane,small,true);
    if(!small){
      const alert=cache.gates[lane]&&Number.isFinite(state.distance);
      const label=alert?names[lane]+"门来袭 · "+state.distance+" m":"三路布防";
      type(ctx,label,132,42,9.8,alert?routes[lane]:pale);
    }
    const world=state?.towers;
    if(world?.length){
      if(small){
        for(const [,k,l,p] of world)if(p)towerMark(ctx,x(p[0]),y(-p[2]),k,l,true);
      }else{
        if(cache.world!==world){
          cache.world=world;
          cache.markers=towerLayout(cache.gates,world,x,y,cache.home,cache.merge,cache.paths);
        }
        for(const {kind,px,py,tx,ty} of cache.markers)if(px!==tx||py!==ty){
          path(ctx,[[px,py],[tx,ty]]);line(ctx,ink,2);line(ctx,towers[kind],.82);
          dot(ctx,px,py,1.86,towers[kind],ink,.77);
        }
        for(const {kind,level,tx,ty} of cache.markers) towerMark(ctx,tx,ty,kind,level,false);
      }
    }
    ctx.restore();
  };
})();
