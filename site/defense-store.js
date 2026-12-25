// The room owns the catalogue stats. Only names, silhouettes and tactical hints live here.
(() => {
  "use strict";
  const works=[
    ["双联机炮","优先拦截最前目标","M7 20h20v9H7zM22 16h18v3H22zM23 22h18v3H23z"],
    ["低温力场","地面群体减速 45%","M20 4h4v26h-4zM10 11l2-3 22 13-2 3zM10 21 32 8l2 3-22 13z"],
    ["爆破炮台","半径 6 m 范围爆破","M9 20l11-6 9 9-4 7H9zM20 14 36 6l4 8-15 7z"],
    ["防空导弹","专攻哨兵、雷翼鳐和祭司","M10 24 18 8l5-4 1 7-8 16zM21 23l8-16 5-4 1 7-8 16zM12 26h16v5H12z"],
    ["磁轨狙击炮","锁定最高生命值","M6 22l6-6h11v9l-5 5H6zM18 13 41 3v3L18 16zM23 17l18-8v3l-18 8z"],
    ["火焰喷射器","正前方扇形灼烧","M6 16h7v14H6zM16 15h8v15h-8zM23 15h7v5h-7zM32 19q-1-7 4-8l1 3 4-7q4 17-9 12"],
    ["电弧线圈","连锁 3 至 5 个目标","M10 9h24v4H10zM14 16h16v3H14zM16 22h12v3H16zM20 3h4v27h-4z"],
    ["迫击炮","9 m 外大范围轰炸","M9 6l9-3 10 23-9 4zM7 6l12-5 2 4-12 5zM27 15l8 14h-4l-6-11z"],
    ["重型加特林","持续开火逐步增伤","M6 14h13v16H6zM20 14h19v3H20zM20 19h19v3H20zM20 24h19v3H20zM34 13h4v15h-4z"],
    ["激光哨塔","持续锁定同一目标增伤","M21 7 31 17 21 27 11 17zM30 13l12-6v3l-10 5zM19 26h4v5h-4z"],
    ["脉冲干扰器","定身并打断唤群加速","M20 12h4v18h-4zM8 4q-12 12 0 24l3-3Q1 16 11 7zM36 4q12 12 0 24l-3-3q10-9 0-18zM15 9q-8 7 0 14l2-3q-4-4 0-8zM29 9q8 7 0 14l-2-3q4-4 0-8z"],
    ["毒雾喷罐","区域中毒持续掉血","M8 17h8v13H8zM18 13h8v17h-8zM28 17h8v13h-8zM18 9q-7-9 5-6 8-5 10 3 8 3-3 6z"],
    ["反装甲重炮","重装、盾角犀与巢母 ×2.5","M4 18h17l6 6-5 6H4zM18 17l17-9 3 6-17 9zM32 7l6-3 5 9-6 3z"],
    ["多管火箭巢","同时打击 3 个目标","M9 7h26v20H9zM13 11v4h4v-4zM20 11v4h4v-4zM27 11v4h4v-4zM13 19v4h4v-4zM20 19v4h4v-4zM27 19v4h4v-4z"],
    ["地刺陷阱","贴地群伤 · 对空无效","M5 30 9 14l4 16 5-24 4 24 4-24 5 24 4-16 4 16z"]
  ];
  const hints=["长按预旋","近身散射","延迟爆破","近战重击","投掷爆破","中远程连射","右键 2× / 5×","近身速射","电浆溅射","直线贯穿"];
  const colors=["#ffda7a","#58f4dc","#ff7761","#7fc2ff","#ffda7a","#d5f77e","#c9a2ff","#ff7761","#ffda7a","#c9a2ff","#58f4dc","#d5f77e","#ffda7a","#ff7761","#d5f77e"];
  const shop=document.querySelector("#dfShop"),box=document.getElementById("dfStore");
  const css=document.createElement("style");
  css.textContent=`
    #df #dfShop{width:min(1000px,95vw);max-height:92dvh;padding:18px 24px 23px;
      background:linear-gradient(123deg,#182f40,#0c1b29 46%,#112333);box-shadow:0 30px 70px #00101ee0}
    #df #dfShop[open],#dfStore{display:flex;flex-direction:column;min-height:0}
    #dfShop header,#dfStore .dfTabs,#dfStore .slots{flex:none}
    #dfShop header strong{letter-spacing:3px;border-left:4px solid var(--dfMint);padding-left:11px}
    #dfShop header strong,#dfShop header b{flex:none}
    #dfShop .dfShopResult{margin-inline:16px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;
      font:700 13px/1.8 system-ui;color:var(--dfMint)}
    #dfStore .dfTabs,#dfStore .slots{display:flex;gap:10px;align-items:center}
    #dfStore .dfTabs{margin:13px 0;border-bottom:1px solid #a5d7ef38}
    #dfStore .dfTabs button{color:#9ab5ca;border-bottom:2px solid transparent;font-size:14px}
    #dfStore .dfTabs button[aria-pressed=true]{color:var(--dfMint);border-color:currentColor;background:linear-gradient(0deg,#62ecda23,transparent)}
    #dfStore .dfTabs span{margin-left:auto;font-size:12px;color:#abc3d4}
    #dfStore .slots{color:#9bb2c2;margin-bottom:14px}
    #dfStore .slots button{color:#d4e6f0;border:1px solid #9ad3ff40;padding:5px 10px}
    #dfStore .slots button[aria-pressed=true]{border-color:var(--dfGold);color:var(--dfGold)}
    #dfStore section{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;
      overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#678597 #0b1c28}
    #dfStore section.arms{grid-template-columns:repeat(2,minmax(0,1fr))}
    #dfStore section button{display:grid;position:relative;grid-template-columns:52px 1fr;justify-items:start;text-align:left;
      gap:1px 10px;padding:12px;border-radius:5px;border:1px solid #b3d0df29;background:linear-gradient(110deg,#64869f24,#4775990b)}
    #dfStore section svg{grid-row:1/4;width:100%;height:46px;stroke:none;fill:currentColor}
    #dfStore section button:hover,#dfStore section button:focus-visible{background:#5df6ec14;border-color:var(--dfMint)}
    #dfStore section strong{color:white;font-size:15px}
    #dfStore section small{color:#b6cddc;font-size:12px}
    #dfStore section em{font:600 12px/1.5 system-ui;color:var(--dfGold)}
    #df [data-tier]{--grade:#acc9e2}
    #df [data-tier="2"]{--grade:var(--dfMint)}
    #df [data-tier="3"]{--grade:var(--dfGold)}
    #dfStore article{min-width:0;padding:10px;border-radius:6px;border:1px solid #b3d0df29;
      border-left:3px solid var(--grade);font-variant-numeric:tabular-nums;
      background:linear-gradient(110deg,#64869f24,#4775990b)}
    #dfStore article[data-tier="2"]{background:linear-gradient(112deg,#238c7c35,#12343e65)}
    #dfStore article[data-tier="3"]{background:linear-gradient(112deg,#ad782435,#57371012)}
    #dfStore article strong{display:flex;align-items:center;gap:9px}
    #dfStore .dfTier{font:800 11px/1.5 system-ui;color:var(--grade);white-space:nowrap;
      border:1px solid currentColor;border-radius:3px;padding-inline:4px}
    #df .dfUpStats{display:flex;align-items:center;justify-content:space-between;gap:6px;
      color:#b6cddc;font-size:12px;white-space:nowrap}
    #df .dfUpStats b{color:#f0f7ff;font:700 13px/1.5 system-ui;font-variant-numeric:tabular-nums}
    #df .dfUpStats i{color:var(--dfMint);font-style:normal}
    #df [data-tier="2"] .dfUpStats i{color:var(--dfGold)}
    #dfStore .dfArm{display:grid;grid-template-columns:minmax(90px,1fr) 1.32fr auto;
      align-items:center;gap:12px;padding:9px 12px}
    #dfStore .dfArmProfile{text-align:center;padding-right:10px;border-right:1px solid #daeefe20;color:var(--grade);
      --trim:var(--grade);font-size:11px;line-height:1.4}
    #dfStore .dfArmProfile .dfWeaponIcon{display:block;color:#eaf6ff;max-width:140px;margin:3px auto;height:38px}
    #dfStore .dfArmStats{display:grid;gap:4px}
    #dfStore .dfArmStats .dfUpStats{justify-content:start}
    #dfStore .dfArm .dfOps{display:grid;gap:5px;min-width:96px;text-align:center}
    #dfStore .dfOps .dfOwned{color:#c2d5e4;font:600 12px/1.5 system-ui}
    #dfStore .dfBuilt{
      display:grid;align-items:center;grid-template-columns:42px minmax(0,1fr);gap:3px 10px;
    }
    #dfStore .dfBuilt .dfUpStats{grid-column:1/-1;margin-top:6px;border-top:1px solid #b3d0df24;padding-top:6px}
    #dfStore .dfBuilt svg{grid-row:1/3;height:38px}
    #dfStore .dfBuilt small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #dfStore .dfBuilt .dfOps{grid-column:1/-1;display:grid;grid-template-columns:1.65fr 1fr 1fr;gap:6px;margin-top:6px}
    #dfStore .dfOps button{display:flex;align-items:center;justify-content:center;padding:7px 4px;
      font:600 13px/1.4 system-ui;color:var(--dfMint);background:#85c4eb12}
    #dfStore .dfOps button:is([data-id],[data-upgrade]){color:var(--dfGold);background:#ffca5212;border-color:#ffca7247}
    #dfStore .dfOps button:is([data-id],[data-upgrade]):enabled:hover{color:#122435;background:var(--dfGold)}
    #dfStore article[data-tier="3"] .dfOps button:disabled{opacity:1;color:var(--grade);background:none;border-color:transparent}
    #dfStore .dfOps button[data-remove]{color:#ffa491}
    #dfStore .dfOps button[data-remove]:hover{background:#ef64312e;border-color:#ff8e74}
    #dfStore .dfBuilt .dfConfirm{grid-template-columns:1.65fr 1fr}
    #dfStore .dfBuilt:has(.dfConfirm){border-color:#ff8e74}
    #dfStore .dfConfirm button[data-remove]{border-color:#ff8e74;background:#ef643120}
    @media(max-height:740px),(max-width:940px){
      #df #dfShop{padding:10px 14px 14px}
      #dfStore section button{padding:8px}#dfStore .dfTabs{margin:4px 0 8px}
      #dfStore .dfTabs button{padding:6px 8px}#dfStore .slots{margin-bottom:8px}
      #dfStore .dfArm{padding:6px 9px;gap:8px}#dfStore .dfArm .dfOps{min-width:82px}
      #dfStore .dfArmProfile .dfWeaponIcon{height:31px}
      #dfStore .dfArmStats{gap:2px}#dfStore .dfOps button{padding:5px 4px}
    }
    @media(max-width:940px){#dfStore section{grid-template-columns:1fr 1fr}#dfStore .dfTabs span{display:none}#dfStore .slots{flex-wrap:wrap}}
    @media(max-width:815px){#dfStore section.arms{grid-template-columns:minmax(0,1fr)}}
    @media(max-width:640px){#dfStore section{grid-template-columns:minmax(0,1fr)}#dfStore .slots,#dfStore .dfTabs{gap:4px}
      #dfStore .slots button,#dfStore .dfTabs button{font-size:12px;padding:5px}
      #dfStore .dfTabs button{flex:1}}
  `;
  document.head.append(css);
  // Modal dialogs are in the browser top layer, above regular HUD notices.
  const result=document.createElement("span");
  result.className="dfShopResult";
  result.setAttribute("role","status");
  shop.querySelector("header strong").after(result);
  let noticeTimer;
  function notice(message){
    clearTimeout(noticeTimer);
    result.textContent=message;
    noticeTimer=setTimeout(()=>{result.textContent=""},1900);
  }
  const icon=k=>`<svg viewBox="0 0 44 42" aria-hidden="true" style="color:${colors[k]}"><path fill-rule="evenodd" d="${works[k][2]}"/>
    <path d="M9 31h26l5 7H4zM16 27h12v4H16z" opacity=".65"/></svg>`;
  const grade=l=>`<span class="dfTier">Lv.${l}</span>`;
  const precise=value=>Math.round(value*100)/100;
  // Keep the shop and reticle previews on the same base damage, before
  // per-target modifiers, range falloff, or sustained-fire bonuses.
  function stat(label,l,value,unit=""){
    const after=l<3?`<i> → ${value(l)}${unit}</i>`:"";
    return `<span>${label} <b>${value(l-1)}${unit}${after}</b></span>`;
  }
  function towerStats(c,k,l){
    const [,range,,power]=c.towers[k];
    return stat("伤害",l,i=>Math.round(power*c.towerPower[i]))+
      stat("射程",l,i=>precise(range*c.towerRange[i])," m");
  }
  function perk(c,k,l){
    if(k===1||k===9)return stat(k===1?"命中上限":"贯穿上限",l,i=>(k===1?6:4)+i," 只");
    if(k===3)return stat("剑气击退",l,i=>Math.round(c.effectRange[i]*100),"%");
    if(c.blastRadius[k])return stat("爆炸半径",l,i=>precise(c.blastRadius[k]*c.effectRange[i])," m");
    return stat("重甲增伤",l,i=>Math.round((c.armorPower[i]-1)*100),"%");
  }
  let tab=0,slot=0,last,model,confirming=null;
  function render(data){
    if(!shop.open)return;
    model=data;
    const {state:s,loadout,owned,config:c,names,levels}=model;
    const cash=s.unlimited?"∞":s.cash,full=s.towers.length>=c.maxTowers;
    // Keep confirmation tied to the exact tower seen by the player. A teammate
    // may relocate, upgrade or remove it while this dialog remains open.
    if(confirming&&!s.towers.some(t=>t[0]===confirming.id&&JSON.stringify(t)===confirming.snapshot))confirming=null;
    const key=JSON.stringify([tab,slot,cash,s.towers,loadout,owned,levels,confirming?.id]);
    if(last===key)return;
    last=key;
    shop.querySelector("header b").textContent=cash+" 补给";
    const disabled=cost=>!s.unlimited&&cost>s.cash?"disabled":"";
    const tabs=["防御工事 · "+works.length,"武器库 · "+hints.length,"已部署 · "+s.towers.length+"/"+c.maxTowers];
    const tips=["瞄准地面放置 · 靠近工事可直接升级","升级改变外观与攻击特效 · 换枪保留等级","工事最高三级 · 升级强化火力和射程"];
    let html=`<div class="dfTabs">${tabs.map((name,k)=>`<button data-tab="${k}" aria-pressed="${k===tab}">${name}</button>`).join("")}<span>${tips[tab]}</span></div>`;
    if(tab===0)html+="<section>"+works.map(([name,hint],k)=>{
      const [cost,range,,damage]=c.towers[k];
      return `<button data-type="${k}" ${full?"disabled":disabled(cost)}>${icon(k)}<strong>${name}</strong>
        <small>${hint}</small><em>${damage} 伤害 · ${range} m · ${full?"已达上限":cost+" 补给"}</em></button>`;
    }).join("")+"</section>";
    if(tab===1){
      html+=`<div class="slots">替换枪位 ${loadout.slice(0,3).map((id,i)=>`<button data-slot="${i}" aria-pressed="${slot===i}">${i+1}　${names[id]}</button>`).join("")}</div>`;
      html+='<section class="arms">'+hints.map((hint,k)=>{
        const at=loadout.indexOf(k),fixed=k===3||k===4,have=fixed||owned.includes(k);
        const l=levels[k],cost=c.upgradeCosts[l-1],max=l>=3;
        const status=fixed?"固定":at>=0?"枪位 "+(at+1):have?"已拥有":"未购买";
        const action=!have?"购买并装备":at===slot?"切换到此枪":at>=0?"交换枪位":"装备";
        const [delay,range,power]=c.guns[k];
        const spec=c.capacity[k]?c.capacity[k]+" 发":k===4?delay+" s 冷却":"轻击";
        return `<article class="dfArm" data-tier="${l}" aria-label="${names[k]}">
          <div class="dfArmProfile">${status} · ${hint}${window.__defenseIcon(k)}<small>${spec} · ${range} m</small></div>
          <div class="dfArmStats"><strong>${names[k]}${grade(l)}</strong>
            <div class="dfUpStats">${stat(k===3?"轻击伤害":"伤害",l,i=>Math.round(power*c.weaponPower[i]))}</div>
            <div class="dfUpStats">${perk(c,k,l)}</div></div>
          <div class="dfOps">
            ${have?`<button data-upgrade="${k}" data-level="${l}" ${max?"disabled":disabled(cost)}>
              ${max?"已满级":s.unlimited?"升至 Lv."+(l+1):"升级 · "+cost}</button>`:`<em>${c.prices[k]} 补给</em>`}
            ${fixed?'<span class="dfOwned">固定装备</span>':`<button data-gun="${k}" ${have?"":disabled(c.prices[k])}>${action}</button>`}
          </div></article>`;
      }).join("")+"</section>";
    }
    if(tab===2)html+=s.towers.length?'<section class="dfDeployed">'+s.towers.map(([id,k,l,p])=>{
      const cost=c.towers[k][0]+l*20;
      const refund=l*c.towers[k][0]+10*l*(l-1);
      const actions=confirming?.id===id?
        `<div class="dfOps dfConfirm">
          <button data-remove="${id}" data-confirm>确认拆除${s.unlimited?"":" · 返 "+refund}</button>
          <button data-cancel>取消</button></div>`:
        `<div class="dfOps">
          <button data-id="${id}" data-level="${l}" ${l===3?"disabled":disabled(cost)}>${l===3?"已满级":s.unlimited?"升级":"升级 · "+cost}</button>
          <button data-relocate="${id}">移动</button>
          <button data-remove="${id}">拆除</button></div>`;
      return `<article class="dfBuilt" data-tier="${l}" aria-label="#${id+1} ${works[k][0]}">${icon(k)}<strong>#${id+1} ${works[k][0]}${grade(l)}</strong>
        <small>${window.__campusAreaName(p[0],p[2])}　${Math.round(p[0])}, ${Math.round(p[2])}</small>
        <div class="dfUpStats">${towerStats(c,k,l)}</div>
        ${actions}</article>`;
    }).join("")+"</section>":"<p>还没有部署工事。请在防御工事中选择一种设备。</p>";
    // A level change or a teammate building should not scroll the player
    // back to the first item, especially in short landscape windows.
    const top=box.dataset.tab===String(tab)?box.querySelector("section")?.scrollTop:0;
    box.dataset.tab=tab;
    box.innerHTML=html;
    const grid=box.querySelector("section");
    if(top&&grid)grid.scrollTop=top;
  }
  box.onclick=e=>{
    const btn=e.target.closest("button");
    if(!btn||btn.disabled)return;
    const d=btn.dataset;
    if(d.type!=null)return model.place(+d.type);
    if(d.gun!=null)return model.buy(slot,+d.gun);
    if(d.upgrade!=null)return model.upgradeWeapon(+d.upgrade,+d.level);
    const previous=confirming;
    confirming=null;
    if(d.remove!=null){
      const id=+d.remove, tower=model.state.towers.find(t=>t[0]===id);
      if(!tower)return render(model);
      const snapshot=JSON.stringify(tower);
      if(d.confirm==null)confirming={id,snapshot};
      else if(previous?.id===id&&previous.snapshot===snapshot)model.remove(id);
      return render(model);
    }
    if(d.relocate!=null)return model.relocate(+d.relocate);
    if(d.id!=null){
      if(previous)render(model);
      return model.upgrade(+d.id,+d.level);
    }
    if(d.tab!=null)tab=+d.tab;
    if(d.slot!=null)slot=+d.slot;
    render(model);
  };
  window.__defenseStore={render,towerStats,notice,names:works.map(w=>w[0]),open(index){
    slot=index>=0&&index<3?index:0;last=null;confirming=null;
    result.textContent="";
    delete box.dataset.tab;shop.scrollTop=0;
  }};
})();
