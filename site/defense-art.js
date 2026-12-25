// Shared meshes for defense equipment and enemies. One shared geometry and one draw per model.
window.createDefenseArt = function (kit, config) {
  const {scene, Group, Mesh, Basic, Vector3, BufferGeo, F32, DoubleSide} = kit;
  const material = new Basic({vertexColors:true,side:DoubleSide});
  const base = new Group(), models = new Map(), weapons = new Map(), effects = [], pads = new Map();
  // Pool only short-lived effects. Static models all share immutable geometry.
  const reusable=new Map(),slots=[],flares=[];
  scene.add(base);
  const navy=0x273457, white=0xfff9eb, gold=0xffca48;
  const colors=[0x41dbfc,0xb99aff,0xff8656,0xffcf62,0x5ceacb,0xff6542,
    0xff704c,0x65d6ff,0xff8c38,0xb18cff,0xffb03c,0xffd263,0xff394e,
    0x3ecdec,0x9bff44,0xff944a,0xff642a,0xf2ca5c];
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
    const detailed=/^(gun|tower|patrol|prism|altar|halo|pad|crate)/.test(key);
    if (!models.has(key)) {
      const vertices=[], shades=[], responses=[];
      function face(a,b,c,col,light=1) {
        vertices.push(...a,...b,...c);
        if(detailed){
          const metal=metals.get(col)??.12;
          const emit=luminous.has(col)?.84:0;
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
  const muzzles=[.841,.782,.732,0,0,.71,1.025,.391,.762,.891];
  const gunScale=.70;
  // Shop receivers have the same trigger datum as the starting weapons. Their detachable
  // magazines and power cells share one socket, including during the reload animation.
  const rifleLight=[0xffcc76,0x9bd6ff,0xff8858,0x5cffe8,0xb79bff];
  const riflePaint=[0x8c785b,0x526455,0x444e57,0x90a9ab,0x525574];
  const recoil=[.044,.114,.09,0,0,.038,.105,.026,.044,.081];
  const foreGrip=[.248,.254,.267,0,0,.29,.316,.249,.302,.307];
  const servicePitch=[.69,.49,.89],serviceRoll=[.74,-.69,.95];
  // Upgrade hardware is baked into the receiver, never a separate draw call.
  const grade=[0,0,0x55ffe0,0xffbb42];
  const plate=(paint,l)=>l===3?0x272d42:l===2?0x396475:paint;
  function fittings(k,level,part,box,hull){
    if(level===1)return;
    const c=grade[level],trim=level===3?brass:alloy,energy=k>=8;
    const y=k===1?.14:k===2?.126:k>=5?.123:.111;
    const width=[.18,.167,.225,0,0,.091,.12,.086,.17,.17][k];
    const end=muzzles[k]-.055;
    // A stepped thermal sleeve, vented brake or opposed magnetic guide shoes.
    for(const s of [-1,1]){
      const x=s*(k===7?.06:k===6?.071:.074);
      hull(x,trim,[[-.147,.009,.065,.119],[-.092,.019,.048,.136],[-.035,.015,.059,.124]]);
      box(x*1.21,.096,-.089,.013,.026,.082,c);
      if(k!==0&&(energy||level===3)){
        const a=(energy?.14:width*.49)*s;
        hull(a,trim,[[end-.128,.008,y-.018,y+.02],[end-.085,.022,y-.052,y+.044],
          [end+.021,.016,y-.025,y+.037],[end+.063,.006,y+.004,y+.021]]);
        box(a+s*.019,y+.007,end-.038,.009,.016,.088,c);
      }
      if(level===3){
        // Enclosed optic with twin illuminated rangefinder rails.
        const xx=(k===6?.085:.064)*s;
        hull(xx,brass,[[-.139,.014,.188,.255],[-.084,.026,.156,.282],[.063,.016,.17,.259],[.111,.009,.178,.208]]);
        box(xx+s*.021,.232,-.012,.011,.023,.115,c);
        part(xx,.221,-.141,.027,.009,.027,c,6,1,true);
      }
    }
    if(!energy&&k!==0){
      part(0,y,end-.039,width,.105,width,gunmetal,10,1.04,true);
      for(const z of [end-.092,end-.011])part(0,y,z,width*1.08,.016,width*1.08,c,10,1,true);
    }
  }
  function rifle(k,level,first){
    const paint=plate(riflePaint[k-5],level),c=grade[level]||rifleLight[k-5],sniper=k===6,compact=k===7,energy=k>=8;
    return model("gun-shop"+k+"-"+level+(first?"-eye":""),(part,box,oval,face,ring,hull)=>{
      fittings(k,level,part,box,hull);
      const tube=(x,y,z,r,l,col,n=12)=>part(x,y,z,r,l,r,col,n,1,true);
      const stock=compact?-.211:-.314;
      // Lower receiver, cheek pad, butt and a swept grip.
      hull(0,black,[[-.057,.019,-.104,-.066],[-.023,.033,-.094,.043],[.024,.029,.005,.061],[.044,.022,.031,.071]]);
      hull(0,phosphate,[[-.158,.039,.051,.121],[-.115,.052,.037,.161],[.143,.054,.031,.15],[.194,.048,.046,.104]]);
      box(0,.015,.051,.02,.011,.091,steel);
      box(0,.036,.092,.022,.049,.016,gunmetal);
      box(0,.085,stock,.081,.139,.031,grip);
      if(compact){
        for(const h of [.07,.121])tube(0,h,-.162,.023,.112,steel,8);
      }else{
        hull(0,paint,[[stock,.039,.012,.148],[-.25,.048,.046,.146],[-.191,.041,.078,.152],[-.117,.036,.073,.135]]);
        box(0,.147,-.226,.089,.029,.108,black);
        for(let j=0;j<5;j++)box(0,.049+j*.019,stock-.017,.059,.005,.009,gunmetal);
      }
      hull(0,paint,[[-.112,.052,.108,.151],[-.075,.057,.096,.179],[.19,.057,.086,.159],[.228,.049,.103,.131]]);
      box(0,.176,.029,.074,.019,.214,black);
      for(let i=0;i<7;i++)box(0,.187,-.047+i*.026,.073,.008,.017,steel);
      for(const s of [-1,1]){
        box(.057*s,.119,.028,.009,.038,.124,black);
        box(.062*s,.119,.003,.006,.019,.064,energy?c:brass);
        box(.061*s,.081,-.044,.019,.021,.044,alloy);
        for(let i=0;i<3;i++)box(.059*s,.123,.121+i*.023,.008,.05,.011,i?gunmetal:c);
      }
      if(sniper){
        for(const z of [-.121,.074])box(0,.219,z,.064,.084,.048,black);
        tube(0,.253,-.047,.087,.34,gunmetal);
        tube(0,.253,-.21,.128,.093,black);
        tube(0,.253,-.255,.132,.018,alloy);
        tube(0,.253,-.269,.111,.016,0x17475b);
        tube(0,.253,-.281,.009,.006,red);
        part(0,.253,.126,.097,.122,.097,black,14,1.62,true);
        tube(0,.253,.182,.173,.044,phosphate);
        part(0,.325,-.029,.069,.082,.069,black,12);
        for(let j=0;j<4;j++)part(0,.317+j*.011,-.029,.073,.005,.073,steel,12);
        tube(-.087,.109,-.048,.027,.082,steel);
        oval(-.088,.112,-.093,.024,.023,.026,black);
      }else if(first){
        window.defenseReflex(box,c);
      }else{
        box(0,.202,-.038,.089,.038,.076,phosphate);
        for(const side of [-1,1])box(.042*side,.243,-.043,.012,.08,.061,gunmetal);
        box(0,.28,-.043,.093,.011,.056,steel);
        box(0,.238,-.039,.077,.055,.008,0x17475b);
        tube(0,.24,-.049,.009,.006,red,7);
      }
      if(energy){
        const rail=k===9,len=rail?.891:.669;
        for(const s of [-1,1]){
          hull(s*.072,paint,[[.153,.037,.022,.143],[.247,.051,.003,.195],[len-.11,.035,.034,.164],[len,.022,.077,.131]]);
          for(let j=0;j<(rail?7:4);j++){
            const z=.273+j*.066;
            box(.073*s,.097,z,.111,.172,.026,black);
            box(.13*s,.11,z,.006,.073,.014,c);
          }
          box(s*.031,.105,.217+(len-.217)/2,.009,.039,len-.217,c);
        }
        if(!rail){
          tube(0,.108,.478,.121,.425,phosphate);
          tube(0,.108,.69,.136,.024,c);
          tube(0,.108,.718,.15,.046,steel);
          tube(0,.108,.747,.107,.023,black);
          tube(0,.108,.763,.061,.014,c);
        }
      }else{
        const end=compact?.382:sniper?.974:.702,guard=compact?.289:sniper?.486:.459;
        tube(0,.123,.153+(end-.153)/2,.037,end-.153,steel);
        tube(0,.123,end-.045,sniper?.093:.069,sniper?.189:.102,black);
        tube(0,.123,end+(sniper?.05:.008),.039,.009,bore);
        hull(0,paint,[[.171,.052,.046,.144],[.223,.062,.036,.161],[guard,.052,.062,.149]]);
        for(const side of [-1,1]){
          for(let j=0;j<(compact?3:8);j++)box(.059*side,.114,.213+j*.03,.008,.038,.018,bore);
          if(sniper)tube(.061*side,.056,.473,.023,.34,phosphate,8);
        }
        if(compact)box(0,.018,.252,.041,.123,.043,grip);
        else box(0,.174,guard-.033,.021,.067,.028,black);
      }
    });
  }
  function rifleFeed(k){
    return model("gun-cell"+k,(part,box,oval,face,ring,hull)=>{
      if(k>=8){
        part(.001,-.024,.128,.099,.153,.099,rifleLight[k-5],8);
        for(const y of [-.101,-.063,.018])part(0,y,.128,.112,.029,.112,phosphate,8);
        for(const s of [-1,1])box(.048*s,-.046,.128,.019,.155,.038,steel);
      }else{
        const low=k===6?-.056:k===7?-.193:-.151;
        hull(0,gunmetal,[[.086,.034,low+.021,.05],[.11,.036,low,.05],[.158,.034,low,.039],[.186,.031,low+.004,low+.031]]);
        box(0,low,.137,.086,.029,.107,black);
        for(const s of [-1,1])for(let j=0;j<3;j++)box(.037*s,low*.45,.107+j*.021,.008,-low*.78,.009,phosphate);
      }
    });
  }
  function barrels(level){
    const drum=model("gun-rotor"+level,(part,box)=>{
      const tube=(x,y,z,d,len,c,n=12)=>part(x,y,z,d,len,d,c,n,1,true);
      tube(0,0,.658,.041,.312,gunmetal);
      for(let i=0;i<6;i++){
        const a=i*Math.PI/3,x=.061*Math.sin(a),y=.061*Math.cos(a);
        tube(x,y,.65,.043,.349,i===0?alloy:steel);
        tube(x,y,.784,.051,.103,phosphate);
        tube(x,y,.832,.055,.022,i===0?brass:steel);
        tube(x,y,.845,.036,.007,bore);
        if(i===0||level>1)tube(x,y,.752,.054,.012,grade[level]||brass);
      }
      for(const z of [.527,.702,.791]){
        tube(0,0,z,.183,.032,black,18);
        tube(0,0,z-.014,.189,.009,level===3?brass:alloy,18);
        box(.091,0,z,.012,.048,.025,grade[level]||accents[0]);
        box(0,.091,z,.028,.012,.022,brass);
      }
    });
    drum.position.y=.111;
    return drum;
  }
  function gun(k,level,first=false){
    if(k>=5)return rifle(k,level,first);
    const accent=grade[level]||accents[k], paint=plate([0x496870,0x5c3d38,0x71704e][k],level);
    return model("gun"+k+"-"+level+(first?"-eye":""),(part,box,oval,face,ring,hull)=>{
      fittings(k,level,part,box,hull);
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
      if(first)window.defenseReflex(box,accent);
      else {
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
      }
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
        for(const z of [.282,.505]){
          tube(0,.111,z,.168,.035,phosphate);
          tube(0,.111,z-.016,.171,.008,z===.505?brass:alloy);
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
  function grenade(level){
    return model("gun-frag"+level,(part,box,oval,face)=>{
      if(level>1){
        for(const sign of [-1,1]){
          part(0,.009+sign*.029,0,.137,.011,.137,level===3?brass:steel,10);
          part(0,.009+sign*.021,0,.135,.008,.135,grade[level],10);
        }
        if(level===3)for(let i=0;i<6;i++){
          const [x,y,z]=polar(i*Math.PI/3,.067,.009);
          part(x,y,z,.016,.047,.016,brass,5);
        }
      }
      // Segmented cast casing, safety lever and a separate pull ring.
      oval(0,.009,0,.058,.073,.058,black,0,12);
      for(let j=0;j<4;j++)for(let i=0;i<10;i++){
        const corner=(u,v)=>{
          const a=(i+u)*Math.PI/5, b=(j+v)*.506-1.005;
          return [Math.cos(a)*.066*Math.cos(b),.009+.081*Math.sin(b),Math.sin(a)*.066*Math.cos(b)];
        };
        const a=corner(.04,.06),b=corner(.96,.06),c=corner(.96,.94),d=corner(.04,.94);
        face(a,b,c,plate(webbing,level));face(a,c,d,plate(webbing,level));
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
    if(k>=5)return rifleFeed(k);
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
  const SAM=3,RAIL=4,FLAME=5,ARC=6,MORTAR=7,GATLING=8,LASER=9,PULSE=10,GAS=11,
    HEAVY=12,SALVO=13,SPIKES=14;
  const lacquer=[0x5c6c6b,0x939fa1,0x87725e,0x63715b,0x65798d,0x923f27,0x574a76,
    0x706655,0x555b62,0xc4c7c7,0x517284,0x647238,0x46515e,0x74614d,0x6e6a58];
  const upright=k=>k===1||k===ARC||k===PULSE||k===GAS||k===SPIKES;
  const elevation=k=>k===SPIKES?.179:1.37;
  const inclination=k=>k===MORTAR?-.96:k===SAM?-.31:k===SALVO?-.19:0;

  function trapBed(level){
    return model("tower-bed"+level,(part,box)=>{
      box(0,.076,0,1.91,.152,1.91,phosphate);
      box(0,.144,0,1.72,.064,1.72,black);
      for(const s of [-1,1]){
        box(.884*s,.161,0,.123,.103,1.834,steel);
        box(0,.161,.884*s,1.64,.105,.108,gunmetal);
        for(let i=-3;i<=3;i++){
          box(.886*s,.216,i*.23,.106,.012,.115,i%2===0?brass:black);
          box(i*.23,.216,.884*s,.117,.012,.104,i%2===0?brass:black);
        }
        for(let i=0;i<level;i++)box((i-1)*.14,.127,.958*s,.092,.028,.025,colors[17]);
        if(level>1){
          box(s*.792,.21,0,.047,.035,1.57,grade[level]);
          if(level===3)for(const d of [-1,1]){
            part(s*.876,.232,d*.869,.278,.163,.278,brass,6,.74);
            part(s*.876,.323,d*.869,.138,.039,.138,grade[3],6);
          }
        }
      }
      for(let row=-2;row<=2;row++)box(0,.175,row*.308,1.573,.042,.226,bore);
    });
  }

  // Per-side armour hardpoints measured from each head's trunnion. Power
  // pylons stay upright on projectors; gun and missile pods follow elevation.
  const shoulders=[.72,.69,.72,.717,.53,.612,.5,.445,.675,.504,.526,.55,.605,.756];
  function hardpoints(k,level,part,box,hull,ring){
    if(level===1||k===SPIKES)return;
    const c=grade[level],rim=level===3?brass:alloy;
    for(const s of [-1,1]){
      const x=shoulders[k]*s;
      if(upright(k)){
        const h=k===GAS?.75:k===PULSE?.69:1.05;
        hull(x,gunmetal,[[-.29,.062,-.082,h*.53],[-.17,.106,-.102,h],[.059,.074,-.09,h*.71],[.207,.052,-.11,.23]]);
        part(x,h*.53,.071,.103,h*.54,.103,c,6);
        part(x,h*.86,.071,.15,.135,.15,rim,6,.56);
        if(level===3){
          part(x,h*1.07,-.157,.125,.34,.125,brass,6,.24);
          part(x,h*1.26,-.157,.058,.071,.058,c,6);
        }
      }else{
        // Split flank shields with a recessed charge strip and vent fins.
        const top=k===SAM||k===SALVO?.55:k===HEAVY?.42:.32;
        hull(x,gunmetal,[[-.571,.052,-.028,.125],[-.371,.133,-.14,top],[.124,.122,-.16,top-.043],[.401,.042,-.026,.135]]);
        hull(x+s*.118,rim,[[-.41,.02,.008,.19],[-.282,.049,-.089,top-.04],[.094,.037,-.046,.205],[.283,.011,.042,.156]]);
        box(x+s*.161,.076,-.097,.025,.051,.425,c);
        if(level===3){
          // Secondary optical pod with an angled hood visible over the armour.
          part(x,top+.046,-.098,.2,.591,.2,phosphate,8,1,true);
          part(x,top+.046,.185,.216,.089,.216,rim,8,1,true);
          part(x,top+.046,.236,.146,.025,.146,c,8,1,true);
          for(let j=0;j<3;j++)box(x,top+.149,-.269+.082*j,.153,.043,.036,j===0?c:brass);
        }
      }
    }
    if(upright(k))ring(.173,.666,.045,c,0,24);
  }

  // Articulated heads. The shape language follows the shot: forks for rails, an open
  // parabolic dish for the pulse, opposed launch cells and landing fins for missiles.
  function specialist(k,level){
    return model("tower-special"+k+"-"+level,(part,box,oval,face,ring,hull)=>{
      const paint=plate(lacquer[k],level),c=colors[k+3];
      hardpoints(k,level,part,box,hull,ring);
      const tube=(x,y,z,w,l,col,n=12,top=1)=>part(x,y,z,w,l,w,col,n,top,true);
      const optic=(x,y,z,r)=>{
        tube(x,y,z,r,.097,phosphate);
        tube(x,y,z+.047,r*.79,.038,alloy);
        tube(x,y,z+.067,r*.68,.028,0x17475b);
        tube(x,y,z+.087,r*.37,.016,c);
      };
      if(k===SPIKES){
        for(let row=-2;row<=2;row++)for(let i=-2;i<=2;i++){
          const x=i*.31,z=row*.308,h=.75+.07*((row+i+5)%3);
          part(x,.048,z,.211,.09,.211,gunmetal,6,.9);
          part(x,.101,z,.153,.027,.153,c,6);
          part(x,.115+h*.5,z,.143,h,.143,level===3?brass:alloy,4,.012);
          if(level>1)part(x,.209,z,.168,.054,.168,grade[level],4,.85);
          face([x-.025,.14,z+.075],[x+.025,.14,z+.075],[x,h+.098,z],phosphate);
        }
        return;
      }
      part(0,-.295,0,.737,.384,.737,gunmetal,12,1.08);
      if(upright(k)){
        part(0,-.11,0,1.114,.332,1.114,paint,10,.82);
        part(0,.064,0,.948,.065,.948,black,12);
        ring(.085,.423,.031,c,0,24);
      }else{
        hull(0,paint,[[-.54,.194,-.087,.122],[-.421,.352,-.235,.217],[.238,.314,-.173,.181],[.407,.211,-.097,.126]]);
        for(const s of [-1,1]){
          box(.335*s,-.033,-.091,.102,.28,.524,phosphate);
          for(let j=0;j<5;j++)box(s*.392,.01,j*.074-.228,.014,.154,.032,steel);
          box(s*.392,.117,-.084,.014,.018,.302,c);
        }
        for(let j=0;j<4;j++)box(0,j*.033-.062,-.544,.27,.018,.024,black);
      }
      switch(k){
        case SAM: // Twin guided missile racks with tracking optic and folding tail vanes.
          for(const s of [-1,1]){
            const x=.528*s;
            box(x,.024,-.044,.323,.612,1.13,paint);
            for(const y of [-.138,.255]){
              tube(x,y,-.089,.379,1.213,phosphate,8);
              tube(x,y,.519,.38,.046,steel,8);
              tube(x,y,-.712,.278,.046,black);
              tube(x,y,.579,.271,.419,ivory);
              tube(x,y,.734,.28,.061,c);
              tube(x,y,.899,.271,.245,ivory,12,.036);
              for(const sign of [-1,1])face([x+sign*.097,y,.61],[x+sign*.211,y,.536],[x+sign*.107,y,.716],steel);
            }
          }
          part(0,.308,0,.173,.301,.173,steel);
          box(0,.498,0,.381,.231,.318,black);
          optic(0,.505,.149,.176);
          break;
        case RAIL: // Open twin accelerator rails. The projectile runs inside the gap.
          for(const s of [-1,1]){
            const x=.151*s;
            hull(x,gunmetal,[[.126,.097,-.163,.193],[.494,.093,-.119,.154],[1.82,.078,-.076,.094],[2.078,.043,-.041,.071]]);
            box(.071*s,.024,1.181,.018,.047,1.6,c);
            for(let j=0;j<7;j++){
              const z=.411+j*.176;
              box(x,.017,z,.216,.31-.017*j,.068,paint);
              box(x,.017,z+.036,.207,.286-.018*j,.013,alloy);
              box(.259*s,.023,z,.011,.122,.035,c);
            }
            box(.402*s,-.031,-.34,.226,.407,.433,paint);
            box(.402*s,-.006,-.561,.13,.084,.022,black);
          }
          tube(0,.268,-.12,.196,.652,black);optic(0,.268,.226,.188);
          break;
        case FLAME: // Twin pressure bottles behind the ceramic ignition cage.
          for(const s of [-1,1]){
            const x=.457*s;
            part(x,.063,-.245,.345,.785,.345,paint,12);
            oval(x,.449,-.245,.167,.113,.167,paint);
            part(x,.579,-.245,.102,.093,.102,brass,8);
            part(x,.638,-.245,.139,.028,.139,black,8);
            for(const h of [-.218,.287])part(x,h,-.245,.367,.087,.367,phosphate,12);
            tube(.173*s,.014,.609,.066,.704,brass,8);
          }
          tube(0,0,.549,.273,.675,gunmetal);
          for(let j=0;j<5;j++)tube(0,0,.329+j*.089,.375,.039,black);
          tube(0,0,.935,.294,.296,burnished,12,1.62);
          tube(0,0,1.09,.481,.097,steel,12);
          tube(0,0,1.147,.401,.038,bore);
          tube(0,0,1.179,.186,.028,c);
          break;
        case ARC: // Tesla stack, ceramic insulators and three radial discharge needles.
          part(0,.675,0,.243,1.116,.243,c,12);
          for(let j=0;j<9;j++){
            const y=.188+j*.107,r=.65-.038*j;
            part(0,y,0,r,.062,r,phosphate,12);
            part(0,y+.031,0,r*.99,.019,r*.99,brass,12);
          }
          for(let j=0;j<3;j++){
            const [x,,z]=polar(j*Math.PI*2/3+.21,.434,0);
            part(x,.342,z,.086,.675,.086,steel,6);
            part(x,.788,z,.11,.322,.11,alloy,6,.041);
            oval(x,.705,z,.089,.062,.089,c,0,6);
          }
          oval(0,1.196,0,.371,.154,.371,alloy,0,14);
          ring(1.155,.375,.065,c,0,24);
          oval(0,1.356,0,.145,.121,.145,c);
          break;
        case MORTAR:
          tube(0,0,.574,.429,1.329,paint,14);
          for(const z of [.309,.69,1.174])tube(0,0,z,.515,.087,phosphate,14);
          tube(0,0,1.217,.521,.032,c,14);
          tube(0,0,1.257,.541,.059,steel,14);
          tube(0,0,1.291,.405,.021,bore,14);
          for(const s of [-1,1]){
            tube(.293*s,-.025,.348,.074,.701,alloy,8);
            box(.298*s,-.107,.37,.164,.12,.417,black);
            box(.362*s,-.057,.121,.163,.466,.371,paint);
            box(.362*s,.148,.145,.185,.066,.292,brass);
          }
          break;
        case GATLING:
          for(const s of [-1,1]){
            tube(.464*s,.014,-.205,.442,.724,paint,12);
            for(const z of [-.548,-.368,.103])tube(.464*s,.014,z,.468,.084,phosphate,12);
            tube(.464*s,.014,.155,.197,.026,brass,10);
            tube(.464*s,.014,.179,.128,.028,black,10);
          }
          for(let i=0;i<7;i++){
            const a=i*Math.PI*2/7,x=.184*Math.cos(a),y=.184*Math.sin(a);
            tube(x,y,.815,.101,1.195,steel,8);
            tube(x,y,1.351,.122,.193,gunmetal,8);
            tube(x,y,1.453,.076,.017,bore,8);
            tube(x,.28+y*.39,-.223,.063,.318,brass,6);
          }
          for(const z of [.377,.602,1.089,1.253])tube(0,0,z,.517,.073,phosphate,14);
          tube(0,0,1.196,.521,.047,c,14);
          break;
        case LASER:
          oval(0,.246,0,.412,.4,.407,black,0,14);
          for(const s of [-1,1]){
            hull(.405*s,paint,[[-.502,.079,-.06,.013],[-.289,.112,-.16,.642],[.165,.096,-.112,.498],[.38,.049,.004,.214]]);
            for(let i=0;i<4;i++)box(.51*s,.113+i*.074,-.064,.025,.024,.282,gunmetal);
          }
          tube(0,.244,.377,.567,.286,paint,14,.79);
          tube(0,.244,.51,.498,.101,phosphate,16);
          tube(0,.244,.565,.421,.058,c,16);
          tube(0,.244,.595,.361,.046,0x17475b,16);
          oval(0,.244,.626,.112,.112,.031,red);
          break;
        case PULSE: {
          // Shallow faceted dish with a central dipole and a slanted waveguide.
          part(0,.327,0,.233,.489,.233,black,10);
          part(0,.453,0,.418,.13,.418,steel,10);
          const dish=(i,r)=>[Math.cos(i*Math.PI/8)*r,.875+Math.sin(i*Math.PI/8)*r*.74,
            -.182+r*r*.678-Math.sin(i*Math.PI/8)*r*.67];
          for(let i=0;i<16;i++){
            const a=dish(i,.6),b=dish(i+1,.6),p=dish(i,.648),q=dish(i+1,.648);
            face(dish(0,0),a,b,i%2?paint:gunmetal);
            face(a,b,p,c);face(b,p,q,ivory);
          }
          tube(0,.94,.063,.068,.521,alloy,8);optic(0,.94,.321,.133);
          for(const s of [-1,1]){
            part(.44*s,.332,0,.072,.728,.072,steel,8);
            part(.44*s,.739,0,.106,.099,.106,c,8);
          }
          break;
        }
        case GAS:
          part(0,.346,0,.378,.584,.378,phosphate,12);
          part(0,.735,0,.642,.221,.642,paint,12,.728);
          for(let j=0;j<3;j++)part(0,.811+j*.081,0,.513,.034,.513,j===1?c:black,12);
          for(let j=0;j<4;j++){
            const [x,,z]=polar(j*Math.PI*.5+.78,.439,0);
            part(x,.321,z,.304,.821,.304,paint,10);
            part(x,.407,z,.316,.343,.316,c,10);
            for(const y of [.162,.6])part(x,y,z,.344,.062,.344,black,10);
            part(x,.76,z,.214,.123,.214,brass,8,.54);
            part(x,.863,z,.141,.132,.141,phosphate,8);
            part(x,.938,z,.1,.024,.1,bore,8);
          }
          break;
        case HEAVY:
          for(const s of [-1,1]){
            hull(s*.402,paint,[[-.676,.12,-.079,.143],[-.323,.218,-.272,.377],[.237,.187,-.208,.324],[.649,.106,-.14,.099]]);
            for(let j=0;j<3;j++)box(s*.61,.052,-.26+j*.097,.029,.219,.049,brass);
            tube(.238*s,-.154,.689,.151,.899,steel,10);
            tube(.238*s,-.154,.403,.213,.433,phosphate,10);
          }
          tube(0,.028,1.019,.342,1.688,gunmetal,14);
          for(const z of [.431,.731,1.019,1.596])tube(0,.028,z,.404,.103,black,14);
          tube(0,.028,1.681,.367,.059,c,14);
          box(0,.028,1.941,.459,.362,.47,steel);
          tube(0,.028,2.176,.281,.027,black,12);
          tube(0,.028,2.192,.194,.024,bore,12);
          for(const s of [-1,1])for(let j=0;j<3;j++)box(.229*s,.028,1.842+j*.094,.019,.195,.053,bore);
          break;
        case SALVO:
          for(const s of [-1,1]){
            const x=.405*s;
            box(x,.143,-.032,.703,.713,1.046,paint,.071);
            box(x,.143,.486,.664,.679,.059,black);
            box(x,.143,-.567,.634,.637,.061,phosphate);
            for(let j=0;j<9;j++){
              const px=x+.197*(j%3-1),py=.143+.197*(Math.floor(j/3)-1);
              tube(px,py,.523,.178,.083,steel,8);
              tube(px,py,.568,.141,.041,bore,8);
              tube(px,py,.593,.093,.024,c,8,.473);
              tube(px,py,-.604,.157,.031,bore,8);
            }
            for(const z of [-.323,.231])box(x,.503,z,.677,.059,.076,black);
          }
          break;
      }
    });
  }

  // Single-pass silhouettes beyond the detail cutoff; no brushed-metal shader or turning parts.
  function distant(k,level){
    return model("far"+k+"-"+level,(part,box)=>{
      const c=grade[level]||colors[k+3],paint=plate(lacquer[k],level);
      if(k===SPIKES){
        box(0,.123,0,1.91,.246,1.91,black);box(0,.247,0,1.51,.027,1.51,c);
        return;
      }
      part(0,.316,0,1.78,.632,1.78,gunmetal,7,.55);
      part(0,.793,0,.91,.352,.91,black,7);
      part(0,.938,0,1.146,.077,1.146,c,7);
      box(0,1.292,0,.953,.671,.867,paint);
      if(level>1)for(const s of [-1,1]){
        const x=(shoulders[k]+.052)*s,h=level===3?.819:.572;
        part(x,1.45,0,.352,h,.352,gunmetal,4);
        part(x,1.45+h*.5,0,.34,.113,.34,c,4);
      }
      if(upright(k)){
        part(0,1.918,0,.432,.707,.432,c,6);
        part(0,2.279,0,k===PULSE?1.139:.756,.134,.756,paint,6);
      }else if(k===SAM||k===SALVO){
        for(const side of [-1,1]){
          box(.449*side,1.624,0,.593,.711,1.207,paint);
          box(.449*side,1.624,.624,.452,.512,.063,c);
        }
      }else if(k===MORTAR){
        part(0,2,.341,.415,1.083,.415,paint,7);
        part(0,2.495,.341,.476,.072,.476,c,7);
      }else{
        const r=k===2||k===HEAVY||k===GATLING?.421:.222,l=k===RAIL||k===HEAVY?1.72:1;
        part(0,1.408,.39+l/2,r,l,r,gunmetal,6,1,true);
        part(0,1.408,.39+l,r,.061,r,c,6,1,true);
      }
    });
  }
  // The fixed plinth never turns with the gimbal. All guns of a type share one head.
  function foundation(k,level){
    if(k===SPIKES)return trapBed(level);
    // Reuse the same neutral chassis for the specialist line.
    if(k>=3)k=3;
    return model("tower-base"+k+"-"+level,(part,box,oval,face,ring,hull)=>{
      const c=grade[level]||(k===3?0x9dbfbf:colors[k+3]);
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
  function head(k,level){
    if(k>=3)return specialist(k,level);
    return model("tower-head"+k+"-"+level,(part,box,oval,face,ring,hull)=>{
      const c=colors[k+3], plating=plate(lacquer[k],level);
      hardpoints(k,level,part,box,hull,ring);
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
  const creatures=window.createDefenseCreatures(kit,config,grain);
  const monster=creatures.monster;
  function place(object,pos) {object.position.set(...pos);base.add(object);return object}
  const home=config.roads[0].at(-1);
  const aqua=0x6bfff2, jade=0x008caa, gilt=0xffde80, pearl=0xfff9cf;
  // Avoid creating and searching several palette arrays for each generated triangle.
  const metals=new Map([[brass,.96],[steel,.96],[alloy,.96],[gold,.96],[gilt,.96],
    [gunmetal,.73],[phosphate,.73],[navy,.73],[black,.32]]);
  const luminous=new Set([aqua,red,grade[2],grade[3],...colors,...accents,...rifleLight]);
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
  // Only the targeted tower gets an extra mesh. Its parent supplies the tower's
  // scale, height and distance culling. A shared sight ring survives upgrades.
  const marker=model("selection",(_p,_b,_o,face)=>{
    const cyan=0x69ffe0;
    for(let i=0;i<96;i++){
      const a=i*Math.PI/48,b=(i+1)*Math.PI/48;
      const r=i%6===0?1.23:1.32;
      face(polar(a,r,.09),polar(a,1.39,.09),polar(b,r,.09),cyan);
      face(polar(b,r,.09),polar(a,1.39,.09),polar(b,1.39,.09),cyan);
    }
    for(let i=0;i<4;i++){
      const a=i*Math.PI/2;
      face(polar(a,1.45,.09),polar(a-.11,1.65,.23),polar(a+.11,1.65,.23),white);
    }
  });
  let focused=null,moving=null;
  function focus(id){
    const tower=id==null?null:pads.get(id);
    if(focused===tower)return;
    marker.removeFromParent();
    focused=tower||null;
    if(focused)focused.root.add(marker);
    poseMoving=true;
  }
  function update(towers) {
    // Tower IDs survive removals and are never indices into the current snapshot.
    const live=new Set();
    for(const [i,k,level,pos] of towers){
      live.add(i);
      const old=pads.get(i),key=k+":"+level+":"+pos.join(",");
      if(old?.key===key)continue;
      if(old?.inRange&&old.level<level)upgradePulse(pos,level,k===SPIKES?.52:2.31);
      old?.root.removeFromParent();
      const root=place(new Group(),pos),pivot=new Group(),far=distant(k,level);
      root.scale.setScalar(config.unit);
      root.visible=i!==moving;
      root.add(far,pivot);
      pivot.position.y=elevation(k);
      pivot.rotation.set(inclination(k),old?.pivot.rotation.y??Math.atan2(pos[0]-home[0],pos[2]-home[2]),0,"YXZ");
      far.rotation.y=pivot.rotation.y;
      pads.set(i,{id:i,root,pivot,far,key,k,level,side:1});
      poseMoving=true;
    }
    for(const [id,tower] of pads)if(!live.has(id)){
      tower.root.removeFromParent();
      pads.delete(id);
      poseMoving=true;
    }
    if(focused)focus(focused.id);
    if(moving!=null&&!pads.has(moving))preview(null);
  }
  function detail(tower,near){
    if(near&&!tower.mesh){
      tower.lower=foundation(tower.k,tower.level);
      tower.root.add(tower.lower);
      tower.mesh=head(tower.k,tower.level);tower.pivot.add(tower.mesh);
      if(tower.k===SPIKES)tower.mesh.scale.y=.068;
    }
    tower.far.visible=!near;
    tower.pivot.visible=near;
    if(tower.lower)tower.lower.visible=near;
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
  const deadZone=ringMesh.clone();
  deadZone.material=rangeMat.clone();
  deadZone.material.color.setHex(0xff924e);
  deadZone.scale.setScalar(9); // Matches the mortar's minimum engagement distance.
  ghost.add(ringMesh,footprint,deadZone);
  ghost.scale.setScalar(config.unit);
  function preview(kind,position,valid,movingId=null){
    const next=kind!=null&&pads.has(movingId)?movingId:null;
    if(next!==moving){
      const old=pads.get(moving);
      if(old)old.root.visible=old.inRange!==false;
      moving=next;
      if(moving!=null)pads.get(moving).root.visible=false;
      poseMoving=true;
    }
    const show=kind!=null&&!!position;
    if(show!==ghost.visible)poseMoving=true;
    ghost.visible=show;
    if(!ghost.visible)return;
    if(ghost.position.x!==position[0]||ghost.position.y!==position[1]||ghost.position.z!==position[2]||
        ghost.userData.kind!==kind||ghost.userData.valid!==valid)poseMoving=true;
    ghost.userData.valid=valid;
    ghost.position.set(...position);
    const level=pads.get(moving)?.level??1;
    if(ghost.userData.kind!==kind||ghost.userData.level!==level){
      ghost.userData.kind=kind;
      ghost.userData.level=level;
      ghost.userData.base?.removeFromParent();
      ghost.userData.head?.removeFromParent();
      const lower=ghost.userData.base=foundation(kind,level),upper=ghost.userData.head=head(kind,level);
      lower.material=upper.material=ghostMat;upper.position.y=elevation(kind);
      upper.rotation.x=inclination(kind);
      if(kind===SPIKES)upper.scale.y=.29;
      ghost.add(lower,upper);
      ringMesh.scale.setScalar(config.towers[kind][1]*(config.towerRange?.[level-1]??1));
      deadZone.visible=kind===MORTAR;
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
    if(!root||k===3||k===4)return;
    pendingReload.set(root,{k,start:performance.now(),duration:Math.max(0,durationMs)});
    poseMoving=true;
  }
  function pose(root,k,visible,level=1,motor) {
    root.userData.bladeLevel=k===3?level:1;
    let state=weapons.get(root);
    if(!visible){if(state)state.mesh.visible=state.gear.visible=false;return}
    const now=performance.now();
    if(state?.k===k&&state.level!==level){
      if(level>state.level)upgradePulse(root.getWorldPosition(tangent).toArray(),level,1.44,.67);
      if(k!==3)state.mesh.geometry=(k===4?grenade(level):gun(k,level)).geometry;
      if(state.drum)state.drum.geometry=barrels(level).geometry;
      state.level=level;
    }
    if(!state || state.k!==k){
      if(state){state.mesh.removeFromParent();releaseArms(state)}
      const anchor=root.getObjectByName("Pear")||root;
      const mesh=k===3?new Group():k===4?grenade(level):gun(k,level);
      const gear=state?.gear||armor();
      if(!gear.parent)anchor.add(gear);
      anchor.add(mesh);
      const scale=state?.scale||root.scale.clone();
      root.scale.copy(scale).multiplyScalar(config.unit*1.12);
      let feed;
      if(k<3||k>=5){
        mesh.scale.setScalar(gunScale);
        feed=magazine(k);
        mesh.add(feed);
      }
      state={mesh,k,level,feed,gear,scale,body:root.getObjectByName("Body"),equip:now,right:arm(root,"R"),left:arm(root,"L"),ready:0};
      if(k===0){state.drum=barrels(level);mesh.add(state.drum)}
      weapons.set(root,state);
    }
    const {mesh,right,left,feed}=state;
    if(motor){
      state.drum.rotation.z=motor.angle(now);
      if(motor.on||motor.speed(now)>0)poseMoving=true;
    }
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
    const ads=local?(window.__defenseADS?.amount??(window.__defenseADS?.active?1:0)):0;
    const age=now-(state.firedAt??-Infinity);
    const firing=motor?.on||age<960 || (local&&(window.__defense.aiming||ads>.01));
    const kick=window.__defenseRecoil.stock(k,age);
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
    const turn=.652-.345*raise-.196*service-.033*ads;
    if(state.body)state.body.rotation.y=-turn;
    mesh.position.set(-.091-.013*raise+.031*ads,.516+.104*raise-.04*draw+.027*service+.048*ads,
      .236-.008*raise-.021*kick+.017*service+.018*ads);
    mesh.rotation.set(.293*rest+.21*draw-raise*pitch-kick*recoil[k]*(1-ads*.52)-service*(servicePitch[k]??.67),
       .345+.051*rest+.193*service-.043*ads,-.143*rest-.118*draw+service*(serviceRoll[k]??.69),"YXZ");
    hold(right,mesh.position);
    palm.set(.059,k===1||k>=5?.047:.018,foreGrip[k]);
    if(k===0||k>=5){
      const pull=smooth((t-.17)/.2)*smooth((.78-t)/.19);
      feed.position.set(.067*pull,-.203*pull,-.04*pull);
      feed.rotation.z=-.33*pull;
      if(k===0)reach.set(.181,.039,.034);
      else reach.set(.028,-.036,.137);
      palm.lerp(reach.add(feed.position),service);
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
  const coarse=matchMedia("(pointer:coarse)").matches;
  let lean=coarse,effectLimit=lean?32:56;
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
  // One segmented sweep and rising chevrons, batched for the whole upgrade.
  function upgradePulse(pos,level,height,radius=1.16){
    if(effects.length>=effectLimit-1)return;
    const sweep=model("promotion"+level,(_p,_b,_o,face)=>{
      const tint=grade[level];
      for(let i=0;i<12;i++){
        const a=i*Math.PI/6;
        const left=polar(a-.21,1,0),right=polar(a+.21,1,0),tip=polar(a,1,.23);
        face(left,right,tip,[tint,tint,white]);
        face(left,right,polar(a,1,-.37),[tint,tint,0x000000]);
        if(level===3)face(polar(a-.12,1,.23),polar(a+.12,1,.23),polar(a,1,.37),[tint,tint,white]);
      }
    });
    sweep.material=bloom;
    add(sweep,pos,[pos[0],pos[1]+height*config.unit,pos[2]],530,0,"upgrade");
    effects.at(-1).radius=radius*config.unit;
  }
  // Each starburst (all sparks, two depths) is a single reusable draw call.
  const contacts=[];
  let hitAt=0;
  function contact(pos,k,time,level=1){
    if(contacts.length>=effectLimit)contacts.shift();
    contacts.push({pos,k,time,level});
  }
  function burst(pos,k,level=1,kind=2){
    if((k<=1||k>=15)&&hitAt>performance.now())contact(pos,k>=15?k+10:k,hitAt,level);
    else impact(pos,k>=15?k+10:k,level,kind);
  }
  function impact(pos,k,level=1,kind=2){
    const blast=k===2||k===5, color=grade[level]||(k>=25?rifleLight[k-25]:colors[k]||colors[2]);
    const reach=(config.effectRange?.[level-1]??1)*config.unit;
    if(k===28){
      const plasma=model("plasma-ring"+level,(_p,_b,_o,_f,ring)=>{
        ring(.14,1,.108,color,.22);ring(.23,.92,.062,white,-.36);
      });
      plasma.material=bloom;add(plasma,pos,pos,300,0,"plasma");
      effects.at(-1).radius=(config.blastRadius?.[8]??3.8)*reach;
    }
    const flash=sprite(blast?blastMat:glowMat);
    flash.scale.setScalar(blast?4:.85);
    add(flash,pos,[pos[0],pos[1]+(blast?.89:.14),pos[2]],blast?284:121,0,blast?"fire":"glint");
    const flakes=model("fragments"+k+"-"+level,(_p,_b,_o,face)=>{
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
      const wave=model("shock"+level,(_p,_b,_o,_f,ring)=>{
        ring(.12,1,.103,grade[level]||0xff7134);ring(.09,.945,.069,0xffdb9c,.03);
        if(level===3)ring(.11,.79,.044,0xff9213,-.083);
      });
      wave.material=bloom;
      add(wave,pos,pos,318,0,"shock");
      effects.at(-1).radius=k===2?(config.blastRadius?.[kind]??8)*reach:5.7;
    }
  }
  // Store each beam along local +Z and stretch it to the actual impact, even on steep slopes.
  // Lightning forks, laser cores and the exhaust layers are batched per connection.
  function beam(a,b,kind,color,size,life){
    const dist=Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2]);
    if(dist<.08)return;
    const ribbon=model("beam"+kind+color,(_p,_b,_o,face)=>{
      const steps=kind==="arc"?11:1;
      let x=0,y=0;
      for(let i=0;i<steps;i++){
        const z=i/steps,t=(i+1)/steps;
        const u=i===steps-1?0:rand()-.5,v=i===steps-1?0:rand()-.5;
        for(const side of [-1,1])for(const axis of [0,1]){
          const r=side*(kind==="arc"?.125:1),dx=axis?r:0,dy=axis?0:r;
          const edge=kind==="arc"?color:0x090506;
          face([x,y,z],[u,v,t],[u+dx,v+dy,t],[color,white,edge]);
          face([x,y,z],[x+dx,y+dy,z],[u+dx,v+dy,t],[color,edge,edge]);
        }
        if(kind==="arc"&&i%3===0)face([x,y,z],[x+.1,y,z],[x-.55,y+.68,t],[white,color,0x16083f]);
        x=u;y=v;
      }
      if(kind==="rail")for(let i=0;i<6;i++){
        const z=i*.16+.06,r=i%2?1:-1;
        face([0,0,z],[0,.1,z],[r*1.6,.64,z-.022],[white,color,0x071423]);
      }
    });
    ribbon.material=bloom;
    ribbon.scale.set(size,size,dist);
    add(ribbon,a,a,life,0,"beam");ribbon.lookAt(...b);
    const e=effects.at(-1);e.radius=size;
    if(kind==="arc")ribbon.rotateZ(rand()*6.28);
  }
  const gasMat=glowMat.clone(),plasmaMat=glowMat.clone();
  gasMat.color.setHex(0x90d644);gasMat.blending=1;gasMat.opacity=.48;
  plasmaMat.color.setHex(0x53ffe7);plasmaMat.opacity=.83;

  function flame(a,b,poison,level){
    const plume=model((poison?"acid-jet":"flame-jet")+level,(_p,_b,_o,face)=>{
      for(let i=0;i<18;i++){
        const s=i*2.4,r=rand()*.8+.16,z=.64+rand()*.36;
        const p=[Math.sin(s)*r,Math.cos(s)*r,z],q=[Math.sin(s+.48)*r,Math.cos(s+.48)*r,z];
        const hot=grade[level]||(poison?0x9fe82e:0xff6c18),edge=poison?0x273308:0x480a03;
        face([0,0,.01],p,q,[hot,edge,edge]);
        face([0,0,.02],q,[p[0]*.49,p[1]*.49,z*.49],[white,edge,hot]);
      }
    });
    const d=Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2]);
    plume.material=bloom;
    plume.scale.set(1,1,d);
    add(plume,a,a,poison?357:259,0,"plume");plume.lookAt(...b);plume.rotateZ(rand()*6.28);
    effects.at(-1).radius=Math.min(poison?2.58:1.69,d*.19)*(1+.12*(level-1));
    if(poison){
      for(let j=0;j<(lean?2:4);j++){
        const gas=sprite(gasMat);
        add(gas,b,[b[0]+Math.cos(j*2.4)*2.1,b[1]+.86+rand(),b[2]+Math.sin(j*2.4)*2.1],860+j*84,0,"mist");
      }
    }else add(sprite(blastMat),a,b,170,0,"flare");
  }

  function missile(a,b,kind,serial,level){
    const mortar=kind===MORTAR,vertical=kind===SAM;
    const round=model("round"+kind+"-"+level,(part,_b,_o,face)=>{
      const d=mortar?.235:.132,z=mortar?.19:.347;
      part(0,0,0,d,z*2,d,mortar?gunmetal:ivory,8,1,true);
      part(0,0,z+.111,d,.229,d,mortar?brass:red,8,.06,true);
      part(0,0,-z,d,.076,d,black,8,1,true);
      if(level>1)part(0,0,-z-.67,d*1.42,1.35,d*1.42,grade[level],6,.035,true);
      for(const v of [-1,1]){
        face([0,0,-z],[0,0,0],[v*.226,0,-z],steel);
        face([0,0,-z],[0,0,0],[0,v*.226,-z],steel);
      }
      if(!mortar){
        part(0,0,-z-.383,d,.77,d,0xff6823,6,.046,true);
        part(0,0,-z-.221,d*.69,.44,d*.69,white,6,.22,true);
      }
    });
    const d=Math.hypot(b[0]-a[0],b[2]-a[2]);
    const arc=Math.min(mortar?12:vertical?6.3:4.2,d*(mortar?.7:.34));
    const time=(mortar?546:vertical?251:235)+serial*49;
    add(round,a,b,time,arc,"shell");
    if(!lean||serial===0){
      const exhaust=sprite(blastMat);exhaust.scale.setScalar(mortar?.59:.81);
      add(exhaust,a,b,time,arc);
    }
    contact(b,serial?kind+3:5,performance.now()+time,level);
  }

  function towerFire(tower,kind,a,end,points){
    const level=tower?.level??1,boost=1+(level-1)*.17;
    const now=performance.now(),c=grade[level]||colors[kind+3];
    const start=[a[0],a[1]+elevation(kind)*config.unit,a[2]];
    const heading=Math.atan2(end[0]-a[0],end[2]-a[2]);
    const dy=end[1]-start[1],range=Math.hypot(end[0]-a[0],end[2]-a[2]);
    const fixed=upright(kind),angle=inclination(kind);
    if(tower){
      const tilt=angle||(fixed?0:-Math.atan2(dy,range));
      if(!fixed||kind===PULSE){
        tower.pivot.rotation.set(tilt,heading,0,"YXZ");
        tower.far.rotation.y=heading;
      }
      tower.heading=heading;
      tower.duration=kind===PULSE?623:kind===SPIKES?439:kind===HEAVY?314:157;
      if(!fixed||kind===SPIKES||kind===PULSE)tower.kick=now+tower.duration;
    }
    // Individual apertures are anchored in the actual pivot even when distant geometry is active.
    function socket(x,y,z){
      if(tower)tower.pivot.localToWorld(tangent.set(x,y,z)).toArray(start);
    }
    const targets=[end];
    if(Array.isArray(points)){
      for(const p of points){
        if(!Array.isArray(p)||p.length<3)continue;
        if(Math.hypot(p[0]-end[0],p[2]-end[2])>.11)targets.push([p[0],p[1]+.68*config.unit,p[2]]);
        if(targets.length===(lean?3:6))break;
      }
    }
    switch(kind){
      case SAM:
        if(tower)tower.side*=-1;
        socket((tower?.side||1)*.528,.255,.981);
        missile(start,end,kind,0,level);break;
      case RAIL:
        socket(0,.025,2.068);
        beam(start,end,"rail",c,.215*boost,205);impact(end,kind+3,level);break;
      case FLAME:
        socket(0,0,1.186);
        flame(start,end,false,level);break;
      case ARC:
        socket(0,1.34,0);
        for(let i=0;i<targets.length;i++){
          beam(i?targets[i-1]:start,targets[i],"arc",c,.601*boost,192);
          if(i<2)impact(targets[i],kind+3,level);
        }
        break;
      case MORTAR:
        socket(0,0,1.292);
        missile(start,end,kind,0,level);break;
      case GATLING:{
        const clock=now*.037;
        socket(.184*Math.cos(clock),.184*Math.sin(clock),1.452);
        const tracer=model("gatling"+level,part=>{
          part(0,0,-.293,.051*boost,.599,.051*boost,grade[level]||gold,5,.21,true);
          part(0,0,.03,.037,.153,.037,white,6,1,true);
        });
        tracer.material=bloom;tracer.scale.z=Math.min(5,range*.4);
        add(tracer,start,end,83);tracer.lookAt(...end);
        if(!lean)contact(end,kind+3,now+83,level);
        break;
      }
      case LASER:
        socket(0,.244,.652);
        for(const p of targets)beam(start,p,"ray",c,.119*boost,146);
        impact(end,kind+3,level);break;
      case PULSE:{
        const pulse=model("jammer"+level,(_p,_b,_o,face,ring)=>{
          ring(0,1,.204,c,.09);ring(.089,.928,.089,white);
          for(let i=0;i<12;i++){
            const v=i*Math.PI/6;
            face(polar(v,.987,.08),polar(v+.045,.987,.08),polar(v+.022,.821,.73),c);
          }
        });
        pulse.material=bloom;
        add(pulse,a,a,614,0,"pulse");
        effects.at(-1).radius=config.towers[PULSE][1]*config.unit*(config.towerRange?.[level-1]??1);
        break;
      }
      case GAS:
        socket(0,.949,0);
        flame(start,end,true,level);break;
      case HEAVY:{
        socket(0,.028,2.207);
        const dart=model("sabot",part=>{
          part(0,0,0,.134,.449,.134,alloy,8,.028,true);
          part(0,0,-.468,.159,.519,.159,colors[15],8,.56,true);
        });
        add(dart,start,end,146,0,"shell");
        beam(start,end,"ray",c,.057*boost,154);contact(end,5,now+146,level);
        break;
      }
      case SALVO:
        for(let j=0;j<Math.min(4,targets.length);j++){
          socket(j%2?.405:-.405,j<2?.341:.143,.603);
          missile(start,targets[j],kind,j,level);
        }
        break;
      case SPIKES:{
        const strike=model("pierce"+level,(_p,_b,_o,face)=>{
          for(let i=0;i<16;i++){
            const s=i*2.4,r=rand()*.85;
            face(polar(s,r,0),polar(s+.25,r,.12),polar(s,.2+r,.9+rand()),[c,white,0x55320b]);
          }
        });
        strike.material=bloom;add(strike,a,a,286,0,"pierce");
        break;
      }
    }
    if(!fixed&&kind!==FLAME&&kind!==LASER){
      const flash=sprite(blastMat);
      add(flash,start,start,79,0,"glint");
    }
  }
  function kick(root,k,now){
    const weapon=weapons.get(root);
    if(!weapon||weapon.k!==k)return;
    weapon.firedAt=now;
    weapon.ready=Math.max(.81,weapon.ready);
  }
  let eye;
  function view(renderer,camera,root){
    const state=weapons.get(root);
    if(!state)return;
    eye??=window.createDefenseView(kit,{model,gun,grenade,foreGrip,recoil,muzzles});
    eye.render(renderer,camera,state,root);
  }
  function shot(id,k,a,b,root,points){
    const weapon=weapons.get(root),tower=id<0?pads.get(-id-1):null;
    const start=[a[0],a[1]+(id<0?1.37:.85)*config.unit,a[2]],end=id<0?[b[0],b[1]+.68*config.unit,b[2]]:b;
    if(id<0&&k>=6)return towerFire(tower,k-3,a,end,points);
    if(tower){
      const dx=end[0]-start[0],dz=end[2]-start[2];
      tower.pivot.rotation.set(k===4?0:-Math.atan2(end[1]-start[1],Math.hypot(dx,dz)),Math.atan2(dx,dz),0,"YXZ");
      tower.side*=-1;
      tower.pivot.localToWorld(tangent.set(k===3?tower.side*.532:0,k===5?.073:0,k===3?1.41:1.24)).toArray(start);
      tower.far.rotation.y=tower.pivot.rotation.y;
      tower.kick=performance.now()+187;
    }
    if(k===4)return;
    const slot=k>=15?k-10:k===6?4:k;
    const level=id<0?tower?.level??1:window.__defense.level(id,slot);
    const boost=1+.18*(level-1);
    if(weapon&&weapon.k===slot){
      if(k===6)weapon.toss=performance.now();
      else if(id!==window.__defense.self)kick(root,slot,performance.now());
      if(weapon.mesh.visible)weapon.mesh.localToWorld(k===6?tangent.set(0,0,0):
        tangent.set(0,k===1?.14:.115,muzzles[slot])).toArray(start);
    }
    const first=id===window.__defense.self&&window.__campusWorld.firstPerson;
    if(first)eye?.origin(start,slot);
    const dx=end[0]-start[0],dy=end[1]-start[1],dz=end[2]-start[2];
    const dist=Math.hypot(dx,dy,dz),theta=Math.atan2(dx,dz);
    if(k===19){
      beam(start,end,"rail",grade[level]||rifleLight[4],.148*boost,202);
      hitAt=performance.now()+44;
      return;
    }
    if(k===18){
      const bolt=sprite(plasmaMat),time=Math.min(238,90+dist*1.92);
      bolt.scale.setScalar(1.44*boost);
      add(bolt,start,end,time);
      const core=model("plasma"+level,part=>{
        part(0,0,0,.177,.378,.177,white,6,.13,true);
        part(0,0,-.628,.226,1.267,.226,grade[level]||rifleLight[3],7,.14,true);
      });
      core.material=bloom;
      add(core,start,end,time);core.lookAt(...end);
      hitAt=performance.now()+time;
      return;
    }
    if(k!==6&&!first){
      const fire=model("jet"+level,(_p,_b,_o,face)=>{
        for(let i=0;i<9;i++){
          const a=i*Math.PI*2/9,x=Math.cos(a),y=Math.sin(a);
          face([-.074*y,.074*x,0],[.074*y,-.074*x,0],[.107*x,.107*y,.32+.56*rand()],[white,white,grade[level]||0xff7817]);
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
      const round=k===6?grenade(level):model("canister"+level,part=>{
        part(0,0,0,.176,.301,.176,gunmetal,10,1,true);
        part(0,0,.16,.177,.13,.177,brass,10,.44,true);
        part(0,0,-.104,.183,.039,.183,grade[level]||colors[2],10,1,true);
        part(0,0,-.202,.096,.171,.096,white,8,.64,true);
      });
      if(k===6)round.scale.setScalar(config.unit*1.5);
      const duration=k===2?400:k===6?850:186;
      const arc=Math.min(dist*.24,k===6?6.5:k===2?3.25:1.18);
      add(round,start,end,duration,arc,k===6?"lob":"shell");
      // Tower shots settle immediately on the server; the local shell still has travel time.
      if(k===5)contact(end,5,performance.now()+duration,level);
      const flare=sprite(k===6?glowMat:blastMat);
      flare.scale.setScalar((k===6?.55:1.14)*boost);
      add(flare,start,end,duration,arc);
      return;
    }
    const pellets=k===1?(lean?5:8):1,flight=k===16?68:Math.min(132,69+dist*.72);
    if(k===16)beam(start,end,"ray",grade[level]||rifleLight[1],.023*boost,142);
    hitAt=performance.now()+flight;
    if(k===3)contact(end,3,hitAt,level);
    for(let i=0;i<pellets;i++){
      const target=end.slice();
      if(i){
        const spread=dist*(.05+.048*rand()),angle=i*2.4;
        target[0]+=Math.sin(angle)*Math.cos(theta)*spread;
        target[2]-=Math.sin(angle)*Math.sin(theta)*spread;
        target[1]+=spread*Math.cos(angle);
      }
      const streak=model("tracer"+k+"-"+level,(part,_b,_o,face)=>{
        const color=grade[level]||(k>=15?rifleLight[k-15]:colors[k]),w=(k===1||k===17?.021:k===16?.043:.036)*boost;
        // Split luminous wake stays in the tracer mesh, including on shotgun pellets.
        if(level>1)for(const sign of [-1,1]){
          face([0,0,.02],[sign*w*2.6,w,-.15],[sign*w*3,-.5*w,level===3?-.93:-.57],[white,color,0x010406]);
        }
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
      streak.scale.z=Math.min(k===1||k===17?3.6:k===16?13:6,dist*.26);
      add(streak,start,target,flight,0,"streak");
      streak.lookAt(...target);
    }
  }
  function freeze(pos,id){
    const level=pads.get(-id-1)?.level??1;
    const wave=model("frost"+level,(_p,_b,_o,_f,ring)=>{
      ring(.16,1,.075,grade[level]||0x95ffff);ring(.2,.94,.032,white);
    });
    wave.material=bloom;
    add(wave,pos,pos,530,0,"frost");
    effects.at(-1).radius=config.towers[1][1]*config.unit*(config.towerRange?.[level-1]??1);
  }
  // All drops share two meshes' geometry, including the inlaid lock and beacon.
  const crates=new Map();
  function syncCrates(rows){
    for(const [id,box] of crates)if(!rows.some(r=>r[0]===id)){
      box.root.removeFromParent();crates.delete(id);
    }
    for(const [id,pos] of rows){
      if(crates.has(id))continue;
      const root=place(model("crate",(part,box)=>{
        box(0,.46,0,1.52,.8,1.05,phosphate,.12);
        box(0,.87,0,1.59,.34,1.12,0xe69529,.09);
        box(0,.68,0,1.55,.046,1.09,grade[3]);
        box(0,1.04,0,.56,.034,.44,black);
        box(0,1.064,0,.34,.019,.08,gilt);
        box(0,1.064,0,.08,.019,.34,gilt);
        for(const side of [-1,1]){
          box(side*.56,.56,0,.16,1.05,1.17,gunmetal,.05);
          box(side*.56,.98,0,.085,.22,1.19,steel);
          box(side*.775,.4,0,.09,.33,.48,black);
          box(side*.821,.44,0,.04,.069,.34,aqua);
          box(0,.65,side*.56,.32,.35,.13,black);
          box(0,.65,side*.64,.17,.17,.045,grade[3]);
          box(0,.31,side*.525,.77,.17,.027,black);
          for(let j=-3;j<=3;j++)box(j*.097,.31,side*.55,.032,.126,.025,gunmetal);
          for(const sign of [-1,1]){
            box(side*.56,.13,sign*.45,.27,.26,.36,black);
            box(side*.56,.44,sign*.594,.12,.19,.05,brass);
            part(side*.56,.44,sign*.63,.056,.015,.056,steel,6,1,true);
            box(side*.319,.89,sign*.56,.24,.068,.025,phosphate);
            box(side*.319,.891,sign*.58,.18,.028,.018,grade[3]);
          }
        }
      }),pos);
      const mark=model("dropSignal",(_p,_b,_o,face,ring)=>{
        ring(.025,1.13,.052,grade[3],0,32);
        for(let i=0;i<4;i++){
          const a=i*Math.PI/2,b=a+Math.PI/2;
          const l=polar(a,.22,1.69),r=polar(b,.22,1.69);
          face(l,r,[0,2.02,0],[0xa54509,0x8e5007,gilt]);
          face(l,r,[0,1.34,0],[0x803007,0x56240a,grade[3]]);
          face(polar(a,.09,1.94),polar(b,.09,1.94),[0,6,0],[0x642709,0x642709,0x000000]);
        }
      });
      mark.material=bloom;root.add(mark);
      root.rotation.y=.28;root.scale.setScalar(config.unit);
      crates.set(id,{root,mark,start:performance.now(),pos});
    }
  }
  function special(kind,p){
    if(kind==="open"||kind==="repair"){
      upgradePulse(p,kind==="open"?3:2,kind==="open"?1.5:4,kind==="open"?1:2.2);
    }else if(kind==="orbital"){
      beam([p[0],p[1]+55,p[2]],p,"rail",grade[3],1.3,490);
      impact(p,2,3);
      const shock=model("orbitalShock",(_p,_b,_o,_f,ring)=>ring(.15,1,.18,gold));
      shock.material=bloom;add(shock,p,p,510,0,"shock");effects.at(-1).radius=9*config.unit;
    }else if(kind==="frost")freeze(p,0);
  }
  let nextGlow=0,poseMoving=false;
  function frame(now,player,hp){
    const reduced=coarse||!!document.body?.classList.contains("siege-low");
    if(lean!==reduced){
      lean=reduced;effectLimit=lean?32:56;
      while(effects.length>effectLimit)recycle(effects.shift());
      if(contacts.length>effectLimit)contacts.splice(0,contacts.length-effectLimit);
    }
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
    let beacon=false;
    for(const {root,mark,start,pos} of crates.values()){
      root.visible=(pos[0]-player[0])**2+(pos[2]-player[2])**2<90**2;
      if(!root.visible)continue;
      const t=Math.min(1,(now-start)/650);
      root.position.y=pos[1]+7*(1-t*t);
      mark.rotation.y=now*.002;
      beacon=true;
    }
    for(const tower of pads.values()){
      const p=tower.root.position;
      const d2=(player[0]-p.x)**2+(player[2]-p.z)**2;
      tower.inRange=d2<(lean?95:115)**2;
      tower.root.visible=tower.inRange&&tower.id!==moving;
      if(!tower.root.visible)continue;
      detail(tower,d2<((lean?25:39)+(tower.far.visible?0:4))**2);
      if(tower.kick){
        const t=Math.max(0,(tower.kick-now)/(tower.duration||187));
        if(tower.k===SPIKES){
          if(tower.mesh)tower.mesh.scale.y=.068+.932*smooth((1-t)*7)*smooth(t*2);
        }else if(tower.k===PULSE){
          tower.pivot.rotation.y=tower.heading+Math.PI*2*smooth(1-t);
        }else if(tower.mesh)tower.mesh.position.z=-.118*Math.sin(Math.PI*t*t);
        if(!t)tower.kick=0;
        poseMoving=true;
      }
    }
    for(let i=contacts.length-1;i>=0;i--){
      const hit=contacts[i];
      if(now>=hit.time){
        if(now-hit.time<250)impact(hit.pos,hit.k,hit.level);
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
        case "upgrade":{
          const radius=e.radius*(.62+.38*smooth(t*4));
          m.rotation.y=ease*.58;
          m.scale.set(radius,Math.sin(Math.PI*t),radius);break;
        }
        case "beam":m.scale.x=m.scale.y=e.radius*(1-t*t);break;
        case "plume":m.scale.x=m.scale.y=e.radius*(1-t*t);break;
        case "mist":m.scale.setScalar(.4+Math.sin(Math.PI*t)*5.4);break;
        case "flare":m.scale.setScalar(1.6+t*2.7);break;
        case "pierce":m.scale.y=.16+Math.sin(Math.PI*t)*1.33;break;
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
        case "pulse":case "plasma":case "shock":case "frost":{
          const r=.39+ease*(e.radius-.39);
          m.scale.set(r,1-t,r);break;
        }
      }
    }
    if(((visible||beacon)&&now>=nextGlow)||animate||poseMoving){
      poseMoving=false;
      nextGlow=now+33;
      window.__campusRequestRender?.();
    }
    for(const [root,w] of weapons)if(!root.parent||(root.parent!==scene&&!root.parent.parent)){
      root.scale.copy(w.scale);releaseArms(w);w.mesh.removeFromParent();w.gear.removeFromParent();weapons.delete(root);
    }
  }
  function dispose(){
    eye?.dispose();
    base.removeFromParent();
    for(const [root,w] of weapons){root.scale.copy(w.scale);releaseArms(w);w.mesh.removeFromParent();w.gear.removeFromParent()}
    for(const g of models.values())g.dispose();
    gasMat.dispose();plasmaMat.dispose();
    ghostMat.dispose();rangeMat.dispose();deadZone.material.dispose();bloom.dispose();
    creatures.dispose();
    finish.dispose();grain.dispose();material.dispose();blastMat.dispose();glowTex.dispose();glowMat.dispose();
  }
  return {pose,view,update,preview,focus,reload,frame,burst,shot,kick,dispose,monster,freeze,syncCrates,special};
};
