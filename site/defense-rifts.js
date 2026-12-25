// Upright portal and its contact glow share a single transparent draw per rift.
// Anchor to the road tangent, so the creatures really cross the aperture.
(() => {
  "use strict";
  const gates=new Map();
  let geometry, last=0;
  const fragment=`
    varying vec2 p;
    varying float floorGlow;
    uniform float time, surge, opacity;
    void main(){
      float r=length(p), a=atan(p.y,p.x);
      if(r>1.19)discard;
      float t=time*.88;
      float strand=sin(5.*a-3.*t+12.*r)+.43*sin(11.*a+6.*t-8.*r)+.19*cos(23.*a-4.*t);
      float edge=r+.022*strand;
      float d=abs(edge-.76);
      float spiral=sin(6.*a+20.*r-4.*t+strand);
      float whirl=.5+.5*spiral;
      float inner=1.-smoothstep(.54,.81,edge);
      float halo=exp(-8.*d);
      float filaments=pow(whirl,5.)*smoothstep(.1,.63,r);
      float core=exp(-78.*d)+.48*exp(-120.*abs(edge-.69));
      float shards=step(.64,fract(a*9.5493+t*.2))*smoothstep(.2,.75,sin(a*7.-t))
        *exp(-105.*abs(r-.928-.026*cos(6.*a+t)));
      float light=halo*(.62+surge)+filaments*.64+shards;
      vec3 color=vec3(.009,.003,.035)+vec3(.37,.035,.92)*light+
        vec3(1.,.17,.3)*halo*whirl+vec3(1.5,.92,1.8)*core;
      float alpha=inner*.98+halo*1.2+shards+filaments*.8;
      if(floorGlow>.5){
        color=vec3(.45,.045,.82)+vec3(.55,.31,.61)*halo;
        alpha=.31*inner+.68*halo+core*.47;
      }
      alpha=min(1.,alpha)*opacity*(1.-smoothstep(.93,1.19,r));
      if(alpha<.014)discard;
      gl_FragColor=vec4(color,alpha);
      #include <colorspace_fragment>
    }`;

  function create(kit, config, lane) {
    if(!geometry){
      geometry=new kit.BufferGeo();
      geometry.setAttribute("position",new kit.F32([
        -3.7,-3.83,0, 3.7,-3.83,0, 3.7,3.83,0, -3.7,3.83,0,
        -4,-2.17,-3, 4,-2.17,-3, 4,-2.17,3, -4,-2.17,3
      ],3));
      geometry.setAttribute("uv",new kit.F32([0,0,1,0,1,1,0,1, 0,0,1,0,1,1,0,1],2));
      geometry.setIndex([0,1,2,0,2,3,4,5,6,4,6,7]);
    }
    const material=new kit.Shader({
      side:kit.DoubleSide,transparent:true,depthWrite:false,
      uniforms:{time:{value:0},surge:{value:0},opacity:{value:0}},
      vertexShader:`
        varying vec2 p;
        varying float floorGlow;
        void main(){
          p=(uv-.5)*2.4;
          floorGlow=step(.1,abs(position.z));
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader:fragment
    });
    material.forceSinglePass=true;
    const mesh=new kit.Mesh(geometry,material);
    const [[x,y,z],yaw]=config.rifts[lane];
    mesh.position.set(x,y+2.24,z);
    mesh.rotation.y=yaw;
    mesh.name="VoidGate-"+lane;
    kit.scene.add(mesh);
    return mesh;
  }

  function update(s,config){
    const now=performance.now();
    for(const gate of gates.values())gate.next=0;
    for(const [lane,count] of s.rifts||[]){
      if(!gates.has(lane))gates.set(lane,{lane,config,born:now,count,pulse:-Infinity});
      const gate=gates.get(lane);
      gate.next=count;
      gate.closing=0;
    }
    for(const gate of gates.values()){
      if(gate.count>gate.next&&s.phase==="fight")gate.pulse=now;
      gate.count=gate.next;
      if(!gate.count&&!gate.closing)gate.closing=now;
    }
  }
  function remove(gate){
    gate.mesh?.removeFromParent();
    gate.mesh?.material.dispose();
    gates.delete(gate.lane);
  }
  function frame(kit,now,pos){
    if(!gates.size||now-last<33)return;
    last=now;
    let visible=false;
    for(const gate of gates.values()){
      const closing=gate.closing?(now-gate.closing)/740:0;
      if(closing>=1){remove(gate);continue}
      const [x,,z]=gate.config.rifts[gate.lane][0];
      const dist=Math.hypot(pos[0]-x,pos[2]-z);
      if(dist>140){
        if(gate.mesh)gate.mesh.visible=false;
        continue;
      }
      const m=gate.mesh ||= create(kit,gate.config,gate.lane);
      visible=m.visible=true;
      const u=m.material.uniforms;
      const pulse=Math.max(0,1-(now-gate.pulse)/570);
      u.time.value=now*.001+gate.lane;
      u.surge.value=pulse*1.6;
      u.opacity.value=Math.max(0,Math.min(1,(now-gate.born)/420,(140-dist)/40,1-closing));
      m.scale.x=(1-closing*closing)*(.98+pulse*.14);
      if(pulse>.8&&dist<50&&gate.heard!==gate.pulse){
        gate.heard=gate.pulse;
        window.__campusActionAudio?.gun(11,.62*(1-dist/50));
      }
    }
    if(visible)window.__campusRequestRender?.();
  }
  function clear(){
    for(const gate of gates.values())remove(gate);
    geometry?.dispose();geometry=null;
  }
  window.defenseRifts={update,frame,clear};
})();
