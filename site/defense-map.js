// Defense overlay on the campus map. All coordinates use the map's 240 × 400 logical space.
// The main map draws the player, teammates and enemy markers after this pass.
(() => {
  "use strict";
  const ink="#0a1b29", pale="#e5fcff";
  const routes=["#ffac52","#c397ff","#46d9ff"], names=["南","东","西"];
  const roadNames=["中轴","东道","外环","田径场","转盘","教学区"];
  const groups=["动能","控制","爆破","防空","能量","区域"];
  const colors=["#ffda7a","#58f4dc","#ff7761","#7fc2ff","#c9a2ff","#d5f77e"];
  const towerGroup=[0,1,2,3,0,5,4,2,0,4,1,5,0,2,5];
  const towerColor=kind=>colors[towerGroup[kind]]||pale;
  // Repaint only labels crossed by routes at their native campus coordinates.
  const landmarks=[["厚德楼",-104,231],["生活区",-114,69],["教学区",-91,-97]];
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
    const [x,y]=at,r=small?13:9,px=x+51,py=y-32;
    path(ctx,[[x,y],[x+13,y-2],[px,py]]);line(ctx,ink,3);line(ctx,"#65f6ff",1.2);
    dot(ctx,x,y,small?4:2.4,"#c2ffff",ink,1);
    ctx.save();ctx.translate(px,py);ctx.scale(r,r);
    dot(ctx,0,0,1.16,ink,"#57e6ff",.109);
    path(ctx,[[0,-.99],[.69,-.19],[.47,.47],[0,1],[-.46,.47],[-.69,-.19]],true);
    fill(ctx,"#2477ec");line(ctx,"#b9ffff",.081);
    path(ctx,[[0,-.99],[-.66,-.18],[-.219,.03]],true);fill(ctx,"#9cffff");
    path(ctx,[[0,-.99],[.68,-.18],[.24,.03]],true);fill(ctx,"#3ecaff");
    path(ctx,[[0,-.99],[.24,.03],[0,.95],[-.23,.03]],true);fill(ctx,pale);
    path(ctx,[[-.219,.03],[0,.95],[-.47,.45]],true);fill(ctx,"#64beff");
    ctx.restore();
    if(!small)type(ctx,"水晶",px+24,py,10.5,pale);
  }

  function chevron(ctx,x,y,angle,size,color){
    ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(size,size);
    path(ctx,[[.9,0],[-.58,-.81],[-.21,0],[-.58,.81]],true);
    line(ctx,ink,.47);fill(ctx,color);ctx.restore();
  }
  function lane(ctx,points,color,small,active,preview){
    const width=small?4.7:3;
    ctx.beginPath();ctx.moveTo(...points[0]);
    for(let i=1;i<points.length-1;i++){
      const [x,y]=points[i],a=points[i-1],b=points[i+1];
      const r=Math.min(2,Math.hypot(x-a[0],y-a[1])*.36,Math.hypot(x-b[0],y-b[1])*.36);
      ctx.arcTo(x,y,...b,r);
    }
    ctx.lineTo(...points.at(-1));
    if(!active){
      ctx.save();
      ctx.setLineDash(preview?[4,4]:[1,4]);
      ctx.globalAlpha=preview?.59:.24;
      line(ctx,ink,width*.76);
      line(ctx,color,width*.42);
      ctx.restore();
      return;
    }
    line(ctx,ink,width+1.75);line(ctx,color,width);
    line(ctx,"#ffffff59",width*.26);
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
      chevron(ctx,s.x+u*s.dx,s.y+u*s.dy,Math.atan2(s.dy,s.dx),small?5:3.5,pale);
    }
  }

  function towerMark(ctx,x,y,k,level,small){
    const c=towerColor(k),group=towerGroup[k];
    if(small){dot(ctx,x,y,4.2,c,ink,1.5);return}
    ctx.save();ctx.translate(x,y);
    path(ctx,[[-5,-3],[0,-6],[5,-3],[5,3],[0,6],[-5,3]],true);
    fill(ctx,ink);line(ctx,c,1.2);
    if(group===0){
      path(ctx,[[-2,2],[-2,-2.6],[2,-2.6],[2,2],[0,.8]],true);fill(ctx,c);
    }else if(group===1){
      for(let i=0;i<3;i++){
        ctx.rotate(Math.PI/3);path(ctx,[[0,-3.2],[0,3.2]]);line(ctx,c,1.15);
      }
    }else if(group===3){
      path(ctx,[[0,-3.6],[3,2.7],[0,1.5],[-3,2.7]],true);fill(ctx,c);
    }else if(group===4){
      path(ctx,[[2,-3.9],[-2.8,.6],[0,.4],[-1.6,3.9],[2.8,-.6],[.2,-.6]],true);fill(ctx,c);
    }else if(group===5){
      path(ctx,[[-3,2],[0,-2.7],[3,2]],true);line(ctx,c,1.3);
    }else dot(ctx,0,0,1.94,c);
    ctx.restore();
    if(level>1)for(let i=0;i<level;i++)dot(ctx,x+(i-(level-1)/2)*3,y+7,1.11,c,ink,.55);
  }

  // Fixed callouts should not drift as a wave passes. Keep a small anchor on each
  // footprint and spread the expanded badges around crowded bends in build order.
  function towerLayout(gates,world,x,y,home,merge,paths){
    const reserved=[[...home,11],[...merge,9],[home[0]+51,home[1]-32,15]];
    for(const [,u,v] of landmarks)for(const dx of [-9,0,9])reserved.push([x(u)+dx,y(v),12]);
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
        if(v<159&&u>128||v<220&&u>145)continue;
        if(gates.some(g=>Math.abs(u-g.x)<g.w/2+6&&Math.abs(v-g.y)<g.h/2+7))continue;
        if(reserved.some(([a,b,d])=>(u-a)**2+(v-b)**2<d*d))continue;
        tx=u;ty=v;break;
      }
      reserved.push([tx,ty,14]);
      result.push({kind,level,px,py,tx,ty});
    }
    return result;
  }

  function legend(ctx,active,next) {
    // All annotations live in the open space east of the original campus boundary.
    type(ctx,"守护高三楼",145,19,13,pale);
    plate(ctx,145,38,104,16,3);fill(ctx,"#0a1726df");line(ctx,"#79b4c95e",.7);
    path(ctx,[[214,43],[219,59],[214,55],[209,59]],true);fill(ctx,pale);
    type(ctx,"N",214,35,9,pale);
    plate(ctx,182,121,102,68,5);fill(ctx,"#0c202ee6");line(ctx,"#abcbd647",.8);
    for(let i=0;i<3;i++){
      const y=99+i*15;
      const words=active.filter(id=>id%3===i).map(id=>roadNames[id]).join(" / ");
      type(ctx,names[i],143,y,10,routes[i]);
      type(ctx,words,189,y,9.4,pale);
    }
    if(active.length===roadNames.length){
      type(ctx,"六路来袭",182,144,9,"#ffcf85");
    }else{
      ctx.save();
      ctx.setLineDash([3,3]);path(ctx,[[138,144],[155,144]]);line(ctx,pale,1.2);
      ctx.restore();
      type(ctx,next.some(id=>!active.includes(id))?"下波新增路线":"其他路线",193,144,8.6,"#aec6d7");
    }
    plate(ctx,192,188,82,58,5);fill(ctx,"#0c202ee6");line(ctx,"#abcbd647",.8);
    groups.forEach((name,i)=>{
      const x=161+(i%2)*39,y=172+Math.floor(i/2)*16;
      towerMark(ctx,x,y,towerGroup.indexOf(i),1,false);
      type(ctx,name,x+17,y,8.7,pale);
    });
  }

  function build(src,x,y,config,small,active,next,key){
    const layer=document.createElement("canvas");
    layer.width=src.width;layer.height=src.height;
    const ctx=layer.getContext("2d");
    ctx.setTransform(src.width/W,0,0,src.height/H,0,0);
    ctx.lineCap=ctx.lineJoin="round";
    // Keep the native paths, block labels and running track at their exact map coordinates.
    // The navy backing fills transparent margins only.
    ctx.drawImage(src,0,0,W,H);
    ctx.globalCompositeOperation="destination-over";
    const wash=ctx.createLinearGradient(0,0,W,H);
    wash.addColorStop(0,"#102a3ee8");wash.addColorStop(1,"#183747c4");
    ctx.fillStyle=wash;ctx.fillRect(0,0,W,H);
    ctx.globalCompositeOperation="source-over";
    if(!small)legend(ctx,active,next);
    const points=config.roads.map(road=>road.map(p=>[x(p[0]),y(-p[2])]));
    const home=points[0].at(-1),merge=points[0].at(-3);
    const labels=small?[[107,374],[139,84],[22,337]]:[[105,384],[163,70],[27,335]];
    const alternate=points.map((_,id)=>id).filter(id=>!active.includes(id));
    for(const id of [...alternate,...active]){
      if(!points[id]||(!active.includes(id)&&!next.includes(id)&&small))continue;
      lane(ctx,points[id].slice(0,-2),routes[id%3],small,active.includes(id),next.includes(id));
    }
    // Each approach begins at one of the same three gates. Avoid duplicate labels.
    const gates=points.slice(0,3).map((road,i)=>{
      const [px,py]=road[0],[gx,gy]=labels[i];
      path(ctx,[[px,py],[gx,gy]]);line(ctx,ink,3);line(ctx,routes[i],1.69);
      dot(ctx,px,py,small?4:3,ink,routes[i],small?2.5:1.7);
      const gate={x:gx,y:gy,w:small?30:43,h:small?29:19};
      badge(ctx,gate,i,small,false);
      return gate;
    });
    path(ctx,points[0].slice(-3));line(ctx,ink,4.5);line(ctx,pale,2.2);
    dot(ctx,...merge,small?4:3,ink,pale,small?1.9:1.3);
    crystal(ctx,home,small);
    ctx.textAlign="center";ctx.textBaseline="middle";
    ctx.font="bold 9px Microsoft YaHei UI";
    ctx.strokeStyle="#d5e4d5";ctx.lineWidth=2;ctx.fillStyle="#314f4c";
    for(const [title,u,v] of landmarks){
      ctx.strokeText(title,x(u),y(v));
      ctx.fillText(title,x(u),y(v));
    }
    return {layer,gates,small,home,merge,paths:points,roads:config.roads,key};
  }

  // The compact view uses the same campus polygon, road centrelines, building
  // footprints and coordinate transform as the navigator. Cache the relief
  // separately from contacts, the camera cone and the moving route lights.
  let mini;
  function chart(ctx,x,y,boundary,native,config,s){
    const layer=document.createElement("canvas");
    layer.width=ctx.canvas.width;layer.height=ctx.canvas.height;
    const g=layer.getContext("2d");
    g.scale(layer.width/W,layer.height/H);g.lineJoin=g.lineCap="round";
    const wash=g.createLinearGradient(0,0,W,H);
    wash.addColorStop(0,"#0b1a27");wash.addColorStop(1,"#0b1521");
    g.fillStyle=wash;g.fillRect(0,0,W,H);
    const project=p=>[x(p[0]),y(p[1])];
    const campus=boundary.map(project);
    path(g,campus,true);line(g,"#36566870",5);fill(g,"#1b3745");line(g,"#648998",1);
    g.save();g.clip();
    // Fine surveying grid and diagonal hatching in the open courtyards.
    g.beginPath();
    for(let i=-400;i<W;i+=5){g.moveTo(i,0);g.lineTo(i+400,H)}
    line(g,"#8dc7d409",.65);
    for(const road of native.roads){
      path(g,road.map(project));line(g,"#0c2230",5.9);line(g,"#3a5766",3.6);
      line(g,"#7b98a333",.8);
    }
    for(const wall of native.walls){
      const roof=wall.map(project);
      path(g,roof.map(([u,v])=>[u+1.7,v+3]),true);fill(g,"#091c2aaf");
      path(g,roof,true);fill(g,"#3b5967");line(g,"#142832",1.5);
      path(g,roof.map(([u,v])=>[u,v-1.4]),true);fill(g,"#526f7a");line(g,"#829da5",.65);
    }
    const trackX=x(0),trackY=y(-111);
    for(const [offset,c] of [[0,"#92635d"],[1.7,"#ad7264"],[3.4,"#bf8173"],[5,"#285358"]]){
      g.beginPath();g.roundRect(trackX+offset,trackY+offset,52-offset*2,100-offset*2,26-offset);
      fill(g,c);line(g,"#ffc4a655",.57);
    }
    g.strokeStyle="#96e5cd66";g.lineWidth=.8;
    g.strokeRect(trackX+9,trackY+19,34,62);
    g.beginPath();g.arc(trackX+26,trackY+50,6,0,Math.PI*2);g.stroke();
    path(g,[[trackX+9,trackY+50],[trackX+43,trackY+50]]);g.stroke();
    g.restore();
    g.beginPath();
    for(let i=0;i<400;i+=20){
      g.moveTo(0,i);g.lineTo(W,i);g.moveTo(i,0);g.lineTo(i,H);
    }
    line(g,"#9cd2e414",.55);
    for(let i=20;i<W;i+=40)for(let j=20;j<H;j+=40){
      path(g,[[i-1,j],[i+1,j]]);line(g,"#a6ccdc4d",.55);
      path(g,[[i,j-1],[i,j+1]]);line(g,"#a6ccdc4d",.55);
    }
    // Keep landmark names away from the gate badges and objective.
    for(const [label,u,v] of [["体育馆",56,27],["生活区",132,172],["教学区",93,258],["田径场",145,324]]){
      plate(g,u,v,43,15,3);fill(g,"#102330ca");type(g,label,u,v+.4,11.3,"#c7dce4");
    }
    const streams=[],segments=new Map();
    const projectRoad=road=>road.map(p=>[x(p[0]),y(-p[2])]);
    const crystalAt=projectRoad(config.roads[0]).at(-1);
    for(const id of s.routes){
      const road=projectRoad(config.roads[id]);
      let offset=0;
      for(let i=road.length-1;i>0;i--){
        const [u,v]=road[i],[a,b]=road[i-1],dx=a-u,dy=b-v,len=Math.hypot(dx,dy);
        if(!len)continue;
        const key=[u,v,a,b].join("/");
        const prev=segments.get(key),color=routes[id%3];
        if(prev){
          if(prev.color!==color)prev.color="#aef8ff";
        }else segments.set(key,{u,v,a,b,dx,dy,len,offset,color});
        offset+=len;
      }
    }
    // Draw the low-intensity bloom beneath every centreline so branches stay crisp.
    for(const [width,alpha] of [[7,.075],[4,.19],[2.05,.99],[.65,.6]]){
      g.globalAlpha=alpha;
      for(const {u,v,a,b,color} of segments.values()){
        path(g,[[u,v],[a,b]]);line(g,width<1?"#fff":color,width);
      }
    }
    g.globalAlpha=1;
    for(const segment of segments.values()){
      const {u,v,dx,dy,len,offset,color}=segment;
      streams.push(segment);
      for(let d=12-offset%38;d<len;d+=38){
        if(d<0||offset+d<14)continue;
        g.save();g.translate(u+dx*d/len,v+dy*d/len);g.rotate(Math.atan2(-dy,-dx));
        path(g,[[-3,-3],[.85,0],[-3,3]]);line(g,"#0c2432",3.5);line(g,color,1.9);
        g.restore();
      }
    }
    const anchors=[[44,375],[146,80],[26,337]];
    for(let i=0;i<3;i++){
      const [px,py]=projectRoad(config.roads[i])[0],[gx,gy]=anchors[i];
      path(g,[[px,py],[gx,gy]]);line(g,routes[i],1);
      dot(g,px,py,3.6,ink,routes[i],1.6);
      plate(g,gx,gy,39,19,4);fill(g,ink);line(g,routes[i],1.12);
      type(g,names[i]+"门",gx,gy+.4,12.5,routes[i]);
    }
    const [cx,cy]=crystalAt;
    path(g,[[cx,cy],[cx+34,cy-40],[cx+44,cy-40]]);line(g,"#86fff4",1);
    g.save();g.translate(cx+52,cy-40);
    path(g,[[0,-8],[6,0],[0,8],[-6,0]],true);fill(g,"#58dbdf");line(g,"#d5ffff",1.1);
    path(g,[[0,-8],[2,0],[0,8],[-2,0]],true);fill(g,pale);g.restore();
    type(g,"三拱水晶",cx+91,cy-40,12,"#9ffff2");
    dot(g,cx,cy,3.7,"#bcfff9","#285864",1);
    // Use the empty north-east margin for orientation and live telemetry.
    type(g,"N",215,18,11,pale);
    path(g,[[215,28],[221,45],[215,41],[209,45]],true);fill(g,pale);
    path(g,[[215,28],[215,41],[209,45]],true);fill(g,"#6aa3ba");
    type(g,"攻势",186,106,11.2,"#97b8c7");
    path(g,[[153,116],[220,116]]);line(g,"#62889677",.8);
    for(let i=0;i<3;i++){
      const h=134+23*i;
      dot(g,160,h,2.5,routes[i]);type(g,names[i],174,h,12,routes[i]);
    }
    g.strokeStyle="#7597aa83";g.lineWidth=1;g.beginPath();g.roundRect(.55,.55,W-1.1,H-1.1,13);g.stroke();
    return {layer,streams,anchors,roads:config.roads,key:s.routes.join()};
  }
  window.defenseMapStale=now=>!mini||now-mini.painted>=115;
  function drawRifts(g,x,y,config,s,small){
    if(!s?.rifts?.length)return;
    const color="#eba0ff";
    for(const [lane] of s.rifts){
      const [[wx,,wz]]=config.rifts[lane];
      const px=x(wx),py=y(-wz);
      g.save();g.translate(px,py);
      const r=small?6.7:5;
      g.scale(.75,1);
      dot(g,0,0,r+2.6,"#240b3ab0");
      dot(g,0,0,r,"#1d0936",color,small?2.2:1.6);
      dot(g,0,0,r*.43,"#9644db","#fff2ff",1);
      g.restore();
    }
    if(small){
      const left=s.rifts.reduce((acc,p)=>acc+p[1],0);
      type(g,"虚空 ×"+left,186,202,12,color);
    }else{
      plate(g,182,232,93,18,4);fill(g,"#150f29ee");line(g,"#c599ff77",.8);
      type(g,"虚空之门 ×"+s.rifts.length,182,232,10,color);
    }
  }
  function crateMark(g,a,b){
    plate(g,a,b,13,10,2);fill(g,"#ffca63");line(g,ink,1.6);
    path(g,[[a-6,b-1],[a+6,b-1]]);line(g,ink,1.4);
    plate(g,a,b,3,4,1);fill(g,ink);
  }
  window.drawDefenseMini=function(g,x,y,boundary,native,player,yaw,config,s){
    if(!s.routes?.length)return false;
    if(!mini||mini.key!==s.routes.join()||mini.roads!==config.roads||mini.layer.width!==g.canvas.width)
      mini=chart(g,x,y,boundary,native,config,s);
    mini.painted=performance.now();
    g.save();g.lineJoin=g.lineCap="round";
    g.drawImage(mini.layer,0,0,W,H);
    const clock=performance.now()*.001;
    // Moving beacons travel toward the same objective, even across very short bends.
    for(const {u,v,dx,dy,len,offset} of mini.streams){
      for(let d=(39-(offset+clock*12)%39)%39;d<len;d+=39){
        const a=u+dx*d/len,b=v+dy*d/len;
        dot(g,a,b,3.3,"#e4ffff42");dot(g,a,b,1.5,"#ffffff");
      }
    }
    const forecast=s.intel?.lanes;
    for(let i=0;i<3;i++){
      const extra=s.rifts?.reduce((n,[id,count])=>n+(id%3===i?count:0),0)||0;
      const count=forecast?forecast[i]+forecast[i+3]-extra:s.routes.filter(id=>id%3===i).length;
      type(g,count+(forecast?" 只":" 路"),206,134+23*i,12.4,pale);
      if(i===s.lane){
        const [a,b]=mini.anchors[i];
        plate(g,a,b,39,19,4);fill(g,routes[i]);type(g,names[i]+"门",a,b+.4,12.5,ink);
      }
    }
    for(const [,k,,p] of s.towers||[]){
      const a=x(p[0]),b=y(-p[2]);
      plate(g,a,b,6.3,6.3,1.6);fill(g,towerColor(k));line(g,ink,1.2);
    }
    drawRifts(g,x,y,config,s,true);
    for(const p of window.__campusWorld?.getRemotePlayers?.()||[]){
      const a=x(p[0]),b=y(-p[2]);
      if(p[6]!=="zombie"){dot(g,a,b,4.5,"#6df5b5",ink,1.4);continue}
      const boss=p[5]?.startsWith("巢母·"),r=boss?7:4.3;
      path(g,[[a,b-r],[a+r,b],[a,b+r],[a-r,b]],true);
      fill(g,boss?"#ffb134":"#ff495d");line(g,boss?pale:"#490d20",1.25);
    }
    if(s.crates?.length){
      // A single callout keeps clustered drops from covering the crystal.
      crateMark(g,161,224);type(g,"宝箱 ×"+s.crates.length,196,224,12,"#ffda87");
    }
    g.translate(x(player[0]),y(player[1]));g.rotate(-yaw);
    const cone=g.createRadialGradient(0,0,1,0,0,35);
    cone.addColorStop(0,"#d4fffdb3");cone.addColorStop(1,"#92eeff00");
    path(g,[[0,0],[-24,-29],[24,-29]],true);fill(g,cone);
    dot(g,0,0,9,"#08141cbd","#bafffa",1.05);
    path(g,[[0,-8],[5.5,5],[0,2.3],[-5.5,5]],true);fill(g,"#f1ffff");
    g.restore();return true;
  };

  window.drawDefenseMap=function(ctx,players,x,y,config,state){
    if(!config?.roads?.length)return;
    const small=!document.getElementById("tourBox")?.classList.contains("map-expanded");
    const active=state?.routes||[0,1,2],next=state?.nextRoutes||[];
    const key=active.join(",")+"|"+next.join(",");
    if(!cache||cache.key!==key||cache.roads!==config.roads||cache.small!==small||cache.layer.width!==ctx.canvas.width){
      cache=build(ctx.canvas,x,y,config,small,active,next,key);
    }
    ctx.save();ctx.lineCap=ctx.lineJoin="round";
    ctx.drawImage(cache.layer,0,0,W,H);
    const lane=state?.lane==null?null:state.lane%3;

    if(!small){
      const alert=cache.gates[lane]&&Number.isFinite(state.distance);
      const wave=(state?.wave||0)+(["ready","break","countdown"].includes(state?.phase)?1:0);
      const label=alert?(state.riftLead?"虚空来袭":names[lane]+"门来袭")+" · "+state.distance+" m":"第 "+Math.max(1,wave)+" 波 · "+active.length+" 路";
      type(ctx,label,145,38,9.8,alert?routes[lane]:pale);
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
          path(ctx,[[px,py],[tx,ty]]);line(ctx,ink,2);line(ctx,towerColor(kind),.82);
          dot(ctx,px,py,1.86,towerColor(kind),ink,.77);
        }
        for(const {kind,level,tx,ty} of cache.markers) towerMark(ctx,tx,ty,kind,level,false);
      }
    }
    drawRifts(ctx,x,y,config,state,small);
    for(const [,p] of state?.crates||[])crateMark(ctx,x(p[0]),y(-p[2]));
    // Gate names remain readable when a tower is built next to a map callout.
    for(const [i,gate] of cache.gates.entries()){
      if(i===lane || (small && world?.length))badge(ctx,gate,i,small,i===lane);
    }
    ctx.restore();
  };
})();
