const assert = require("node:assert/strict");
global.window = {};
let saved = {name:"访客", enabled:false, color:9};
global.localStorage = {
  getItem() { return JSON.stringify(saved); },
  setItem(key, value) { assert.equal(key, "zhyz.look.v2"); saved = JSON.parse(value); }
};
require("../site/appearance.js");
const {normalize, profile, apply, shuffle, kits, skins} = window.__campusAppearance;
assert.deepEqual(normalize(profile()), {color:0, uniform:"track"});
assert.deepEqual(normalize({color:8}), {color:0, uniform:"polo"});
assert.deepEqual(normalize({color:3}), {color:3, uniform:""});
assert.deepEqual(normalize({color:"2", uniform:"invalid"}), {color:0, uniform:""});
apply({color:5, uniform:"track"});
assert.deepEqual(saved, {name:"访客", enabled:false, color:5, uniform:"track"});

const combos = kits.flatMap(([uniform]) => skins.map((_, color) => ({color, uniform})));
assert.equal(combos.length, 24);
const random = Math.random;
try {
  for (const current of combos) {
    const choices = new Set(combos.map(look => JSON.stringify(look)));
    choices.delete(JSON.stringify(current));
    for (let i = 0; i < combos.length - 1; i++) {
      Math.random = () => (i + 0.5) / (combos.length - 1);
      assert.ok(choices.delete(JSON.stringify(shuffle(current))));
    }
    assert.equal(choices.size, 0);
  }
} finally { Math.random = random; }
console.log("Appearance: legacy profiles and 24 × 23 shuffle outcomes passed");
