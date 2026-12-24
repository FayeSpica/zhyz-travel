// Shared meshes for defense equipment and enemies. One shared geometry and one draw per model.
window.createDefenseArt = function (kit, config) {
  const {scene, Group, Mesh, Basic, Vector3, BufferGeo, F32, DoubleSide} = kit;
  const material = new Basic({vertexColors:true,side:DoubleSide});
  const base = new Group(), models = new Map(), weapons = new Map(), effects = [], pads = [];
  // Pool only short-lived effects. Static models all share immutable geometry.
  const reusable=new Map(),slots=[],flares=[];
  scene.add(base);
  const navy=0x273457, white=0xfff9eb, gold=0xffca48;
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
        lit+=sky*(.016+metal*.155+rim*.27)*(.61+grainVal);
        // Separate the dark lower faces and pick out the bevels in the cool side light.
        lit+=vec3(.24,.42,.51)*rim*max(dot(N,vec3(.62,.38,-.64)),0.)*.42;
        lit*=.91+.12*N.y;
        lit=mix(lit,vec3(.117,.187,.238),smoothstep(9.,104.,-eyePoint.z)*.84);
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
      // Loft chamfered profiles along Z. Each section is depth, half-width, bottom, top.
      // This keeps armour plates and stocks in a single mesh without Boolean cuts.
      function hull(x,col,sections){
        let prev;
        for(const [z,w,b,t] of sections){
          const r=Math.min(w*.55,(t-b)*.24);
          const row=[[w-r,b],[w,b+r],[w,t-r],[w-r,t],[-w+r,t],[-w,t-r],[-w,b+r],[-w+r,b]]
            .map(([u,v])=>[x+u,v,z]);
          if(prev)for(let i=0;i<8;i++){
            const j=(i+1)%8,l=i%2===0?1.18:.96;
            face(prev[i],prev[j],row[i],col,l);face(row[i],row[j],prev[j],col,l);
          }
          if(!prev)for(let i=1;i<7;i++)face(row[0],row[i],row[i+1],col,.78);
          prev=row;
        }
        for(let i=1;i<7;i++)face(prev[0],prev[i],prev[i+1],col);
      }
      draw(part,box,oval,face,ring,hull);
      const geo = new BufferGeo();
      geo.setAttribute("position",new F32(vertices,3));
      geo.setAttribute("color",new F32(shades,3));
      if(detailed){
        geo.setAttribute("response",new F32(responses,3));
        geo.computeVertexNormals();
      }
      models.set(key,geo);
    }
    const geometry=models.get(key),surface=detailed?finish:material;
    const cached=reusable.get(geometry)?.pop();
    if(!cached)return new Mesh(geometry,surface);
    cached.material=surface;
    return cached;
  }
  // Profiled receivers, movable sight lines and hand contacts are all in model units.
  const steel=0x798691, gunmetal=0x42525f, black=0x171d22, brass=0xc49453;
  const red=0xff3823, phosphate=0x293742, alloy=0x9da9b3, webbing=0x525846, grip=0x242526;
  const ivory=0xc5beb0, burnished=0x80543c, bore=0x070a0e;
  const accents=[0x48d6ff,0x947aff,0xff772f];
  const muzzles=[.841,.782,.732];
  const gunScale=.70;
  function gun(k){
    const accent=accents[k], paint=[0x496870,0x5c3d38,0x71704e][k];
    return model("gun"+k,(part,box,oval,face,ring,hull)=>{
      const tube=(x,y,z,w,l,col,n=12)=>part(x,y,z,w,l,w,col,n,1,true);
      const bolt=(x,y,z,r=.017)=>{
        tube(x,y,z,r,.009,alloy,8);tube(x,y,z-.005,r*.56,.003,bore,6);
      };
      // Angled palm swell, knurled grip and the loop under the trigger.
      hull(0,grip,[[-.06,.026,-.085,-.058],[-.024,.034,-.096,.068],[.022,.033,-.051,.076],[.045,.027,.015,.042]]);
      for(let i=0;i<6;i++)box(0,-.065+i*.019,-.022+i*.006,.071,.007,.055,black);
      box(0,-.011,.072,.023,.012,.108,gunmetal);
      box(0,.027,.125,.021,.084,.012,steel);
      part(0,.033,.069,.014,.061,.013,brass,6);
      hull(0,phosphate,[[-.17,.041,.078,.132],[-.121,.062,.034,.147],[.139,.061,.05,.146],[.242,.049,.016,.136]]);
      hull(0,paint,[[-.129,.056,.109,.149],[-.101,.066,.098,.184],[.158,.068,.088,.177],[.25,.059,.103,.153]]);
      box(0,.178,.038,.092,.021,.278,black);
      for(let i=0;i<11;i++)box(0,.192,.166-i*.026,.093,.009,.015,steel);
      // Sloped cheek pad, skeleton struts and ribbed shock absorber.
      for(const x of [-.032,.032]){
        tube(x,.121,-.19,.022,.205,steel);
        tube(x,.061,-.21,.014,.139,phosphate);
      }
      hull(0,black,[[-.294,.043,.092,.143],[-.252,.049,.104,.168],[-.167,.046,.115,.165],[-.136,.043,.124,.141]]);
      hull(0,paint,[[-.304,.042,.001,.148],[-.268,.047,.014,.144],[-.219,.045,.079,.11]]);
      box(0,.074,-.305,.094,.164,.026,black);
      for(let j=0;j<8;j++)box(0,.022+.014*j,-.319,.062,.005,.005,0x525555);
      bolt(0,.144,-.317,.014);bolt(0,.004,-.317,.014);
      // Low ring sight on the scattergun, range optic on the launcher.
      const y=k===1?.229:.25, w=k===1?.067:.098;
      box(0,.204,-.032,.097,.025,.108,gunmetal);
      tube(0,y,-.044,w,k===1?.055:.111,phosphate,16);
      tube(0,y,k===1?-.073:-.107,w+.006,.014,steel,16);
      const rear=k===1?-.083:-.117;
      tube(0,y,rear,w-.009,.008,black,16);
      tube(0,y,rear-.005,w-.022,.004,0x17475b,16);
      tube(0,y,rear-.011,.007,.003,red);
      for(const sign of [-1,1]){
        box(w*.209*sign,y,rear-.008,.013,.002,.002,0xd0f9ff);
        box(0,y+sign*w*.209,rear-.008,.002,.012,.002,0xb8eee7);
      }
      if(k!==1)part(0,.304,-.048,.039,.019,.039,gunmetal,12);
      for(const side of [-1,1]){
        for(let j=0;j<4;j++)box(.069*side,.142,.184-j*.029,.008,.021,.017,bore);
        box(.064*side,.091,-.021,.016,.049,.122,steel);
        box(.073*side,.091,-.021,.006,.037,.109,black);
        box(.077*side,.095,-.023,.005,.012,.082,brass);
        box(side*.061,.065,-.103,.034,.023,.031,phosphate);
        bolt(side*.039,.13,-.134);
        // Ivory enamel identification stripe, interrupted by the service latch.
        for(let j=0;j<3;j++)box(side*.068,.151,-.065+j*.018,.005,.026,.009,j===0?accent:ivory);
      }
      if(k===0){
        // Asymmetric linked feed with a broad, vented water jacket tapering into six bores.
        for(let j=0;j<5;j++){
          const x=.088+j*.024,y=.166+.024*Math.sin(j*.79);
          tube(x,y,.023,.025,.117,brass,8);tube(x,y,.023,.029,.046,phosphate,8);
        }
        tube(0,.113,.373,.156,.308,black,12);
        hull(0,paint,[[.229,.074,.019,.19],[.281,.09,.006,.201],[.459,.089,.016,.19],[.521,.079,.049,.168]]);
        for(const sign of [-1,1])for(let j=0;j<6;j++){
          box(sign*.09,.128,.29+.029*j,.006,.049,.017,bore);
          box(sign*.09,.059,.29+.029*j,.006,.018,.018,steel);
        }
        for(let i=0;i<6;i++){
          const x=.049*Math.sin(i*1.047),y=.111+.049*Math.cos(i*1.047);
          tube(x,y,.661,.038,.338,steel,8);tube(x,y,.799,.044,.081,black,8);
          tube(x,y,.841,.029,.005,bore,8);
        }
        for(const z of [.282,.519,.698,.751]){
          tube(0,.111,z,.168,.035,phosphate);
          tube(0,.111,z-.016,.171,.008,z===.519?brass:alloy);
        }
        box(0,.005,.284,.08,.122,.062,black);
      }else if(k===1){
        for(const x of [-.036,.036]){
          tube(x,.14,.494,.068,.574,steel);
          tube(x,.14,.719,.075,.079,black);
          tube(x,.14,.767,.071,.019,burnished);
          tube(x,.14,.78,.048,.01,bore);
        }
        // Walnut sliding fore-end, milled finger grooves and shell rack.
        hull(0,burnished,[[.228,.049,.01,.089],[.251,.082,-.004,.11],[.437,.076,.006,.119],[.481,.05,.041,.084]]);
        for(let i=0;i<8;i++)box(0,.048,.262+.023*i,.16,.083,.007,0x472924);
        tube(0,.053,.586,.052,.231,phosphate);
        box(0,.177,.704,.019,.015,.044,red);
        for(let j=0;j<4;j++){
          part(.091,.093,.14-j*.057,.046,.11,.046,0x422e5e,10);
          part(.091,.15,.14-j*.057,.049,.021,.049,brass,10);
          part(.091,.12,.14-j*.057,.049,.009,.049,accent,10);
        }
      }else{
        tube(0,.126,.515,.185,.414,gunmetal,16);
        hull(0,paint,[[.351,.083,.04,.208],[.396,.109,.025,.227],[.544,.109,.042,.21],[.585,.096,.068,.183]]);
        for(const side of [-1,1])for(let j=0;j<4;j++)box(.109*side,.136,.408+.036*j,.007,.047,.022,black);
        for(const z of [.35,.59,.693])tube(0,.126,z,.214,.034,steel,16);
        tube(0,.126,.669,.214,.013,accent,16);
        tube(0,.126,.718,.204,.023,black,16);tube(0,.126,.732,.151,.007,bore,16);
        box(0,-.014,.385,.061,.154,.077,grip);
      }
    });
  }
  function grenade(){
    return model("gun-frag",(part,box,oval,face)=>{
      // Segmented cast casing, safety lever and a separate pull ring.
      oval(0,.009,0,.058,.073,.058,black,0,12);
      for(let j=0;j<4;j++)for(let i=0;i<10;i++){
        const corner=(u,v)=>{
          const a=(i+u)*Math.PI/5, b=(j+v)*.506-1.005;
          return [Math.cos(a)*.066*Math.cos(b),.009+.081*Math.sin(b),Math.sin(a)*.066*Math.cos(b)];
        };
        const a=corner(.04,.06),b=corner(.96,.06),c=corner(.96,.94),d=corner(.04,.94);
        face(a,b,c,webbing);face(a,c,d,webbing);
      }
      part(0,.081,0,.072,.021,.072,brass,10);
      box(0,.098,0,.049,.032,.063,phosphate);
      box(.019,.118,0,.101,.016,.04,steel);
      box(.068,.047,0,.013,.14,.037,steel);
      box(.068,-.006,0,.015,.021,.042,red);
      const pin=(i,r)=>[-.035+Math.sin(i*Math.PI/8)*r,.096+Math.cos(i*Math.PI/8)*r,-.029];
      for(let i=0;i<16;i++){
        face(pin(i,.024),pin(i,.029),pin(i+1,.029),alloy);
        face(pin(i,.024),pin(i+1,.024),pin(i+1,.029),alloy);
      }
    });
  }

  function magazine(k){
    const accent=accents[k];
    const feed=model("gun-feed"+k,(part,box,oval,face,ring,hull)=>{
      const tube=(x,y,z,w,l,col,n=12)=>part(x,y,z,w,l,w,col,n,1,true);
      const bolt=(x,y,z,r)=>tube(x,y,z,r,.009,alloy,8);
      if(k===0){
        hull(.116,webbing,[[-.051,.056,-.044,.116],[-.031,.073,-.075,.149],[.137,.072,-.064,.141],[.165,.058,-.033,.137]]);
        box(.114,.141,.06,.156,.029,.212,phosphate);
        box(.118,.044,-.055,.114,.14,.011,gunmetal);
        box(.118,.043,-.062,.087,.102,.011,bore);
        for(let j=0;j<4;j++)box(.118,.076-j*.022,-.07,.061,.01,.006,j<3?accent:steel);
        for(let j=0;j<4;j++)bolt(.118+(j%2-.5)*.089,.046+((j>>1)-.5)*.118,-.065,.012);
      }else if(k===1){
        part(0,0,0,.051,.112,.051,0x422e5e,10);
        part(0,-.047,0,.053,.021,.053,brass,10);
      }else{
        tube(0,0,0,.284,.227,black,16);
        for(let j=0;j<6;j++){
          const x=.101*Math.sin(j*1.047),y=.101*Math.cos(j*1.047);
          tube(x,y,.003,.086,.235,steel);tube(x,y,-.117,.081,.024,brass);
          tube(x,y,-.131,.036,.008,phosphate);tube(x,y,-.136,.019,.004,alloy);
        }
      }
    });
    if(k===2)feed.position.set(0,.078,.202);
    return feed;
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
  // The fixed plinth never turns with the gimbal. All guns of a type share one head.
  function foundation(k,level){
    return model("tower-base"+k+"-"+level,(part,box,oval,face,ring,hull)=>{
      const c=colors[k+3];
      part(0,.09,0,1.72,.18,1.72,black,12,.95);
      part(0,.255,0,1.6,.24,1.6,phosphate,12,.79);
      part(0,.405,0,1.23,.07,1.23,steel,12);
      part(0,.631,0,1.117,.42,1.117,gunmetal,12,.73);
      for(const s of [-1,1])for(const d of [-1,1]){
        const x=.579*s;
        hull(x,phosphate,[[.256,.18,.12,.563],[.49,.214,.098,.486],[.785,.152,.082,.291]].map(([z,...v])=>[z*d,...v]));
        box(x,.089,d*.665,.418,.172,.367,black);
        part(x,.226,d*.689,.227,.173,.227,steel,8);
        part(x,.31,d*.689,.144,.046,.144,bore,8);
        box(x,.197,d*.808,.198,.032,.021,c);
        box(x,.112,d*.846,.262,.031,.018,steel);
      }
      for(let j=0;j<level;j++)ring(.46+j*.092,.549-j*.037,.027,c,0,24);
      for(let i=0;i<8;i++){
        const [x,y,z]=polar((i+.5)*Math.PI/4,.484,.613);
        part(x,y,z,.087,.348,.087,steel,6);
      }
      part(0,.797,0,.937,.111,.937,black,16);
      part(0,.881,0,1.177,.101,1.177,phosphate,16,.89);
      ring(.913,.548,.024,c,0,24);
      if(level>1)for(const sign of [-1,1]){
        box(sign*.79,.22,0,.16,.18,.526,gunmetal);
        for(let i=-1;i<=1;i++)box(sign*.79,.32,i*.135,.136,.035,.047,level===3?c:alloy);
      }
    });
  }
  function head(k){
    return model("tower-head"+k,(part,box,oval,face,ring,hull)=>{
      const c=colors[k+3], plating=[0x5c6c6b,0x939fa1,0x87725e][k];
      const tube=(x,y,z,r,l,color,n=12)=>part(x,y,z,r,l,r,color,n,1,true);
      // Coordinates are relative to the trunnion, 1.37 metres above the footing.
      part(0,-.278,0,.724,.354,.724,gunmetal,12,1.18);
      hull(0,phosphate,[[-.67,.197,-.18,.108],[-.46,.375,-.282,.279],[.268,.313,-.253,.249],[.509,.204,-.097,.11]]);
      hull(0,plating,[[-.48,.269,.185,.244],[-.26,.258,.225,.374],[.179,.252,.235,.31],[.305,.191,.184,.202]]);
      for(let i=0;i<6;i++)box(0,-.113+i*.044,-.647,.344,.023,.075,black);
      if(k!==2){
        tube(0,.068,.478,.209,.115,steel);
        tube(0,.068,.52,.176,.078,black);
        tube(0,.068,.564,.122,.022,0x17475b);
        tube(0,.068,.58,.052,.014,c);
      }
      if(k===0){
        // Paired long recoil sleeves and offset rangefinder.
        box(.058,.403,-.101,.281,.186,.178,black);
        tube(.109,.403,-.001,.115,.058,alloy);
        tube(.109,.403,.033,.085,.025,red);
        box(-.054,.409,-.002,.082,.042,.032,c);
        part(-.221,.526,-.332,.03,.493,.03,black,8);
        part(-.221,.78,-.332,.036,.042,.036,c,8);
      }else if(k===1){
        // A cold-field projector has a bright core, open pole pieces and no muzzle.
        part(0,.519,0,.382,.611,.382,black,12);
        part(0,.691,0,.269,.464,.269,c,12);
        for(let j=0;j<5;j++)part(0,.441+j*.099,0,.49-j*.041,.049,.49-j*.041,alloy,12);
        part(0,.955,0,.26,.095,.26,phosphate,12,.69);
        ring(1.002,.088,.032,c,0,16);
      }else{
        // Wide single siege barrel with a recessed liner and heat shielding.
        tube(0,.073,.634,.557,.937,black,16);
        tube(0,.073,.639,.611,.493,gunmetal,16);
        for(let i=0;i<4;i++)tube(0,.073,.412+i*.102,.639,.042,phosphate,16);
        tube(0,.073,.935,.578,.061,c,16);
        part(0,.073,1.094,.651,.232,.651,steel,12,.871,true);
        tube(0,.073,1.201,.474,.035,bore,16);
        tube(0,.073,1.221,.342,.014,phosphate,16);
        tube(0,.073,1.233,.262,.016,bore,16);
        for(const sign of [-1,1]){
          tube(sign*.141,.335,-.094,.166,.368,black,10);
          tube(sign*.141,.335,.096,.105,.015,c,10);
        }
      }
      for(const side of [-1,1]){
        const x=side*(k===1?.476:.532);
        hull(x,plating,[[-.567,.111,-.095,.148],[-.413,.214,-.258,.245],[.189,.198,-.234,.203],[.431,.137,-.119,.094]]);
        box(x,.017,-.527,.226,.26,.099,phosphate);
        box(x,.036,-.581,.168,.128,.018,black);
        for(let i=0;i<3;i++)box(x,-.003+i*.042,-.59,.128,.014,.016,i===2?c:steel);
        for(let i=0;i<5;i++)box(x+side*.204,.017,-.272+i*.082,.011,.147,.043,black);
        box(x+side*.207,.123,-.134,.014,.032,.292,c);
        if(k===0){
          tube(x,0,.487,.248,.436,phosphate);
          tube(x,0,.949,.14,.847,alloy);
          for(let i=0;i<4;i++)tube(x,0,.462+i*.073,.266,.026,steel);
          tube(x,0,.743,.183,.071,black);
          tube(x,0,1.28,.216,.25,phosphate);
          tube(x,0,1.207,.223,.032,brass);
          tube(x,0,1.408,.138,.014,bore);
        }else if(k===1){
          part(x,.463,0,.291,1.02,.291,c,10);
          for(let j=0;j<5;j++)part(x,.223+j*.145,0,.418,.05,.418,gunmetal,10);
          part(x,.91,0,.413,.173,.413,plating,10,.715);
          hull(x,phosphate,[[-.257,.176,.001,.801],[-.168,.139,.016,1.223],[-.097,.108,.011,1.022]]);
          box(x,.733,-.253,.082,.338,.014,c);
        }else{
          // Armoured side pods and brass ends of the reserve cartridges.
          for(let i=0;i<3;i++){
            tube(x,-.111+.137*i,.354,.124,.362,phosphate,8);
            tube(x,-.111+.137*i,.539,.092,.019,brass,8);
          }
          part(x,.265,-.19,.118,.079,.118,steel,8);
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
  function update(towers) {
    while(pads.length>towers.length)pads.pop()?.root.removeFromParent();
    for(const [i,k,level,pos] of towers){
      const old=pads[i],key=k+":"+level+":"+pos.join(",");
      if(old?.key===key)continue;
      old?.root.removeFromParent();
      const root=place(new Group(),pos),pivot=new Group(),mesh=head(k);
      root.scale.setScalar(config.unit);
      root.add(foundation(k,level),pivot);
      pivot.add(mesh);pivot.position.y=1.37;
      pivot.rotation.y=old?.pivot.rotation.y??Math.atan2(pos[0]-home[0],pos[2]-home[2]);
      pads[i]={root,pivot,mesh,key,side:1};
    }
  }
  // The ghost, ground footprint and outer range are shared between all placement frames.
  const ghostMat=new Basic({side:DoubleSide,transparent:true,opacity:.39,depthWrite:false});
  const rangeMat=new Basic({side:DoubleSide,transparent:true,opacity:.8,depthWrite:false});
  rangeMat.forceSinglePass=ghostMat.forceSinglePass=true;
  const ghost=place(new Group(),[0,0,0]);
  ghost.visible=false;
  const ringMesh=model("range",(_p,_b,_o,face)=>{
    const pt=(i,r)=>polar(i*Math.PI/96,r,0);
    for(let i=0;i<192;i++){
      const r=i%8===0?.968:.992;
      face(pt(i,1),pt(i,r),pt(i+1,r),white);
      face(pt(i,1),pt(i+1,1),pt(i+1,r),white);
    }
  });
  ringMesh.material=rangeMat;
  ringMesh.position.y=.076;
  const footprint=ringMesh.clone();
  footprint.scale.setScalar(1.17);
  ghost.add(ringMesh,footprint);
  ghost.scale.setScalar(config.unit);
  function preview(kind,position,valid){
    const show=kind!=null&&!!position;
    if(show!==ghost.visible)poseMoving=true;
    ghost.visible=show;
    if(!ghost.visible)return;
    if(ghost.position.x!==position[0]||ghost.position.y!==position[1]||ghost.position.z!==position[2]||
        ghost.userData.kind!==kind||ghost.userData.valid!==valid)poseMoving=true;
    ghost.userData.valid=valid;
    ghost.position.set(...position);
    if(ghost.userData.kind!==kind){
      ghost.userData.kind=kind;
      ghost.userData.base?.removeFromParent();
      ghost.userData.head?.removeFromParent();
      const lower=ghost.userData.base=foundation(kind,1),upper=ghost.userData.head=head(kind);
      lower.material=upper.material=ghostMat;upper.position.y=1.37;
      ghost.add(lower,upper);
      ringMesh.scale.setScalar(config.towers[kind][1]);
    }
    rangeMat.color.setHex(valid?0x77ffbd:0xff4131);
    ghostMat.color.copy(rangeMat.color);
  }
  const smooth=u=>{u=Math.max(0,Math.min(1,u));return u*u*(3-2*u)};
  const palm=new Vector3(),reach=new Vector3();
  // The frog has a single curved shoulder segment, not a separate elbow bone. Match the
  // actual wrist endpoints to receiver sockets; distributing length avoids floating hands.
  function arm(root,suffix){
    const joint=root.getObjectByName("Shoulder"+suffix),hand=root.getObjectByName("Hand"+suffix);
    if(!joint||!hand)return null;
    return {joint,hand,axis:hand.position.clone(),scale:joint.scale.clone(),wrist:hand.scale.clone()};
  }
  function hold(arm,point){
    if(!arm)return;
    reach.subVectors(point,arm.joint.position);
    const p=arm.hand.position;
    // Extend the main limb axis only. Gloves and arm thickness should not inflate at full reach.
    const ratio=Math.max(.52,Math.min(1.68,Math.sqrt(Math.max(0,reach.lengthSq()-p.x*p.x-p.z*p.z))/Math.abs(p.y)));
    arm.joint.scale.y=arm.scale.y*ratio;
    arm.hand.scale.y=arm.wrist.y/ratio;
    arm.axis.set(p.x,p.y*ratio,p.z).normalize();
    arm.joint.quaternion.setFromUnitVectors(arm.axis,reach.normalize());
  }
  function releaseArms(state){
    for(const a of [state.left,state.right])if(a){
      a.joint.rotation.y=0;
      a.joint.scale.copy(a.scale);a.hand.scale.copy(a.wrist);
    }
  }
  // A switch and the reload of an empty weapon can arrive in the same network tick,
  // before the renderer has attached the replacement mesh.
  const pendingReload=new WeakMap();
  function reload(root,k,durationMs){
    if(!root||k>2)return;
    pendingReload.set(root,{k,start:performance.now(),duration:Math.max(0,durationMs)});
    poseMoving=true;
  }
  function pose(root,k,visible) {
    let state=weapons.get(root);
    if(!visible){if(state)state.mesh.visible=state.gear.visible=false;return}
    const now=performance.now();
    if(!state || state.k!==k){
      if(state){state.mesh.removeFromParent();releaseArms(state)}
      const anchor=root.getObjectByName("Pear")||root;
      const mesh=k===3?new Group():k===4?grenade():gun(k);
      const gear=state?.gear||armor();
      if(!gear.parent)anchor.add(gear);
      anchor.add(mesh);
      const scale=state?.scale||root.scale.clone();
      root.scale.copy(scale).multiplyScalar(config.unit*1.12);
      let feed;
      if(k<3){
        mesh.scale.setScalar(gunScale);
        feed=magazine(k);
        mesh.add(feed);
      }
      state={mesh,k,feed,gear,scale,body:root.getObjectByName("Body"),equip:now,right:arm(root,"R"),left:arm(root,"L"),ready:0};
      weapons.set(root,state);
    }
    const {mesh,right,left,feed}=state;
    const pending=pendingReload.get(root);
    if(pending){
      pendingReload.delete(root);
      if(pending.k===k){
        state.reloadStart=pending.start;
        state.reloadTime=pending.duration;
        state.shells=Math.max(1,Math.round(pending.duration/((config.reload?.[1]??.46)*1000)));
      }
    }
    state.gear.visible=true;
    if(k===3){mesh.visible=false;return}
    mesh.visible=true;
    if(k===4){
      const ms=now-(state.toss??-1e4);
      const throwPose=ms<480?1-smooth(ms/480):0;
      mesh.visible=ms>740;
      mesh.position.set(-.267,.41+throwPose*.389,.188+throwPose*.095);
      mesh.rotation.set(-.22-throwPose*.82,.38,.27);
      hold(right,mesh.position);
      if(ms<760)poseMoving=true;
      return;
    }
    const local=root===window.__campusWorld.getActorRoot();
    const firing=now<(state.kick||0)+870 || (local&&window.__defense.aiming);
    const kick=Math.max(0,((state.kick||0)-now)/148)**2;
    const draw=1-smooth((now-state.equip)/395);
    const elapsed=Math.min(60,now-(state.lastPose||now));
    state.lastPose=now;
    state.ready+=((firing?1:0)-state.ready)*(1-Math.exp(-elapsed*(firing?.031:.007)));
    const t=state.reloadTime?Math.min(1,(now-state.reloadStart)/state.reloadTime):1;
    const transition=k===1?.21/(state.shells||1):.21;
    const service=smooth(t/transition)*smooth((1-t)/transition);
    const raise=state.ready*(1-service),rest=1-raise;
    const pitch=local?Math.max(-.79,Math.min(.67,kit.camera.rotation.x-.157)):0;
    // Muzzle across the chest at low ready. The sight comes up to the cheek, while
    // recoil travels mostly into the shoulder instead of displacing the whole actor.
    const turn=.652-.345*raise-.196*service;
    if(state.body)state.body.rotation.y=-turn;
    mesh.position.set(-.091-.013*raise,.516+.104*raise-.04*draw+.027*service,.236-.008*raise-.021*kick+.017*service);
    mesh.rotation.set(.293*rest+.21*draw-raise*pitch-kick*[.044,.114,.09][k]-service*[.69,.49,.89][k],
      .345+.051*rest+.193*service,-.143*rest-.118*draw+service*[.74,-.69,.95][k],"YXZ");
    hold(right,mesh.position);
    palm.set(.059,k===1?.047:.018,[.248,.254,.267][k]);
    if(k===0){
      const pull=smooth((t-.17)/.2)*smooth((.78-t)/.19);
      feed.position.set(.067*pull,-.203*pull,-.04*pull);
      feed.rotation.z=-.33*pull;
      palm.lerp(reach.set(.181,.039,.034).add(feed.position),service);
    }else if(k===1){
      const cycle=(t*(state.shells||1))%1;
      const insert=smooth((cycle-.05)/.57)*(1-smooth((cycle-.69)/.29));
      feed.position.set(.057,.013-(1-insert)*.163,.131-.023*insert);
      feed.visible=t<1&&cycle<.57;
      palm.lerp(reach.copy(feed.position).addScalar(.019),service);
    }else{
      feed.rotation.z=smooth((t-.21)/.56)*Math.PI*2;
      feed.position.x=.109*service;
      palm.lerp(reach.set(.229,.083,.227),service);
    }
    hold(left,palm.multiplyScalar(gunScale).applyQuaternion(mesh.quaternion).add(mesh.position));
    if(draw||kick||t<1||Math.abs(state.ready-(firing?1:0))>.005)poseMoving=true;
  }
  const lean=matchMedia("(pointer:coarse)").matches;
  const effectLimit=lean?32:56;
  const bloom=new Basic({vertexColors:true,side:DoubleSide,transparent:true,blending:2,depthWrite:false});
  const tangent=new Vector3(),targetPoint=new Vector3();
  bloom.forceSinglePass=true;
  function sprite(surface){
    const cached=flares.pop()||new kit.Sprite(surface);
    cached.material=surface;
    return cached;
  }
  function recycle(e){
    const m=e.mesh;
    m.removeFromParent();m.scale.setScalar(1);m.rotation.set(0,0,0);
    if(m.isSprite){
      if(flares.length<16)flares.push(m);
    }else{
      let pool=reusable.get(m.geometry);
      if(!pool)reusable.set(m.geometry,pool=[]);
      if(pool.length<10)pool.push(m);
    }
    e.mesh=null;slots.push(e);
  }
  function add(mesh,a,b,life,arc=0,style=""){
    if(effects.length>=effectLimit)recycle(effects.shift());
    place(mesh,a);
    const e=slots.pop()||{a:new Vector3(),b:new Vector3()};
    e.mesh=mesh;e.a.set(...a);e.b.set(...b);e.start=performance.now();
    e.life=life;e.arc=arc;e.style=style;effects.push(e);
  }
  // Each starburst (all sparks, two depths) is a single reusable draw call.
  const contacts=[];
  let hitAt=0;
  function contact(pos,k,time){
    if(contacts.length>=effectLimit)contacts.shift();
    contacts.push({pos,k,time});
  }
  function burst(pos,k){
    if(k<=1&&hitAt>performance.now())contact(pos,k,hitAt);
    else impact(pos,k);
  }
  function impact(pos,k){
    const blast=k===2||k===5, color=colors[k]||colors[2];
    const flash=sprite(blast?blastMat:glowMat);
    flash.scale.setScalar(blast?4:.85);
    add(flash,pos,[pos[0],pos[1]+(blast?.89:.14),pos[2]],blast?284:121,0,blast?"fire":"glint");
    const flakes=model("fragments"+k,(_p,_b,_o,face)=>{
      for(let i=0;i<(blast?24:10);i++){
        const angle=i*2.4,h=.38+rand(),r=.54+rand()*.8;
        const end=polar(angle,r,h),left=polar(angle-.043,r*.67,h*.67),
          right=polar(angle+.043,r*.67,h*.67),tail=polar(angle,r*.13,h*.13);
        face(left,right,end,[white,color,white]);
        face(left,right,tail,[color,color,0x110900]);
        face(left,[end[0]*.69,h*.77,end[2]*.69],end,[white,color,color]);
      }
    });
    flakes.rotation.y=rand()*6.28;flakes.material=bloom;
    add(flakes,pos,pos,blast?403:208,0,blast?"shrapnel":"chips");
    if(blast){
      const wave=model("shock",(_p,_b,_o,_f,ring)=>{
        ring(.12,1,.103,0xff7134);ring(.09,.945,.069,0xffdb9c,.03);
      });
      wave.material=bloom;
      add(wave,pos,pos,318,0,"shock");
    }
  }
  function shot(id,k,a,b,root){
    const weapon=weapons.get(root),tower=id<0?pads[-id-1]:null;
    const start=[a[0],a[1]+(id<0?1.37:.85)*config.unit,a[2]],end=id<0?[b[0],b[1]+.68*config.unit,b[2]]:b;
    if(tower){
      const dx=end[0]-start[0],dz=end[2]-start[2];
      tower.pivot.rotation.set(k===4?0:-Math.atan2(end[1]-start[1],Math.hypot(dx,dz)),Math.atan2(dx,dz),0,"YXZ");
      tower.side*=-1;
      tower.mesh.localToWorld(tangent.set(k===3?tower.side*.532:0,k===5?.073:0,k===3?1.41:1.24)).toArray(start);
      tower.kick=performance.now()+187;
    }
    if(k===4)return;
    if(weapon&&(weapon.k===k||(k===6&&weapon.k===4))){
      if(k===6)weapon.toss=performance.now();
      else {weapon.kick=performance.now()+148;weapon.ready=Math.max(.81,weapon.ready)}
      if(weapon.mesh.visible)weapon.mesh.localToWorld(k===6?tangent.set(0,0,0):
        tangent.set(0,k===1?.14:.115,muzzles[k])).toArray(start);
    }
    const dx=end[0]-start[0],dy=end[1]-start[1],dz=end[2]-start[2];
    const dist=Math.hypot(dx,dy,dz),theta=Math.atan2(dx,dz);
    if(k!==6){
      const fire=model("jet",(_p,_b,_o,face)=>{
        for(let i=0;i<9;i++){
          const a=i*Math.PI*2/9,x=Math.cos(a),y=Math.sin(a);
          face([-.074*y,.074*x,0],[.074*y,-.074*x,0],[.107*x,.107*y,.32+.56*rand()],[white,white,0xff7817]);
        }
      });
      fire.material=bloom;
      add(fire,start,start,67,0,"jet");fire.lookAt(...end);
      if(!lean||weapon){
        const glow=sprite(blastMat);
        add(glow,start,start,84,0,"glint");
      }
    }
    if(k===2||k===5||k===6){
      const round=k===6?grenade():model("canister",part=>{
        part(0,0,0,.176,.301,.176,gunmetal,10,1,true);
        part(0,0,.16,.177,.13,.177,brass,10,.44,true);
        part(0,0,-.104,.183,.039,.183,colors[2],10,1,true);
        part(0,0,-.202,.096,.171,.096,white,8,.64,true);
      });
      if(k===6)round.scale.setScalar(config.unit*1.5);
      const duration=k===2?400:k===6?850:186;
      const arc=Math.min(dist*.24,k===6?6.5:k===2?3.25:1.18);
      add(round,start,end,duration,arc,k===6?"lob":"shell");
      // Tower shots settle immediately on the server; the local shell still has travel time.
      if(k===5)contact(end,5,performance.now()+duration);
      const flare=sprite(k===6?glowMat:blastMat);
      flare.scale.setScalar(k===6?.55:1.14);
      add(flare,start,end,duration,arc);
      return;
    }
    const pellets=k===1?(lean?5:8):1,flight=Math.min(132,69+dist*.72);
    hitAt=performance.now()+flight;
    if(k===3)contact(end,3,hitAt);
    for(let i=0;i<pellets;i++){
      const target=end.slice();
      if(i){
        const spread=dist*(.05+.048*rand()),angle=i*2.4;
        target[0]+=Math.sin(angle)*Math.cos(theta)*spread;
        target[2]-=Math.sin(angle)*Math.sin(theta)*spread;
        target[1]+=spread*Math.cos(angle);
      }
      const streak=model("tracer"+k,(part,_b,_o,face)=>{
        const color=colors[k],w=k===1?.021:.036;
        for(let j=0;j<4;j++){
          const x=j%2?0:w,y=j%2?w:0,s=j<2?1:-1;
          face([-x,-y,0],[x,y,0],[0,0,-1],[color,white,0x000000]);
          face([0,0,-.75],[x*s*2,y*s*2,-.035],[0,0,.03],[0x000000,color,white]);
        }
        // A short brass cap and a bright core inside the coloured envelope.
        part(0,0,.021,.054,.128,.054,white,5,.43,true);
        part(0,0,-.029,.06,.049,.06,color,5,1,true);
      });
      streak.material=bloom;
      streak.scale.z=Math.min(k===1?3.6:6,dist*.26);
      add(streak,start,target,flight,0,"streak");
      streak.lookAt(...target);
    }
  }
  function freeze(pos){
    const wave=model("frost",(_p,_b,_o,_f,ring)=>{
      ring(.16,1,.075,0x95ffff);ring(.2,.94,.032,white);
    });
    wave.material=bloom;
    add(wave,pos,pos,530,0,"frost");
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
    for(const tower of pads)if(tower){
      const p=tower.root.position;
      tower.root.visible=(player[0]-p.x)**2+(player[2]-p.z)**2<(lean?75:115)**2;
      if(tower.kick){
        const t=Math.max(0,(tower.kick-now)/187);
        tower.mesh.position.z=-.118*Math.sin(Math.PI*t*t);
        if(!t)tower.kick=0;
        poseMoving=true;
      }
    }
    for(let i=contacts.length-1;i>=0;i--){
      const hit=contacts[i];
      if(now>=hit.time){
        if(now-hit.time<250)impact(hit.pos,hit.k);
        contacts.splice(i,1);
      }
    }
    const animate=effects.length!==0||contacts.length!==0;
    for(let i=effects.length-1;i>=0;i--){
      const e=effects[i],m=e.mesh,t=Math.max(0,(now-e.start)/e.life);
      if(t>=1){recycle(e);effects.splice(i,1);continue}
      const ease=1-(1-t)**2;
      m.position.lerpVectors(e.a,e.b,t);
      m.position.y+=4*e.arc*t*(1-t);
      switch(e.style){
        case "lob":m.rotation.set(t*10,t*8,t*3);break;
        case "shell":
          tangent.subVectors(e.b,e.a);
          tangent.y+=4*e.arc*(1-2*t);
          m.lookAt(targetPoint.copy(m.position).add(tangent));
          break;
        case "fire":m.scale.setScalar((5+ease*8)*(1-t));break;
        case "glint":m.scale.setScalar(1.6*(1-t));break;
        case "jet":m.scale.setScalar(1-.87*t);break;
        case "shrapnel":case "chips":
          m.scale.setScalar((e.style==="shrapnel"?3.6:1.05)*ease);
          m.position.y-=t*t*(e.style==="shrapnel"?2.1:.81);
          break;
        case "shock":case "frost":{
          const r=e.style==="shock"?5.7:config.towers[1][1]*config.unit;
          m.scale.set(.45+ease*r,1-t,.45+ease*r);break;
        }
      }
    }
    if((visible&&now>=nextGlow)||animate||poseMoving){
      poseMoving=false;
      nextGlow=now+33;
      window.__campusRequestRender?.();
    }
    for(const [root,w] of weapons)if(!root.parent||(root.parent!==scene&&!root.parent.parent)){
      root.scale.copy(w.scale);releaseArms(w);w.mesh.removeFromParent();w.gear.removeFromParent();weapons.delete(root);
    }
  }
  function dispose(){
    base.removeFromParent();
    for(const [root,w] of weapons){root.scale.copy(w.scale);releaseArms(w);w.mesh.removeFromParent();w.gear.removeFromParent()}
    for(const g of models.values())g.dispose();
    ghostMat.dispose();rangeMat.dispose();bloom.dispose();
    finish.dispose();grain.dispose();material.dispose();blastMat.dispose();glowTex.dispose();glowMat.dispose();
  }
  return {pose,update,preview,reload,frame,burst,shot,dispose,monster,freeze};
};
