// Shared meshes for defense equipment and enemies. One shared geometry and one draw per model.
window.createDefenseArt = function (kit, config) {
  const {scene, Group, Mesh, Basic, Vector3, BufferGeo, F32, DoubleSide} = kit;
  const material = new Basic({vertexColors:true,side:DoubleSide});
  const base = new Group(), models = new Map(), weapons = new Map(), effects = [], pads = [];
  scene.add(base);
  const navy=0x273457, white=0xfff9eb, gold=0xffca48, pink=0xff627e;
  const colors=[0x41dbfc,0xb99aff,0xff8656,0xffcf62,0x5ceacb,0xff6542];
  // Shared equipment surface. Brushing and wear are generated once, sampled only on props.
  // Metalness and glow are per vertex, so steel, rubber, optics and painted parts batch together.
  const grainCanvas=document.createElement("canvas");
  grainCanvas.width=grainCanvas.height=128;
  const brush=grainCanvas.getContext("2d"),pixels=brush.createImageData(128,128);
  let seed=925;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296;
  for(let y=0;y<128;y++){
    const line=rand()*90;
    for(let x=0;x<128;x++){
      const i=(y*128+x)*4;
      pixels.data[i]=line+rand()*165;
      pixels.data[i+1]=rand()*255;
      pixels.data[i+2]=((x>>2)+(y>>2))%2?211:53;
      pixels.data[i+3]=255;
    }
  }
  brush.putImageData(pixels,0,0);
  brush.strokeStyle="rgba(255,255,255,.52)";
  for(let i=0;i<28;i++){
    const x=rand()*128,y=rand()*128;
    brush.beginPath();brush.moveTo(x,y);brush.lineTo(x+rand()*24,y+rand()*4);brush.stroke();
  }
  const grain=new kit.CanvasTex(grainCanvas);
  grain.wrapS=grain.wrapT=1000;
  const finish=new kit.Shader({
    side:DoubleSide,vertexColors:true,
    uniforms:{grain:{value:grain}},
    vertexShader:`
      attribute vec3 response;
      varying vec3 pigment, profile, localPoint, eyePoint, surfaceNormal;
      void main(){
        pigment=color;
        profile=response;
        localPoint=position;
        eyePoint=(modelViewMatrix*vec4(position,1.)).xyz;
        surfaceNormal=normalMatrix*normal;
        gl_Position=projectionMatrix*vec4(eyePoint,1.);
      }`,
    fragmentShader:`
      uniform sampler2D grain;
      varying vec3 pigment, profile, localPoint, eyePoint, surfaceNormal;
      void main(){
        vec3 V=normalize(-eyePoint);
        vec3 N=normalize(surfaceNormal);
        if(dot(N,V)<0.) N=-N;
        vec3 R=reflect(-V,N);
        vec3 L=normalize(vec3(-.45,.79,.48));
        vec3 H=normalize(V+L);
        float metal=profile.x;
        float emission=profile.y;
        float glass=profile.z;
        vec2 uv=vec2(localPoint.x+localPoint.z*.87,localPoint.y+localPoint.z*.21);
        vec3 grainSample=texture2D(grain,uv*vec2(2.4,5.1)).rgb-.5;
        float rough=.8-metal*.52+grainSample.g*.12;
        float glint=pow(max(dot(N,H),0.),mix(100.,8.,rough));
        float rim=pow(1.-clamp(dot(N,V),0.,1.),3.);
        vec3 sky=mix(vec3(.025,.033,.044),vec3(.41,.56,.72),smoothstep(-.35,.68,R.y));
        float strip=smoothstep(.93,.995,dot(R,normalize(vec3(.64,.32,.62))));
        sky+=vec3(.85,.91,1.)*(strip+smoothstep(.89,.99,R.y)*.45);
        sky+=vec3(.9,.6,.32)*smoothstep(.89,.99,dot(R,normalize(vec3(-.92,.02,.42))));
        float grainVal=mix(grainSample.b*.2+grainSample.g*.24,grainSample.r*.48,metal);
        vec3 base=pigment*(1.+grainVal);
        vec3 lit=base*(.42+.78*max(dot(N,L),0.)+.26*N.y);
        lit+=sky*(.028+metal*.17+rim*.42)*(.64+grainVal);
        lit+=glint*(.034+.44*metal)+base*(emission*2.1);
        if(glass>.5){
          float band=sin(17.*dot(localPoint,vec3(.76,1.,.23))+R.x*3.);
          lit=mix(pigment*.48,pigment*1.19,.5+.5*band)+sky*.32+vec3(.33,.69,1.)*rim;
          lit+=vec3(.22,.54,.9)*smoothstep(.89,.998,band)+glint;
        }
        gl_FragColor=vec4(lit,1.);
        #include <colorspace_fragment>
      }`
  });
  function model(key,draw) {
    const detailed=/^(gun|tower|patrol|prism|altar|halo|pad)/.test(key);
    if (!models.has(key)) {
      const vertices=[], shades=[], responses=[];
      function face(a,b,c,col,light=1) {
        vertices.push(...a,...b,...c);
        if(detailed){
          const metal=[brass,steel,alloy,gold,gilt].includes(col)?.96:
            [gunmetal,phosphate,navy].includes(col)?.73:col===black?.32:.12;
          const emit=[aqua,red,...colors,0x48d6ff,0x947aff,0xff772f].includes(col)?.84:0;
          const glass=key==="prism"||col===0x17475b?1:0;
          for(let i=0;i<3;i++)responses.push(metal,emit,glass);
        }
        for(let i=0;i<3;i++) for(const shift of [16,8,0]){
          const rgb=Array.isArray(col)?col[i]:col;
          shades.push(Math.pow(((rgb>>shift)&255)/255,2.2)*(Array.isArray(light)?light[i]:light));
        }
      }
      function part(x,y,z,w,h,d,col,n=8,top=1,forward=false) {
        const pt=(i,t)=>{
          const a=(i+.5)*Math.PI*2/n, r=(t?top:1)*.5/(n===4?.707:1);
          const v=Math.cos(a)*r*w, u=Math.sin(a)*r*d, b=h*(t-.5);
          return forward?[x+v,y+u,z+b]:[x+v,y+b,z+u];
        };
        for(let i=0;i<n;i++){
          const a=pt(i,0),b=pt(i+1,0),c=pt(i+1,1),e=pt(i,1);
          const l=.76+.23*Math.sin(i*2*Math.PI/n+1);
          face(a,b,c,col,l);face(a,e,c,col,l);
          if(i>0 && i<n-1){face(pt(0,1),e,c,col);face(pt(0,0),a,b,col,.6)}
        }
      }
      // Clipped corners and two bevel rings catch grazing light on stock, rails and armour.
      function box(x,y,z,w,h,d,col,b=Math.min(w,h,d)*.17){
        if(!detailed || b<.003)return part(x,y,z,w,h,d,col,4);
        const cross=(offset,depth)=>{
          const a=w/2-offset,t=h/2-offset,r=b-offset*.54;
          return [[-a+r,t],[a-r,t],[a,t-r],[a,-t+r],[a-r,-t],[-a+r,-t],[-a,-t+r],[-a,t-r]]
            .map(([u,v])=>[x+u,y+v,z+depth]);
        };
        const loops=[cross(b,-d/2),cross(0,-d/2+b),cross(0,d/2-b),cross(b,d/2)];
        for(let j=0;j<8;j++){
          const next=(j+1)%8;
          for(let i=0;i<3;i++){
            const a=loops[i],c=loops[i+1],shade=i===1?.92:1.14;
            face(a[j],a[next],c[next],col,shade);face(c[next],c[j],a[j],col,shade);
          }
          face([x,y,z-d/2],loops[0][j],loops[0][next],col);
          face([x,y,z+d/2],loops[3][j],loops[3][next],col);
        }
      }
      // Soft gradients and a small baked specular highlight on each enamel surface.
      function oval(x,y,z,w,h,d,col,tilt=0,n=10){
        const c=Math.cos(tilt),s=Math.sin(tilt),bands=Math.ceil(n*.6);
        function point(i,j){
          const a=i*Math.PI*2/n,b=j*Math.PI/bands, u=Math.cos(a)*Math.sin(b),
            v=Math.cos(b),l=Math.sin(a)*Math.sin(b),f=u*c-v*s,g=v*c+u*s;
          const shine=Math.pow(Math.max(0,-.32*f+.68*g+.66*Math.abs(l)),16);
          return [[x+w*u*c-h*v*s,y+h*v*c+w*u*s,z+d*l],.68+.32*g-.08*f+.42*shine];
        }
        for(let i=0;i<n;i++)for(let j=0;j<bands;j++){
          const [a,A]=point(i,j),[b,B]=point(i+1,j),[c,C]=point(i+1,j+1),[d,D]=point(i,j+1);
          if(j)face(a,b,c,col,[A,B,C]);
          if(j<bands-1)face(a,c,d,col,[A,C,D]);
        }
      }
      function ring(y,r,width,color,tilt=0,segments=48){
        const vertex=(i,h)=>{
          const a=i*Math.PI*2/segments;
          return [Math.cos(a)*r,y+Math.sin(a)*tilt+h,Math.sin(a)*r];
        };
        for(let i=0;i<segments;i++){
          const a=vertex(i,0),b=vertex(i+1,0),c=vertex(i+1,width),d=vertex(i,width);
          const shade=.9+.18*Math.sin(i*.63);
          face(a,b,c,color,shade);face(a,c,d,color,shade);
        }
      }
      draw(part,box,oval,face,ring);
      const geo = new BufferGeo();
      geo.setAttribute("position",new F32(vertices,3));
      geo.setAttribute("color",new F32(shades,3));
      if(detailed){
        geo.setAttribute("response",new F32(responses,3));
        geo.computeVertexNormals();
      }
      models.set(key,geo);
    }
    return new Mesh(models.get(key),detailed?finish:material);
  }
  // Painted receivers, anodized rails and recessed bolt heads, in player model units.
  const steel=0x798691, gunmetal=0x42525f, black=0x20262d, brass=0xc49453;
  const red=0xff3823, phosphate=0x293742, alloy=0x9da9b3, webbing=0x525846, grip=0x242526;
  function gun(k){
    const accent=[0x48d6ff,0x947aff,0xff772f][k], paint=[0x52616b,0x665347,0x706c57][k];
    return model("gun"+k,(part,box,oval)=>{
      const tube=(x,y,z,w,l,col,n=16)=>part(x,y,z,w,l,w,col,n,1,true);
      const bolt=(x,y,z,r=.017)=>{
        tube(x,y,z,r,.009,alloy,8);tube(x,y,z-.005,r*.56,.003,black,6);
      };
      box(0,0,0,.061,.19,.086,grip);
      for(let i=0;i<7;i++)box(0,-.062+i*.017,0,.069,.006,.089,black);
      box(0,.088,.036,.114,.132,.408,phosphate);
      box(0,.141,.043,.14,.074,.407,paint);
      box(0,.165,.05,.117,.032,.428,steel);
      for(let i=0;i<14;i++)box(0,.187,.245-i*.029,.083,.013,.017,phosphate);
      // Skeleton stock and inset rubber butt, with two exposed struts.
      for(const x of [-.033,.033]){
        tube(x,.119,-.185,.023,.235,steel);
        tube(x,.051,-.185,.018,.196,phosphate);
      }
      box(0,.137,-.21,.104,.063,.128,black);
      box(0,.093,-.253,.107,.143,.055,paint);
      box(0,.082,-.289,.109,.159,.036,phosphate);
      box(0,.079,-.306,.076,.128,.02,grip);
      for(let j=0;j<8;j++)box(0,.034+.012*j,-.316,.058,.005,.005,0x4a4d4c);
      bolt(0,.143,-.317,.014);bolt(0,.014,-.317,.014);
      // Hooded reflex optic, engraved elevation dial and a collimated red dot.
      box(0,.209,-.032,.123,.046,.135,gunmetal);
      const opticWidth=k===1?.096:.118;
      tube(0,.265,-.038,opticWidth,.128,phosphate,24);
      tube(0,.265,-.098,opticWidth+.006,.024,steel,24);
      tube(0,.265,-.113,opticWidth-.01,.014,black,24);
      tube(0,.265,-.122,opticWidth-.025,.009,0x17475b,24);
      tube(0,.265,-.128,.009,.004,red);
      for(const sign of [-1,1]){
        box(.026*sign,.265,-.128,.018,.002,.002,0x8cb6b4);
        box(0,.265+sign*.026,-.128,.002,.018,.002,0x8cb6b4);
      }
      part(0,.333,-.048,.052,.036,.052,gunmetal,12);
      for(const side of [-1,1]){
        for(let j=0;j<4;j++)box(.07*side,.14,.173-j*.032,.008,.033,.017,black);
        box(.063*side,.091,-.026,.023,.069,.159,steel);
        box(.075*side,.091,-.026,.005,.043,.128,black);
        box(.077*side,.096,-.023,.005,.012,.092,brass);
        box(side*.061,.065,-.103,.034,.023,.031,phosphate);
        bolt(side*.048,.115,-.169);
      }
      if(k===0){
        // Heavy water-cooled cluster, perforated heat shield, belt links and feed box.
        box(.118,.049,.065,.149,.208,.207,webbing);
        box(.118,.15,.065,.165,.036,.221,phosphate);
        box(.12,.054,-.044,.119,.154,.014,gunmetal);
        box(.12,.049,-.054,.087,.104,.012,black);
        for(let j=0;j<3;j++)box(.12,.078-j*.025,-.063,.066,.012,.007,j<2?accent:steel);
        for(let j=0;j<4;j++)bolt(.12+(j%2-.5)*.091,.049+((j>>1)-.5)*.127,-.054,.013);
        for(let j=0;j<5;j++){
          const x=.088+j*.026,y=.163+.029*Math.sin(j*.74);
          tube(x,y,.023,.026,.117,brass,8);tube(x,y,.023,.029,.046,phosphate,8);
        }
        for(let i=0;i<6;i++){
          const x=.059*Math.sin(i*1.047),y=.111+.059*Math.cos(i*1.047);
          tube(x,y,.53,.046,.575,steel);tube(x,y,.791,.052,.078,black);
          tube(x,y,.833,.036,.007,0x08090c);
        }
        for(const z of [.285,.544,.714]){
          tube(0,.111,z,.203,.053,phosphate);
          tube(0,.111,z-.022,.206,.011,alloy);
        }
        for(let j=0;j<5;j++) tube(0,.111,.306+j*.036,.188,.014,gunmetal);
      }else if(k===1){
        for(const x of [-.04,.04]){
          tube(x,.136,.49,.08,.56,steel);
          tube(x,.136,.706,.088,.076,black);
          tube(x,.136,.772,.058,.008,black);
        }
        for(let i=0;i<10;i++)box(0,.066,.281+.021*i,.142,.092,.018,i%2?0x795541:0x684533);
        tube(0,.048,.55,.06,.28,phosphate);
        for(let j=0;j<4;j++){
          part(.099,.095,.155-j*.061,.05,.108,.05,0x4b397c,12);
          part(.099,.161,.155-j*.061,.052,.024,.052,brass,12);
          part(.099,.118,.155-j*.061,.053,.015,.053,accent,12);
        }
      }else{
        tube(0,.095,.21,.32,.24,black,24);
        for(let j=0;j<6;j++){
          const x=.119*Math.sin(j*1.047),y=.095+.119*Math.cos(j*1.047);
          tube(x,y,.205,.095,.235,steel);tube(x,y,.085,.081,.024,brass);
          tube(x,y,.071,.038,.008,phosphate);tube(x,y,.066,.019,.004,alloy);
        }
        tube(0,.126,.51,.21,.42,gunmetal,24);
        for(const z of [.37,.43,.63,.7])tube(0,.126,z,.227,.032,steel,24);
        tube(0,.126,.68,.232,.016,accent,24);tube(0,.126,.726,.17,.018,black,24);
        box(0,.002,.442,.077,.201,.084,black);
      }
    });
  }
  function armor(){
    return model("patrol",(part,box,oval)=>{
      for(const sign of [-1,1]){
        oval(sign*.123,.646,-.1,.062,.114,.071,webbing,-sign*.38);
        box(sign*.132,.52,-.132,.052,.316,.092,grip);
      }
      // Panelled field pack with pockets, woven straps, tension buckles and radio.
      box(0,.5,-.184,.276,.331,.139,webbing,.047);
      box(0,.564,-.247,.252,.128,.081,0x666955,.024);
      box(0,.421,-.248,.246,.124,.071,0x505b49,.021);
      box(0,.541,-.279,.239,.017,.026,black);
      for(let j=0;j<3;j++)box(0,.387+j*.032,-.285,.21,.018,.013,0x6e725e);
      for(const sign of [-1,1]){
        const x=sign*.084;
        box(x,.496,-.291,.027,.253,.012,grip);
        box(x,.517,-.297,.039,.043,.015,steel);
        box(x,.517,-.306,.024,.024,.008,black);
        box(x,.522,-.311,.029,.005,.004,alloy);
        part(.144*sign,.444,-.176,.055,.158,.074,gunmetal,12);
        part(.144*sign,.526,-.176,.044,.023,.066,steel);
      }
      box(0,.581,-.296,.113,.049,.015,phosphate);
      box(-.027,.581,-.307,.01,.032,.002,white);
      box(-.027,.581,-.307,.032,.01,.002,white);
      for(let j=0;j<3;j++)box(.005+j*.014,.58,-.306,.007,.013+.005*j,.005,aqua);
      box(-.132,.633,-.202,.074,.13,.065,phosphate);
      part(-.132,.758,-.202,.015,.19,.015,black);
      part(-.132,.861,-.202,.009,.054,.009,steel);
    });
  }
  function tower(k,level){
    return model("tower"+k+level,(part,box,oval,face,ring)=>{
      const c=colors[k+3];
      part(0,.15,0,2,.3,2,black,10,.83);
      part(0,.48,0,1.57,.41,1.57,steel,10,.61);
      for(let j=0;j<level;j++)ring(.18+j*.112,.941-.084*j,.047,c);
      part(0,.838,0,.89,.5,.89,gunmetal,24);
      for(const sign of [-1,1]){
        for(const front of [-1,1]){
          const x=sign*.622,z=front*.622;
          box(x,.158,z,.423,.244,.422,phosphate);
          part(x,.34,z,.205,.149,.205,steel,12);
          part(x,.462,z,.141,.11,.141,black,8);
          box(x,.158,front*.839,.226,.034,.016,c);
        }
      }
      for(let i=0;i<5;i++)part(0,.69+i*.069,0,1.007,.036,1.007,i%2?steel:phosphate,24);
      ring(1.08,.46,.073,c);
      box(0,1.35,0,.71,.55,.81,black);
      box(0,1.57,0,.58,.28,.9,steel);
      box(0,1.54,.46,.38,.086,.046,c);
      for(const side of [-1,1]){
        const x=side*.51;
        box(x,1.37,0,.39,.66,.76,gunmetal);
        box(x,1.38,-.378,.335,.415,.059,steel);
        box(x,1.38,-.409,.271,.349,.034,phosphate);
        for(let j=0;j<4;j++)box(x,1.29+.055*j,-.43,.187,.023,.024,gunmetal);
        box(x,1.579,-.412,.224,.029,.019,c);
        for(const sign of [-1,1])part(x+sign*.128,1.189,-.408,.05,.038,.05,alloy,6,1,true);
        for(let i=0;i<4;i++)box(x+side*.205,1.28+i*.083,0,.015,.034,.59,black);
        if(k===0){
          for(const y of [1.29,1.53]){
            part(x,y,.78,.143,1.22,.143,steel,10,1,true);
            part(x,y,1.29,.21,.25,.21,black,10,1,true);
            part(x,y,1.42,.118,.013,.118,gold,10,1,true);
          }
        }else if(k===1){
          part(x,1.62,0,.31,1.31,.31,c,14);
          for(let j=0;j<6;j++)part(x,1.19+j*.19,0,.51,.081,.51,black,14);
        }else{
          part(x,1.56,.58,.554,1.12,.554,steel,14,1,true);
          part(x,1.56,.96,.59,.12,.59,c,14,1,true);
          part(x,1.56,1.12,.65,.21,.65,black,14,1,true);
          part(x,1.56,1.231,.42,.021,.42,0x08090c,14,1,true);
        }
      }
    });
  }

  // Different silhouettes and gaits remain readable even with nameplates hidden.
  function monster(type,id){
    const flying=type==="scout", caller=type==="herald", boss=type==="brood";
    const crawler=type==="stalker"||type==="leaper"||boss;
    const brute=type==="brute", runner=type==="sprinter";
    const shell=caller?0x673451:boss?0x603742:0x304358;
    const skin=brute?0x9a806e:0x9ca899, bone=0xc4cdb6;
    const light=flying?0x81fdff:caller?0xff4fc3:boss?0xff932b:red;
    const group=new Group(),body=new Group(),limbs=[];
    const scale=config.unit*(boss?2.32:brute?1.44:runner?.89:1);
    group.add(body);body.scale.setScalar(scale);
    group.userData.barHeight=scale*(flying?1.32:crawler?1.45:2.06);
    const core=model("mob"+type,(part,box,oval,face,ring)=>{
      if(flying||caller){
        // Suspended optic and arched carapace, with an exposed signal core.
        oval(0,.68,0,.39,.46,.39,shell);
        oval(0,.72,.275,.345,.291,.2,black);
        oval(0,.719,.443,.181,.152,.082,light);
        oval(0,.719,.516,.053,.104,.019,white);
        ring(.49,.415,.033,light,.129,20);
        for(let i=-1;i<=1;i++){
          const x=i*.173;
          part(x,.24,0,.025,.58,.025,bone,6,5);
        }
        if(caller){
          ring(.099,1.63,.017,light);
          for(let i=-1;i<=1;i++)part(i*.194,1.14,0,.149,i?.75:1.02,.149,bone,5,0);
        }
      }else if(crawler){
        oval(0,.614,-.21,.427,.328,.735,shell);
        oval(0,.559,.382,.349,.301,.412,black);
        for(let i=0;i<4;i++){
          oval(0,.827-i*.041,.09-i*.231,.432-i*.036,.151,.168,steel);
          part(0,1.012-i*.041,.09-i*.231,.107,.337,.101,light,5,0);
        }
        for(const s of [-1,1]){
          for(let i=0;i<3;i++)oval(s*(.102+i*.073),.615+i*.027,.774-i*.048,.059,.046,.043,light);
          face([s*.238,.523,.659],[s*.27,.287,.99],[s*.081,.454,.772],bone);
          face([s*.238,.523,.659],[s*.27,.287,.99],[s*.375,.517,.647],0x87968b);
          if(boss)for(let j=0;j<3;j++) {
            const a=[s*.24,.81,.17-j*.24],b=[s*.64,.68,.14-j*.24],t=[s*(1.08-j*.18),1.56,-.24-j*.33];
            face(a,b,t,[black,shell,bone]);face(a,t,[s*.33,.55,-j*.24],[steel,bone,black]);
          }
        }
      }else{
        // Infected patrol. Torn collar, canted skull, a broken jaw and ember eyes.
        part(0,1.06,0,.37,.58,.273,runner?0x8d3c2b:0x465046,8,1.35);
        oval(0,1.31,.044,.32,.192,.202,brute?steel:0x565e53);
        box(0,.893,0,.45,.113,.319,black);
        oval(-.035,1.561,.147,.173,.23,.182,skin,.15,12);
        oval(-.035,1.404,.194,.131,.102,.131,0x4b3739,-.24);
        for(let j=-2;j<=2;j++)box(j*.039-.028,1.453,.319,.032,.039,.027,bone);
        for(const s of [-1,1]){
          oval(-.028+s*.076,1.592,.301,.065,.057,.039,black,.22*s);
          oval(-.028+s*.076,1.592,.337,.043,.017,.01,light,.22*s);
          for(let j=0;j<3;j++)oval(s*.087,1.111+j*.073,.168,.081,.017,.042,0x9a5041,s*.33);
          if(brute)part(s*.299,1.476,0,.192,.462,.192,bone,5,0);
        }
      }
    });
    body.add(core);
    for(const sign of [-1,1]){
      const limb=model("limb"+type,(part,box,oval,face)=>{
        if(flying||caller){
          const a=[.06,0,0],b=[.48,.449,-.16],c=[.93,.28,-.44],d=[.5,-.32,-.12];
          face(a,b,c,[black,steel,shell]);face(a,c,d,[light,black,shell]);
          face(b,c,[.39,.319,-.13],light);
          face(a,d,[.74,-.58,-.22],[black,shell,bone]);
        }else if(crawler){
          for(let i=-1;i<=1;i++){
            const z=i*.42;
            oval(.336,.059,z,.379,.099,.103,shell,.51,7);
            oval(.674,-.155,z*1.26,.092,.484,.092,steel,.22,7);
            part(.789,-.502,z*1.26,.012,.297,.012,bone,5,11);
            oval(.576,.217,z,.088,.07,.07,light,0,6);
          }
        }else{
          oval(.036,-.173,0,.099,.245,.12,brute?gunmetal:0x596052,-.22,8);
          oval(.069,-.469,.055,.076,.236,.093,skin,.08,8);
          for(let i=-1;i<=1;i++)part(.06+i*.041,-.723,.082,.014,.19,.017,bone,5,2.2);
        }
      });
      limb.scale.x=sign;
      limb.position.set(sign*(crawler?.17:.258),crawler?.611:flying||caller?.746:1.31,0);
      body.add(limb);
      const leg=crawler||flying||caller?null:model("boot",(part,box,oval)=>{
        oval(0,-.21,.025,.093,.267,.116,0x373c42,0,8);
        part(0,-.551,0,.108,.377,.153,gunmetal,7,1.51);
        box(0,-.778,.052,.177,.16,.307,black);
      });
      if(leg){leg.position.set(sign*.117,.847,0);body.add(leg)}
      limbs.push({limb,leg,sign});
    }
    const actor={root:body,tint(){},light(){},pose(){
      const t=performance.now()*.001,phase=t*(runner?13:brute?6:9)+id;
      const swing=Math.sin(phase);
      body.rotation.x=crawler?0:flying||caller?-.11:runner?.28:.139;
      body.rotation.z=.071*swing;
      const impact=performance.now()-(group.userData.hit||-500);
      if(impact<190)body.rotation.x-=Math.sin(impact*.0165)*.25;
      body.position.y=scale*(flying||caller?.126*Math.sin(t*4+id):.064*Math.abs(swing));
      for(const {limb,leg,sign} of limbs){
        if(leg){
          leg.rotation.x=sign*swing*.581;
          limb.rotation.x=-.95-sign*swing*.483;
        }else if(crawler){
          limb.rotation.x=sign*.312*swing;
          limb.rotation.z=sign*.19*Math.cos(phase);
        }else limb.rotation.z=sign*swing*.364;
      }
    }};
    return {group,actor};
  }
  function place(object,pos) {object.position.set(...pos);base.add(object);return object}
  const home=config.roads[0].at(-1);
  const aqua=0x6bfff2, jade=0x008caa, gilt=0xffde80, pearl=0xfff9cf;
  const polar=(a,r,y)=>[Math.cos(a)*r,y,Math.sin(a)*r];
  place(model("altar",(part,box,oval,face,ring)=>{
    part(0,.095,0,3.89,.18,3.89,0x21315f,32,.95);
    part(0,.235,0,3.71,.11,3.71,gilt,32,.96);
    part(0,.39,0,3.52,.25,3.52,0x216284,32,.91);
    part(0,.54,0,3.31,.085,3.31,pearl,32);
    part(0,.605,0,2.94,.06,2.94,jade,32);
    part(0,.65,0,1.72,.053,1.72,aqua,32);
    ring(.31,1.754,.042,aqua);
    for(let i=0;i<16;i++){
      const a=i*Math.PI/8;
      const center=polar(a,.94,.67),tip=polar(a,1.71,i%2?1.28:1.05);
      const ridge=polar(a,1.31,i%2?.99:.85);
      for(const sign of [-1,1]){
        const edge=polar(a+sign*.18,1.39,.74);
        face(center,edge,ridge,[jade,0x39cada,white]);
        face(ridge,edge,tip,[white,0x43ddde,pearl]);
        face(edge,tip,polar(a+sign*.19,1.44,.69),[gold,pearl,gold]);
      }
      oval(...polar(a,1.705,.395),.049,.08,.049,gilt,0,6);
    }
  }),home);
  const crystal=place(model("prism",(part,box,oval,face)=>{
    const top=[0,1.48,0],bottom=[0,-1.42,0];
    const facets=[0x1979ec,0x39edfa,0x4670ef,0x19bded,0x8bfff9,0x2ca8fd,0x47ffed,0x6c98ff];
    for(let i=0;i<8;i++){
      const a=i*Math.PI/4, b=a+Math.PI/4;
      const A=polar(a,.82,.44), B=polar(b,.82,.44), C=polar(a+.39,.72,-.34);
      const D=polar(b+.39,.72,-.34), E=polar(a+.39,.45,1);
      const f=facets[i],g=facets[(i+3)%8];
      face(A,B,E,[f,aqua,0xeaffff]);
      face(A,E,polar(a-.39,.45,1),[g,aqua,white]);
      face(E,polar(b+.39,.45,1),top,[0x8df5ff,0x54ccfc,0xffffff]);
      face(A,B,C,[0xcfffff,f,g]);face(C,B,D,[f,g,0x1855c9]);
      face(C,D,bottom,[g,0x3453c4,0xb1a7ff]);
      face(A,polar(a+.042,.82,.44),C,0xbdffff);
      face(C,polar(a+.432,.72,-.34),bottom,0x89ecff);
    }
  }),home);
  const halo=place(model("halo",(part,box,oval,face,ring)=>{
    ring(0,1.23,.04,gilt,.44);
    ring(-.09,1.22,.014,pearl,.44);
    ring(0,1.03,.029,aqua,-.35);
    for(let i=0;i<8;i++){
      const a=i*Math.PI/4;
      const [x,y,z]=polar(a,1.23,Math.sin(a)*.44);
      const h=i%2?.13:.27;
      part(x,y+h/2,z,h,h,h,pearl,5,0);
      part(x,y-h/2,z,.01,h,.01,gold,5,h*100);
    }
  }),home);
  // One tiny shared glow texture for the halo and glints. No post-processing pass.
  const canvas=document.createElement("canvas");
  canvas.width=canvas.height=96;
  const ctx=canvas.getContext("2d"), gradient=ctx.createRadialGradient(48,48,0,48,48,48);
  for(const [t,alpha] of [[0,1],[.16,.75],[.6,.23],[1,0]])gradient.addColorStop(t,"rgba(255,255,255,"+alpha+")");
  ctx.fillStyle=gradient;ctx.fillRect(0,0,96,96);
  const glowTex=new kit.CanvasTex(canvas);
  const glowMat=new kit.SpriteMat({map:glowTex,transparent:true,blending:2,depthWrite:false,color:0x53f9ff,opacity:.55});
  const blastMat=glowMat.clone();blastMat.color.setHex(0xff8d33);blastMat.opacity=.95;
  const glow=place(new kit.Sprite(glowMat),home);
  glow.scale.set(4.4,4.4,1);
  const glints=place(model("glints",(part,box,oval,face)=>{
    for(let i=0;i<20;i++){
      const [x,y,z]=polar(i*2.4,1.1+i%5*.14,i*.158-1.56),r=.045+i%4*.016;
      for(const dx of [-1,1])for(const dy of [-1,1]){
        const tip=[x,y+r*dy*1.55,z],inner=[x+dx*r*.22,y+dy*r*.22,z];
        face(tip,inner,[x,y,z],white);face([x+dx*r,y,z],inner,[x,y,z],pearl);
      }
    }
  }),home);
  for(const pos of config.pads) {
    const pad=place(model("pad",(part,box)=>{
      part(0,.1,0,2,.18,2,phosphate,12);
      part(0,.205,0,1.89,.05,1.89,aqua,12);
      for(let i=0;i<8;i++){
        const [x,y,z]=polar(i*.785,.88,.235);
        part(x,y,z,.084,.073,.084,steel,6);
      }
      part(0,.25,0,1.78,.04,1.78,gunmetal,12);
      box(0,.28,0,1,.03,.2,white);box(0,.28,0,.2,.03,1,white);
    }),pos);
    pad.scale.setScalar(config.unit);
    pads.push({pad});
  }
  function update(towers) {
    pads.forEach((p,i)=>{
      const t=towers.find(a=>a[0]===i),key=t?.join(".");
      if(p.key===key)return;
      p.key=key;
      p.mesh?.removeFromParent();
      p.mesh=null;
      p.pad.visible=!t;
      if(t){p.mesh=place(tower(t[1],t[2]),config.pads[i]);p.mesh.scale.setScalar(config.unit)}
    });
  }
  function pose(root,k,visible) {
    let state=weapons.get(root);
    if(!visible){if(state)state.mesh.visible=state.gear.visible=false;return}
    if(!state || state.k!==k){
      state?.mesh.removeFromParent();
      const hand=root.getObjectByName("HandR")||root;
      const mesh=gun(k);
      const gear=state?.gear||armor();
      if(!gear.parent)(root.getObjectByName("Pear")||root).add(gear);
      hand.add(mesh);
      if(hand===root)mesh.position.set(.28,.74,.28);
      const scale=state?.scale||root.scale.clone();
      root.scale.copy(scale).multiplyScalar(config.unit);
      state={mesh,k,hand,gear,scale,equip:performance.now(),right:root.getObjectByName("ShoulderR"),left:root.getObjectByName("ShoulderL"),
             inv:root.quaternion.clone(),q:root.quaternion.clone()};
      weapons.set(root,state);
    }
    const {mesh,right,left,hand,inv,q}=state;
    mesh.visible=state.gear.visible=true;
    if(right)right.rotation.set(-1.27,0,-.18);
    if(left)left.rotation.set(-1.26,-.85,.12);
    mesh.quaternion.copy(hand.getWorldQuaternion(inv).invert()).multiply(root.getWorldQuaternion(q));
    const now=performance.now(),kick=Math.max(0,((state.kick||0)-now)/140);
    const draw=Math.max(0,1-(now-state.equip)/505);
    const firing=now<(state.kick||0)+1180 || (root===window.__campusWorld.getActorRoot() && window.__defense.aiming);
    const elapsed=Math.min(60,now-(state.lastPose||now));
    state.lastPose=now;
    state.ready=(state.ready??0)+((firing?1:0)-(state.ready??0))*(1-Math.exp(-elapsed*(firing?.038:.008)));
    const rest=(1-state.ready)*(.57+draw*.57);
    const pitch=root===window.__campusWorld.getActorRoot()?kit.camera.rotation.x-.157:0;
    mesh.rotateX(-kick*[.039,.112,.085][k]+rest*.31-state.ready*pitch);
    mesh.rotateY(-rest);
    mesh.rotateZ(rest*.24);
    if(draw||kick||Math.abs(state.ready-(firing?1:0))>.005)poseMoving=true;
  }
  function add(mesh,a,b,life,arc=0){
    if(effects.length>=60)effects.shift().mesh.removeFromParent();
    place(mesh,a);
    effects.push({mesh,a:new Vector3(...a),b:new Vector3(...b),start:performance.now(),life,arc});
  }
  function burst(pos,k){
    const color=colors[k];
    if(k===2){
      const fire=new kit.Sprite(blastMat);
      fire.scale.set(5.5,5.5,1);
      add(fire,pos,[pos[0],pos[1]+1.3,pos[2]],200);
    }
    for(let i=0;i<(k===2?12:5);i++){
      const star=model("spark"+k,part=>part(0,0,0,.068,.26,.068,color,5,.05));
      star.rotation.z=i*2.4;
      const r=k===2?3:.9;
      add(star,pos,[pos[0]+Math.sin(i*2.4)*r,pos[1]+.25+(i%3)*.36,pos[2]+Math.cos(i*2.4)*r],300,.45);
    }
  }
  function shot(id,k,a,b,root){
    const weapon=weapons.get(root);
    if(weapon){weapon.kick=performance.now()+140;weapon.ready=1}
    const start=[a[0],a[1]+(id<0?1.84:.85)*config.unit,a[2]],end=id<0?[b[0],b[1]+.68*config.unit,b[2]]:b;
    if(id<0 && pads[-id-1]?.mesh)pads[-id-1].mesh.rotation.y=Math.atan2(b[0]-a[0],b[2]-a[2]);
    if(weapon?.mesh.visible)weapon.mesh.localToWorld(new Vector3(0,.12,[.834,.78,.73][k])).toArray(start);
    if(k!==4){
      const flash=model("flash",part=>part(0,0,0,.22,.33,.22,0xffdd7f,6,.08,true));
      flash.rotation.y=Math.atan2(b[0]-a[0],b[2]-a[2]);add(flash,start,start,56);
    }
    for(let i=0;i<(k===1?5:1);i++){
      const target=end.slice();
      if(i){
        const spread=Math.hypot(b[0]-a[0],b[2]-a[2])*.085,theta=Math.atan2(b[0]-a[0],b[2]-a[2]);
        target[0]+=Math.sin(i*2.4)*Math.cos(theta)*spread;
        target[2]-=Math.sin(i*2.4)*Math.sin(theta)*spread;
        target[1]+=spread*Math.cos(i*2.4);
      }
      const bottle=model("bottle"+k,(part,box)=>{
        const color=colors[k],w=k===2?.38:k===1?.19:.15;
        part(0,0,0,w,.32,w,color,8,1,true);
        part(0,0,0,w+.01,.11,w+.01,white,8,1,true);
        part(0,0,.19,w,.08,w,color,8,.5,true);
        part(0,0,.25,w*.62,.07,w*.62,navy,8,1,true);
        box(0,0,-.32,w*.39,w*.39,.36,color);
      });
      add(bottle,start,target,k===2?400:145,k===2?4:0);
      bottle.lookAt(...target);
    }
  }
  function freeze(pos){
    const wave=model("frost",(_p,_b,_o,_f,ring)=>{
      ring(.16,1,.075,0x95ffff);ring(.2,.94,.032,white);
    });
    add(wave,pos,pos,530);effects.at(-1).pulse=true;
  }
  let nextGlow=0,poseMoving=false;
  function frame(now,player,hp){
    const near=Math.hypot(home[0]-player[0],home[2]-player[2])<88;
    // Hide the floating parts when the camera passes through the crystal.
    const eye=near&&window.__campusWorld.aimRay(innerWidth/2,innerHeight/2)?.origin;
    const visible=near && hp>0 && (!eye||Math.hypot(eye[0]-home[0],eye[2]-home[2])>1.83);
    crystal.visible=glints.visible=glow.visible=halo.visible=visible;
    glowMat.color.setHex(hp<35?0xff6677:0x53f9ff);
    if(visible){
      crystal.rotation.y=now*.00069;
      halo.rotation.y=-now*.00094;
      glints.rotation.y=now*.0004;
      glints.position.y=home[1]+2.52+Math.sin(now*.0026)*.24;
      glow.position.y=halo.position.y=crystal.position.y=home[1]+2.62+Math.sin(now*.002)*.13;
    }
    for(let i=effects.length-1;i>=0;i--){
      const e=effects[i],t=Math.min(1,(now-e.start)/e.life);
      if(e.pulse)e.mesh.scale.set(1+t*12,1,1+t*12);
      e.mesh.position.lerpVectors(e.a,e.b,t);
      e.mesh.position.y+=4*e.arc*t*(1-t);
      if(t===1){e.mesh.removeFromParent();effects.splice(i,1)}
    }
    if((visible&&now>=nextGlow)||effects.length||poseMoving){
      poseMoving=false;
      nextGlow=now+33;
      window.__campusRequestRender?.();
    }
    for(const [root,w] of weapons)if(!root.parent||(root.parent!==scene&&!root.parent.parent)){w.mesh.removeFromParent();w.gear.removeFromParent();weapons.delete(root)}
  }
  function dispose(){
    base.removeFromParent();
    for(const [root,w] of weapons){root.scale.copy(w.scale);w.mesh.removeFromParent();w.gear.removeFromParent()}
    for(const g of models.values())g.dispose();
    finish.dispose();grain.dispose();material.dispose();blastMat.dispose();glowTex.dispose();glowMat.dispose();
  }
  return {pose,update,frame,burst,shot,dispose,monster,freeze};
};
