// Run from the project root when the campus GLB changes. Rasterize structural
// meshes only. Each 4 m tile contains 8 x 8 columns with two 192-bit masks
// (floor and line-of-sight obstruction), at 25 cm vertical resolution.
const fs = require("node:fs"), zlib = require("node:zlib");
const raw = fs.readFileSync("site/large/campus-29745ccb16c05480.glb");
const glb = raw[0] === 31 ? zlib.gunzipSync(raw) : raw;
const end = 20 + glb.readUInt32LE(12);
const data = JSON.parse(glb.toString("utf8",20,end));
function accessor(id) {
  const a = data.accessors[id], view = data.bufferViews[a.bufferView];
  const Type = {5123:Uint16Array, 5125:Uint32Array, 5126:Float32Array}[a.componentType];
  if (!Type || view.byteStride || a.sparse) throw Error("Unexpected campus vertex layout");
  return new Type(glb.buffer,glb.byteOffset+end+8+(view.byteOffset||0)+(a.byteOffset||0),
    a.count * (a.type==="VEC3" ? 3 : 1));
}
const tiles = new Map();
function mark(x,y,z,floor) {
  if (y < 0 || y >= 192) return;
  const key = (x>>3) + (z>>3)*4096;
  let tile = tiles.get(key);
  if (!tile) tiles.set(key,tile=Buffer.alloc(8*8*48));
  const i = ((z&7)*8+(x&7))*48+(y>>3), bit = 1<<(y&7);
  tile[i+24] |= bit;
  if (floor) tile[i] |= bit;
}
// Project along the dominant normal axis. This keeps a vertical wall one
// cell thick and preserves gaps for windows, doors and open balconies.
function triangle(a,b,c) {
  const u=b.map((v,i)=>v-a[i]), v=c.map((w,i)=>w-a[i]);
  const n=u.map((_,i)=>u[(i+1)%3]*v[(i+2)%3]-u[(i+2)%3]*v[(i+1)%3]);
  const magnitude=Math.hypot(...n);
  if (magnitude<.44) return;
  const floor = n[1]>.995*magnitude;
  const k=n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs)));
  const i=(k+1)%3,j=(k+2)%3,scale=[2,4,2],p=[];
  const min=ax=>Math.ceil(Math.min(a[ax],b[ax],c[ax])*scale[ax]);
  const max=ax=>Math.floor(Math.max(a[ax],b[ax],c[ax])*scale[ax]);
  const iMax=max(i), jMin=min(j), jMax=max(j);
  for(p[i]=min(i);p[i]<=iMax;p[i]++){
    const x=p[i]/scale[i]-a[i];
    for(p[j]=jMin;p[j]<=jMax;p[j]++){
      const y=p[j]/scale[j]-a[j];
      const s=(x*v[j]-y*v[i])/n[k],t=(y*u[i]-x*u[j])/n[k];
      if (s<-.00001 || t<-.00001 || s+t>1.00001) continue;
      p[k]=Math.round((a[k]+s*u[k]+t*v[k])*scale[k]);
      mark(p[0],p[1],p[2],floor);
    }
  }
}
for(const node of data.nodes){
  // Skip landscaping, furniture, trees and water. Terrain uses the existing navigation grid.
  if([7,8,13,14,15,16].includes(parseInt(node.extras.layer))) continue;
  if(node.children || node.matrix) throw Error("Expected flat campus transforms");
  const [x,y,z,w]=node.rotation||[0,0,0,1], scale=node.scale||[1,1,1];
  const [tx,ty,tz]=node.translation;
  for(const prim of data.meshes[node.mesh].primitives){
    const positions=accessor(prim.attributes.POSITION),indices=accessor(prim.indices);
    const points=[];
    for(let i=0;i<positions.length;i+=3){
      const a=positions[i]*scale[0], b=positions[i+1]*scale[1], c=positions[i+2]*scale[2];
      const dx=2*(y*c-z*b),dy=2*(z*a-x*c),dz=2*(x*b-y*a);
      points.push([tx+a+w*dx+y*dz-z*dy,ty+b+w*dy+z*dx-x*dz,tz+c+w*dz+x*dy-y*dx]);
    }
    for(let i=0;i<indices.length;i+=3)triangle(points[indices[i]], points[indices[i+1]], points[indices[i+2]]);
  }
}
const records=[];
for(const key of [...tiles.keys()].sort((a,b)=>a-b)){
  const header=Buffer.alloc(4);
  header.writeInt32LE(key);
  records.push(header,tiles.get(key));
}
fs.writeFileSync("server/defense_geometry.bin.gz",zlib.gzipSync(Buffer.concat(records),{level:9}));
console.log(tiles.size,"campus tiles");
