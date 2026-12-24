// Run from the project root after changing the tour's stair/bridge definitions.
const fs = require("node:fs");
const source = fs.readFileSync("site/tour-3c5557f5aaed.js", "utf8");
const start = source.indexOf("var qt={") + 7;
if (start === 6) throw Error("Campus navigation data missing");
let end = start + 1, depth = 1;
while (depth && end < source.length) {
  const c = source[end++];
  depth += (c === "{") - (c === "}");
}
const {cores, walkways} = require("node:vm").runInNewContext(
  "(" + source.slice(start, end) + ")", {}, {timeout: 1000});
const paths = [], gates = [];
const world = ([x, z, y]) => [x,y,-z].map(n => +n.toFixed(2));
const roots = cores.map(c => {
  const floors = [];
  for (let i = 0; i < c.n; i++) {
    const a = i < c.start ? cores[c.lower] : c;
    const h = c.z + i * c.step, u = Math.cos(a.a), v = Math.sin(a.a);
    const point = ([x,y,f]) => [a.x+u*x-v*y,a.y+v*x+u*y,h+f*c.step];
    const door = c.broad ? [...c.roots[i],h] : point([0,1.34,0]);
    floors.push(door);
    if (i === 0 && h < 1) gates.push(door);
    if (!a.facility) {
      for (const branch of [a.wash,a.sleep || a.room]) {
        if (branch?.length) paths.push([door,...branch.map(([x,y])=>[x,y,h])]);
      }
    }
    if (i === c.n-1) continue;
    const run = -a.lip-a.run;
    const flight = c.broad ? c.flights[i] : [
      [-1,1.34,0],[-1,-a.lip,0],[-1,run,.5],[-1,-c.turn,.5],
      [1,-c.turn,.5],[1,run,.5],[1,-a.lip,1],[1,1.34,1]
    ].map(point);
    const top = c.broad ? [...c.roots[i+1],h+c.step] : point([0,1.34,1]);
    paths.push([door,...flight,top]);
    if (i+1 === c.start) paths.push([top,...c.transfer.map(p=>[...p,h+c.step]),
      [c.x-1.34*Math.sin(c.a),c.y+1.34*Math.cos(c.a),h+c.step]]);
  }
  return floors;
});
for (const w of walkways) for (const level of w.levels) {
  const h = roots[Object.values(w.doors)[0]][level-1][2];
  for (const chain of w.chains) paths.push(chain.map(key => {
    const index = w.doors[key];
    return index == null ? [...w.points[key],h] : roots[index][level-1];
  }));
}
// Central front steps, then across the first landing to the two stairwells.
const foot = [-99.8,192,.05], landing = [-102.2,197.7,2.15];
gates.push(foot);
paths.push([foot,[-100.3,193.3,.06],landing,roots[36][0]],
           [landing,roots[38][0]],[landing,[-106.64,211.4,2.18]]);
fs.writeFileSync("server/stairs.json",JSON.stringify({gates:gates.map(world),paths:paths.map(p=>p.map(world))})+"\n");
