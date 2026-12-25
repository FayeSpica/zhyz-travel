// One indexed draw per creature. Joint attributes drive the gait, even on the far mesh.
window.createDefenseCreatures=function(kit,config,grain){
  "use strict";
  const {Vector3,Mesh,Group,Shader,BufferGeo,F32,DoubleSide}=kit;
  const geometry=new Map(),motion=new Vector3();
  const surface=new Shader({
    side:DoubleSide,uniforms:{grain:{value:grain},motion:{value:motion}},
    vertexShader:`
      attribute vec4 coat;
      attribute vec3 joint,bend;
      uniform vec3 motion;
      varying vec3 n,p,v;
      varying vec4 tint;
      mat2 turn(float a){float s=sin(a),c=cos(a);return mat2(c,s,-s,c);}
      void main(){
        vec3 q=position-joint, N=normal;
        mat2 stride=turn(bend.x*motion.x), wing=turn(bend.y*motion.y);
        q.yz=stride*q.yz; N.yz=stride*N.yz;
        q.xy=wing*q.xy; N.xy=wing*N.xy;
        q.y+=bend.z*(1.-abs(motion.x));
        vec4 eye=modelViewMatrix*vec4(q+joint,1.);
        n=normalMatrix*N; v=-eye.xyz; p=position; tint=coat;
        gl_Position=projectionMatrix*eye;
      }`,
    fragmentShader:`
      uniform sampler2D grain;
      uniform vec3 motion;
      varying vec3 n,p,v;
      varying vec4 tint;
      void main(){
        // Keep the sight line clear when a pack passes through the chase camera.
        if(v.z<.68)discard;
        vec3 V=normalize(v),N=normalize(n);
        if(dot(N,V)<0.) N=-N;
        vec3 L=normalize(vec3(-.52,.77,.47)),H=normalize(L+V);
        float rim=pow(1.-clamp(dot(N,V),0.,1.),3.);
        float light=max(0.,dot(L,N)), gloss=max(0.,dot(H,N));
        vec2 uv=vec2(p.x+.37*p.z,p.y-.54*p.z);
        vec3 tooth=texture2D(grain,uv*vec2(.84,1.25)).rgb-.5;
        // Fine grooves in the shell fade as a creature moves away.
        float detail=1.-smoothstep(6.,26.,v.z);
        float ridges=.5+.5*cos((p.z+p.y*.55+abs(p.x)*.31+tooth.g*.008)*88.);
        float flecks=tooth.g+tooth.r*.44;
        float polish=detail*(.31*pow(ridges,5.)+.18*flecks);
        float shell=clamp(tint.w,0.,1.);
        vec3 lit=tint.rgb*(.26+light*.97+N.y*.18)*(1.+polish+.14*flecks);
        vec3 edge=vec3(.34,.65,.94)*smoothstep(-.1,.94,N.x+.36*N.y);
        lit+=edge*(.074*shell+.42*rim)+vec3(.087,.15,.22)*rim;
        lit+=vec3(.19,.24,.31)*smoothstep(.74,.87,N.y)*shell*(.52+polish);
        lit+=vec3(.36,.57,.62)*shell*pow(rim,2.)*(.27+polish);
        lit+=vec3(.97,.89,.82)*pow(gloss,12.+shell*45.)*(.056+.57*shell+polish*.29);
        lit+=vec3(.97,.45,.26)*pow(max(0.,dot(N,normalize(vec3(-1.,.1,.14)))),8.)*.20;
        if(tint.w>1.5)lit=tint.rgb*(2.25+motion.y*.25)+vec3(.12)*pow(gloss,8.);
        if(motion.z<0.)lit=lit*vec3(.35,.76,1.)+vec3(.06,.32,.6);
        else lit+=motion.z*vec3(.65,.14,.06);
        gl_FragColor=vec4(lit,1.);
        #include <colorspace_fragment>
      }`
  });
  const black=0x101522,pitch=0x080914,bone=0xead8b2,sinew=0x792c3d,marrow=0xa07569;
  const palettes={
    stalker:[0x21385a,0x506786,0xff4130], leaper:[0x403359,0x926aa1,0xebff42],
    brood:[0x532038,0xb74049,0xff7d17], bastion:[0x323449,0xb68b57,0xff5822],
    hound:[0x24283d,0x734560,0xff284b], mantis:[0x133d42,0x479783,0x9bff36],
    manta:[0x222f60,0x4978bb,0x31ebff], scout:[0x234157,0x79aeae,0x49ffcb],
    herald:[0x632c55,0xab5782,0xff37a8], oracle:[0x392557,0xb385cd,0xc459ff],
    infected:[0x384743,0x95a297,0xff4225], sprinter:[0x672739,0xb96242,0xffbb32],
    brute:[0x354456,0x89929b,0xff4a1f]
  };
  const signs=[-1,1];
  function sculpt(type,far){
    const key=type+(far?"-far":"");
    if(geometry.has(key))return geometry.get(key);
    const [shell,plate,fire]=palettes[type];
    const points=[],coats=[],joints=[],bends=[],indices=[];
    const zero=[0,0,0],linear=Array.from({length:256},(_,i)=>(i/255)**2.2);
    let pivot=zero,bend=zero;
    function move(center=zero,x=0,z=0,lift=0){pivot=center;bend=[x,z,lift]}
    const dir=new Vector3(),u=new Vector3(),v=new Vector3();
    // Sections are [x,y,z,radius,optional second radius]. +Z faces the player.
    // A fixed transverse axis keeps the section from twisting at sharp elbows.
    function spine(c,path,n=8,axis){
      if(far)n=Math.min(4,n);
      const start=points.length/3,last=path.length-1;
      if(!axis){
        const d=zero.map((_,i)=>Math.abs(path[last][i]-path[0][i]));
        axis=d[0]<=d[1]&&d[0]<=d[2]?"x":d[1]<=d[2]?"y":"z";
      }
      const coat=c===fire?2:c===bone||c===marrow||c===sinew?.14:.8;
      for(let i=0;i<=last;i++){
        const [x,y,z,r,h=r]=path[i],a=path[Math.max(0,i-1)],b=path[Math.min(last,i+1)];
        dir.set(b[0]-a[0],b[1]-a[1],b[2]-a[2]).normalize();
        u.set(0,0,0);u[axis]=1;
        if(Math.abs(u.dot(dir))>.999)u.set(axis==="x"?0:1,axis==="x"?1:0,0);
        v.crossVectors(dir,u).normalize();u.crossVectors(v,dir);
        const shade=i===0?.49:i===last?1.15:.93;
        for(let j=0;j<n;j++){
          const angle=j*2*Math.PI/n,A=Math.cos(angle)*Math.max(.001,r),B=Math.sin(angle)*Math.max(.001,h);
          points.push(x+u.x*A+v.x*B,y+u.y*A+v.y*B,z+u.z*A+v.z*B);
          joints.push(...pivot);bends.push(...bend);
          coats.push(linear[c>>16]*shade,linear[(c>>8)&255]*shade,linear[c&255]*shade,coat);
          if(i){
            const m=start+i*n+j,k=start+i*n+(j+1)%n;
            indices.push(m-n,k-n,m,m,k-n,k);
          }
        }
      }
      const end=start+last*n;
      for(let j=1;j<n-1;j++)indices.push(start,start+j+1,start+j,end,end+j,end+j+1);
    }
    function pod(c,x,y,z,w,h,d,n=10){
      const path=[],bands=far?3:n>9?6:4;
      for(let i=0;i<=bands;i++){
        const a=i*Math.PI/bands;
        path.push([x,y,z-d*Math.cos(a),w*Math.sin(a),h*Math.sin(a)]);
      }
      spine(c,path,n,"x");
    }
    function spike(c,a,b,r,curve=0){
      spine(c,[[...a,r],[(a[0]+b[0])*.5,(a[1]+b[1])*.5+curve,(a[2]+b[2])*.5,r*.62],[...b,0]],6);
    }
    function strand(c,r,...path){spine(c,path.map(p=>[...p,r]),5)}
    function eye(s,x,y,z,size=1){
      const a=x*s;
      if(!far)pod(pitch,a,y,z,.117*size,.079*size,.043*size,8);
      spine(fire,[[a-s*.072*size,y-.021*size,z+.038*size,.009*size],
        [a,y,z+.045*size,.038*size],[a+s*.097*size,y+.055*size,z+.025*size,.003]],7);
    }
    function jaw(s,x,y,z,r=1){
      spine(bone,[[s*x,y,z,.056*r],[s*(x+.045*r),y-.071*r,z+.10*r,.04*r],
        [s*(x-.056*r),y-.215*r,z+.167*r,0]],7);
      if(!far)for(let i=1;i<4;i++){
        const a=s*(x-i*.032*r);
        spike(bone,[a,y,z+.049*r],[a*.9,y-(.068+(i%2)*.041)*r,z+.08*r],.018*r);
      }
    }
    const lord=type==="brood",rhino=type==="bastion",leap=type==="leaper";
    const dog=type==="hound",blade=type==="mantis",ray=type==="manta";
    const king=type==="oracle",heavy=type==="brute",fast=type==="sprinter";
    if(lord||rhino||leap||type==="stalker"){
      const w=rhino?.56:lord?.49:.38;
      pod(black,0,.555,-.09,w,.32,.69);
      pod(shell,0,.565,.389,w*.81,.261,.353);
      for(let i=0;i<(far?3:5);i++){
        const z=.22-i*(far?.32:.2),h=.77+.105*Math.cos(i*.83),r=w*(1.05-i*.074);
        spine(i%2?plate:shell,[[0,h-.13,z+.085,r*.69,.09],[0,h-.074,z,r,.19],
          [0,h-.058,z-.135,r*.96,.165],[0,h+.035,z-.245,r*.68,.038]],10,"x");
        if(!far)strand(fire,.013,[-r*.71,h+.057,z-.083],[0,h+.124,z-.054],[r*.71,h+.057,z-.083]);
      }
      if(rhino){
        for(let i=0;i<3;i++){
          const z=.17-i*.31;
          spine(black,[[0,.766,z+.083,.486,.115],[0,.862,z,.512,.17],[0,.715,z-.168,.457,.073]],9,"x");
          spike(plate,[0,.955,z],[0,1.155-i*.047,z-.194],.111);
        }
        spine(bone,[[0,.61,.56,.181],[0,.68,.811,.121],[0,.87,.999,.079],[0,1.17,1.08,0]],9);
        spike(plate,[0,.8,.34],[0,1.23,.56],.135);
      }
      for(const s of signs){
        eye(s,w*.38,.617,.693,1.06);
        if(!far){
          spine(shell,[[s*.026,.667,.726,.03],[s*.167,.759,.654,.084],[s*.337,.693,.458,.137]]);
          spike(bone,[s*.275,.56,.549],[s*.319,.329,.773],.047,.034);
        }
        if(!far)for(let i=0;i<2;i++)pod(fire,s*(w*.58+i*.05),.68+i*.035,.616-i*.044,.033,.036,.042,7);
        jaw(s,.149,.504,.674);
        if(rhino){
          spine(plate,[[s*.26,.59,.71,.058],[s*.38,.704,.454,.214],
            [s*.506,.83,.27,.221],[s*.698,1.139,.097,.011]]);
          spike(bone,[s*.3,.466,.53],[s*.49,.687,.88],.102,-.074);
        }
        if(lord)for(let j=0;j<4;j++){
          const z=.28-j*.234,x=.4+.09*j,y=1.63-.122*j;
          spine(j%2?plate:shell,[[s*.25,.71,z,.196],[s*x,1,z-.09,.17],
            [s*(x+.19),y-.194,z-.21,.117],[s*(x+.13),y,z-.24,0]],8);
          spike(bone,[s*(x+.151),y-.26,z-.175],[s*(x+.13),y+.056,z-.24],.066);
          if(!far){
            spike(bone,[s*(x+.085),1.101,z-.145],[s*(x+.322),1.262,z-.233],.069);
            pod(fire,s*(x+.033),1.036,z+.058,.052,.062,.044,7);
          }
          if(!far)strand(fire,.022,[s*.29,.81,z+.11],[s*x,1.04,z+.069],[s*(x+.17),y-.151,z-.115]);
          pod(fire,s*(w-.04),.653,.097-j*.18,.073,.10,.077,8);
        }
        if(leap)spike(plate,[s*.21,.76,-.2],[s*.59,1.37,-.83],.117,.11);
        for(let j=-1;j<=1;j++){
          const z=j*.394,X=rhino?.78:.81,big=leap&&j===-1,H=big?1.16:rhino?.648:.851;
          const foot=s*(X+(j===0?.14:.018));
          move([s*.24,.54,z],s*(j===0?-.21:.21),s*.045,.061);
          spine(shell,[[s*.21,.54,z,.086],[s*.47,H-.12,z*1.21,big?.209:.12],[s*X,H,z*1.46,.066]]);
          spine(plate,[[s*X,H,z*1.46,.076],[foot,H-.18,z*1.54,rhino?.122:.083],[foot,.209,z*1.83,.039]]);
          spike(bone,[foot,.26,z*1.79],[foot-s*.055,.016,z*1.96],.049);
          if(rhino){
            spine(shell,[[foot,H,z*1.46,.091],[foot,H-.133,z*1.54,.174],[foot,.134,z*1.82,.109]],
              8,"x");
            pod(plate,foot,.105,z*1.82,.157,.115,.151,8);
            if(!far)for(let k=-1;k<=1;k++)spike(bone,[foot+s*.065,.117,z*1.82+k*.071],
              [foot+s*.206,.02,z*1.82+k*.092],.045);
          }
          if(!far){
            pod(black,s*X,H,z*1.46,.106,.105,.103,8);
            pod(fire,s*(X+.024),H+.049,z*1.46+.067,.056,.058,.049,7);
            if(lord){
              spike(bone,[s*X,H-.086,z*1.47],[s*(X+.207),H+.239,z*1.61],.08);
              strand(fire,.017,[foot+s*.061,H-.115,z*1.54+.077],[foot+s*.059,.36,z*1.79+.047]);
            }
          }
          move();
        }
      }
      if(lord)pod(fire,0,.801,.613,.085,.114,.06);
      if(!rhino&&!lord&&!leap){
        spine(shell,[[0,.46,-.49,.17],[0,.81,-.907,.12],[0,1.22,-.84,.078],[0,1.32,-.54,.05]]);
        spike(fire,[0,1.32,-.54],[0,1.124,-.276],.084,.055);
      }
    }else if(dog){
      // Forward-weighted gait, ridged neck, narrow waist, folded rear hocks.
      spine(shell,[[0,.637,-.666,.108],[0,.647,-.44,.221],[0,.585,-.167,.148],
        [0,.668,.242,.287],[0,.788,.452,.209],[0,.748,.591,.094]],10);
      spine(black,[[0,.79,.31,.19],[0,.85,.536,.227],[0,.759,.718,.144],[0,.707,.957,.106]]);
      pod(sinew,0,.584,.792,.118,.072,.186);
      for(let i=0;i<6;i++){
        const z=.375-i*.178,h=.952-i*.047;
        spike(i%2?plate:bone,[0,h-.088,z],[0,h+.299-i*.021,z-.29],.077);
      }
      spine(plate,[[0,.661,-.56,.078],[0,.756,-.94,.05],[0,.99,-1.212,.03],[0,.9,-1.436,0]]);
      for(const s of signs){
        spike(plate,[s*.118,.896,.528],[s*.309,1.14,.254],.114);
        eye(s,.129,.812,.753,.82);
        if(!far){
          pod(shell,s*.226,.633,.261,.111,.213,.219,9);
          spike(plate,[s*.182,.818,.414],[s*.386,1.064,.017],.125,.078);
          spike(shell,[s*.146,.853,.701],[s*.298,.946,.346],.076);
          for(let i=0;i<3;i++)strand(fire,.012,[s*.32,.672,.221-i*.064],[s*.268,.535,.187-i*.064]);
        }
        jaw(s,.104,.686,.858,.76);
        for(let j=0;j<4;j++)spike(j%2?plate:fire,[s*(.253-.033*j),.722,.212-.122*j],
          [s*(.19-.016*j),.443,.056-.113*j],.041);
        for(const f of signs){
          const a=s*.178,z=f*.39;
          move([a,.628,z],s*f*.52,0,.068);
          spine(plate,[[a,.731,z,.117],[s*.244,.53,z,.129],[s*.239,.369,z+f*.08,.071]]);
          spine(black,[[s*.239,.4,z+f*.08,.086],[s*.22,.234,z-.094,.063],
            [a,.112,z+.015,.044],[a,.057,z+.07,.08]]);
          for(let i=-1;i<=1;i++)spike(bone,[a+i*.04,.06,z+.072],[a+i*.05,.023,z+.203],.029);
          move();
        }
      }
    }else if(blade){
      // Scythe arms fold back toward the chest, with ivory cutting edges.
      spine(shell,[[0,.57,-.509,.085],[0,.779,-.25,.197],[0,1.017,-.028,.116],
        [0,1.356,.044,.227],[0,1.565,.182,.088]],9);
      pod(black,0,1.564,.227,.24,.158,.168);
      for(const s of signs){
        eye(s,.128,1.581,.354,1.12);
        jaw(s,.09,1.48,.321,.73);
        spike(plate,[s*.109,1.62,.217],[s*.286,2.021,-.18],.072,.075);
        spike(plate,[s*.141,1.328,-.023],[s*.668,.867,-.782],.127,.227);
        for(let i=0;i<4;i++)strand(i===0?fire:plate,.027,[s*.013,1.267-i*.103,.237-i*.04],
          [s*(.189-.014*i),1.335-i*.102,.099-i*.04],[s*.158,1.362-i*.095,-.101-i*.041]);
        move([s*.13,.76,-.19],s*.39,0,.058);
        spine(plate,[[s*.061,.751,-.106,.078],[s*.339,.912,-.38,.104],[s*.441,.619,-.449,.049],
          [s*.281,.296,-.285,.076],[s*.325,.027,.061,.018]]);
        spike(bone,[s*.325,.051,.046],[s*.297,.021,.283],.044);
        move([s*.218,1.319,.109],s*.25,s*.09);
        spine(shell,[[s*.111,1.318,.049,.099],[s*.492,1.072,.02,.092],[s*.649,1.302,.182,.082],
          [s*.686,1.723,.393,.106],[s*.6,1.888,.49,.034]]);
        spine(plate,[[s*.68,1.874,.41,.048],[s*.596,1.548,.551,.122],[s*.428,1.104,.642,.11],
          [s*.271,.674,.679,.061],[s*.233,.48,.593,0]],8,"z");
        if(!far){
          pod(shell,s*.631,1.73,.433,.101,.142,.123,9);
          pod(fire,s*.652,1.74,.545,.039,.056,.021,7);
          for(let i=0;i<4;i++)spike(plate,[s*.411,1.223,.103],[s*(.698+i*.043),1.329+i*.103,-.042],.047);
        }
        spine(fire,[[s*.667,1.813,.47,.015],[s*.668,1.511,.613,.028],
          [s*.482,1.062,.705,.026],[s*.306,.657,.714,.014],[s*.233,.48,.593,0]],5);
        if(!far)for(let j=0;j<4;j++)spike(bone,[s*(.53-j*.066),1.411-j*.16,.575+j*.03],
          [s*(.46-j*.064),1.239-j*.155,.743],.037);
        move();
      }
    }else if(ray||type==="scout"){
      pod(shell,0,.65,0,.306,ray?.207:.304,.5);
      pod(black,0,.64,.336,.249,.181,.212);
      pod(fire,0,.657,.514,.131,.112,.051);
      pod(pitch,0,.657,.562,.022,.099,.012,8);
      for(const s of signs){
        spike(plate,[s*.152,.718,.168],[s*.386,.86,.68],.107,-.058);
        spine(plate,[[s*.119,.671,-.298,.118],[s*.175,.562,-.761,.057],
          [s*.328,.486,-1.231,.028],[s*.285,.724,-1.728,0]],6);
        if(!far)for(let i=0;i<4;i++)pod(fire,s*.248,.771,.138-.115*i,.051,.037,.025,7);
        move([s*.213,.641,0],0,s*(ray?.279:.48));
        if(ray){
          // Broad swept leading edge with three scalloped trailing lobes.
          spine(shell,[[s*.126,.639,0,.54,.147],[s*.56,.756,-.074,.678,.126],
            [s*1.167,.884,-.181,.427,.078],[s*1.773,.728,-.497,.019,.009]],10,"z");
          for(let i=0;i<3;i++){
            const x=.45+i*.314;
            spike(plate,[s*x,.738+i*.052,-.098],[s*(x+.46),.492+i*.064,-1.159+i*.17],.17,.088);
            if(!far)strand(fire,.014,[s*x,.865+i*.05,.075],[s*(x+.193),.81+i*.052,-.413],
              [s*(x+.46),.492+i*.064,-1.159+i*.17]);
          }
          if(!far)for(let j=0;j<4;j++){
            const x=.38+j*.236;
            spine(plate,[[s*x,.714+j*.053,.31,.035],[s*(x+.069),.841+j*.04,.027,.083],
              [s*(x+.19),.876+j*.028,-.221,.044],[s*(x+.396),.724+j*.018,-.636,0]],6);
          }
          strand(fire,.023,[s*.282,.666,.481],[s*.57,.76,.59],[s*1.167,.884,.239],[s*1.772,.728,-.493]);
        }else{
          for(let i=0;i<3;i++){
            const y=1.363-i*.54;
            spine(i===1?plate:shell,[[s*.166,.647,.014,.104],[s*.507,y*.84+.107,-.127,.13],
              [s*(i===1?1.09:.823),y,-.564,0]],7);
            strand(fire,.014,[s*.361,.67+(1-i)*.23,.002],[s*.53,y*.84+.138,-.044],[s*.764,y,-.464]);
          }
        }
        move();
      }
    }else if(king||type==="herald"){
      // A floating funerary mask, negative-space halo and layered pennants.
      pod(black,0,1.04,0,.272,.444,.194);
      spine(bone,[[0,1.115,.169,.028],[0,1.421,.139,.178],[0,1.602,.069,.148],[0,1.72,-.036,.014]],9,"x");
      pod(pitch,0,1.403,.267,.132,.077,.039);
      pod(fire,0,1.403,.299,.046,.061,.025);
      pod(fire,0,1.007,.214,.084,.121,.043);
      for(const s of signs){
        for(let i=0;i<3;i++){
          const x=s*(.066+i*.086);
          move([x,1,0],.116*(i+1),s*.073);
          spine(i===1?plate:shell,[[x,1.279,.021,.083],[x*1.44,.965,.111,.104],
            [x*1.67,.644,-.025,.115],[x*1.89,.309,-.104,.052],[x*2.26,.027+i*.108,-.342,0]],7);
          move();
        }
        for(let j=0;j<3;j++)spike(bone,[s*.258,1.238-j*.112,0],[s*.032,1.07-j*.104,.232],.048,.055);
        move([s*.25,1.329,0],s*.088,s*.16);
        spine(shell,[[s*.096,1.302,0,.122],[s*.384,1.332,0,.129],
          [s*.557,.868,.002,.072],[s*.732,1.183,.238,.044]]);
        pod(fire,s*.737,1.316,.231,.061,.091,.061,8);
        for(let i=-1;i<=1;i++)spike(bone,[s*.723,1.134,.198],[s*(.73+i*.137),1.349,.2+i*.071],.031);
        move();
        if(!far){
          for(let j=0;j<3;j++){
            spike(j===1?bone:plate,[s*.257,1.354-.079*j,.059],[s*(.421+.055*j),1.622-.141*j,-.09],.089);
            strand(fire,.012,[s*(.127+.082*j),.892,.201],[s*(.141+.101*j),.638,.085],
              [s*(.15+.132*j),.241+j*.108,-.12]);
          }
          strand(plate,.026,[s*.031,1.58,.211],[s*.176,1.494,.112],[s*.09,1.213,.159]);
        }
        if(king){
          const arc=[];
          for(let i=0;i<=12;i++){
            const a=-.41+i*.168;
            arc.push([s*.574*Math.cos(a),1.429+.574*Math.sin(a),-.259]);
            if(i%2===1)spike(bone,arc.at(-1),[s*.77*Math.cos(a),1.429+.77*Math.sin(a),-.31],.051);
          }
          strand(fire,.019,...arc);strand(plate,.043,...arc.map(([x,y,z])=>[x*1.09,y*1.09-.13,z-.047]));
        }else{
          for(let j=0;j<3;j++)spike(j===1?fire:plate,[s*.181,1.27,-.114],
            [s*(.249+j*.188),1.906-j*.165,-.35],.096);
        }
      }
    }else{
      // Infected patrol: hunched shoulders, torn rib cage and distorted gas mask.
      const shoulder=heavy?.406:.273;
      spine(shell,[[0,.733,0,.163],[0,.9,0,.209],[0,1.143,.021,.224],
        [0,1.347,.072,shoulder,.223],[0,1.457,.078,.154]],10,"x");
      pod(sinew,0,1.186,.191,.124,.176,.066);
      pod(heavy?black:plate,0,1.556,.205,.176,.207,.164);
      pod(pitch,0,1.451,.312,.118,.108,.103);
      for(const s of signs){
        eye(s,.074,1.585,.348,.73);
        if(heavy){
          pod(plate,s*.119,1.434,.368,.081,.075,.084);
          pod(black,s*.119,1.434,.441,.058,.05,.025,8);
          strand(fire,.015,[s*.144,1.626,.304],[s*.071,1.598,.386],[0,1.591,.38]);
        }else jaw(s,.082,1.487,.369,.61);
        for(let i=0;i<4;i++){
          const y=1.337-i*.092;
          spike(heavy?plate:bone,[s*(shoulder*.78-i*.02),y,.09],[s*.02,y-.068,.271-i*.017],.049,.047);
        }
        move([s*shoulder,1.323,0],s*(fast?.68:.383));
        pod(shell,s*shoulder,1.318,.035,heavy?.235:.134,heavy?.234:.147,.164);
        spine(black,[[s*shoulder,1.321,.051,.089],[s*(shoulder+.09),.973,.083,.103],
          [s*(shoulder+.11),.813,.307,.087],[s*(shoulder+.089),.751,.49,.052]]);
        if(heavy){
          for(let i=0;i<3;i++)spike(bone,[s*(shoulder+.041),1.402,.055-i*.104],
            [s*(.538+i*.105),1.841-i*.092,.032-i*.146],.089);
          pod(plate,s*.493,.82,.339,.176,.195,.249);
          strand(fire,.027,[s*.363,.756,.48],[s*.459,.789,.591],[s*.617,.918,.444]);
        }else if(fast)spike(plate,[s*.343,.986,.116],[s*.576,.911,-.52],.102);
        else pod(marrow,s*.378,.825,.346,.086,.096,.19);
        for(let i=-1;i<=1;i++)spike(bone,[s*(shoulder+.092+i*.043),.768,.459],
          [s*(shoulder+.069+i*.057),.601,.718],.033,.053);
        move([s*.122,.839,0],-s*(fast?.669:.431),0,.058);
        spine(black,[[s*.09,.863,0,.111],[s*.152,.504,.054,.107],[s*.147,.109,-.04,.071]]);
        pod(shell,s*.157,.353,.031,.084,.208,.076,8);
        pod(black,s*.14,.086,.058,.099,.09,.174,8);
        move();
      }
    }
    const g=new BufferGeo();
    for(const [name,data,size] of [["position",points,3],["coat",coats,4],["joint",joints,3],["bend",bends,3]])
      g.setAttribute(name,new F32(data,size));
    g.setIndex(indices);g.computeVertexNormals();g.computeBoundingSphere();
    g.boundingSphere.radius+=.34;
    geometry.set(key,g);
    return g;
  }
  function monster(type,id){
    if(!Object.hasOwn(palettes,type))type="infected";
    const group=new Group(),scale=config.unit*(config.enemySizes?.[type]||1);
    const body=new Mesh(sculpt(type,true),surface);
    group.add(body);body.scale.setScalar(scale);
    const hover=type==="scout"||type==="manta"||type==="herald"||type==="oracle";
    const tempo=({brood:4,bastion:5,brute:6,hound:12,manta:3.2,oracle:2.8,herald:3.4,sprinter:13})[type]||8;
    group.userData.barHeight=scale*(({manta:1.26,scout:1.59,stalker:1.58,leaper:1.59,
      hound:1.45,bastion:1.49,brood:1.87,oracle:2.38,mantis:2.27})[type]||2.1);
    let swing=0,flap=0,impact=0,near=false;
    // Three can skip a material rebind for consecutive draws of the same species.
    body.onBeforeRender=()=>{
      motion.set(swing,flap,impact);
      surface.uniformsNeedUpdate=true;
    };
    const actor={root:body,tint(){},light(){},pose(){
      const d2=kit.camera.position.distanceToSquared(group.position);
      const detailed=d2<((near?31:26)*scale)**2;
      if(detailed!==near){near=detailed;body.geometry=sculpt(type,!near)}
      const now=performance.now(),phase=now*.001*tempo+id;
      if(now<group.userData.frozenUntil){
        impact=-1;body.position.z=0;delete group.userData.strike;return;
      }
      swing=Math.sin(phase);flap=Math.cos(phase);
      impact=Math.max(0,1-(now-(group.userData.hit??-500))/176);
      body.rotation.x=(type==="sprinter"?.184:type==="hound"?.066*flap:0)-.19*Math.sin(impact*Math.PI);
      body.rotation.z=(hover?.074:.032)*swing;
      body.position.y=scale*(hover?.064*flap:.043*Math.abs(swing));
      const strike=group.userData.strike;
      if(strike){
        const t=now-strike.at;
        const wind=Math.max(0,Math.min(1,1+t/strike.delay));
        const lunge=t<0?0:Math.sin(Math.PI*Math.min(1,t/250));
        body.rotation.x+=t<0?-.24*wind:.36*lunge;
        body.position.z=scale*(t<0?-.12*wind:.32*lunge);
        if(t>=250){body.position.z=0;delete group.userData.strike}
      }
    }};
    return {group,actor};
  }
  return {monster,dispose(){for(const g of geometry.values())g.dispose();geometry.clear();surface.dispose()}};
};
