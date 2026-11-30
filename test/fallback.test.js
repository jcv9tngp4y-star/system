"use strict";
/* A day with no coach plan must keep Adam's split: repeat the latest coach
   plan for the same weekday, else a built-in week that never puts legs on Monday. */
const test = require("node:test");
const assert = require("node:assert/strict");
const Logic = require("../logic.js");
const Programs = require("../programs.js");

function plan(date, title, extra){
  return Object.assign({date, title, status:"completed", deload:false, notes:"n",
    blocks:[{type:"lift", exerciseId:"bench", name:"Bench", sets:[{weight:170, repsLo:8, repsHi:8}]}]}, extra||{});
}

test("lookback dates are the same weekday, newest first", ()=>{
  const d=Logic.repeatLookbackDates("2026-12-07", 3);
  assert.deepEqual(d, ["2026-11-30","2026-11-23","2026-11-16"]);
});

test("missing Monday plan repeats the latest Monday coach plan", ()=>{
  const p=Logic.repeatPlanFor("2026-12-07", {
    "2026-11-16": plan("2026-11-16", "Push (old)"),
    "2026-11-23": plan("2026-11-23", "Easy week · Push", {deload:true}),
    "2026-11-26": plan("2026-11-26", "Legs")
  });
  assert.ok(p);
  assert.equal(p.date, "2026-12-07");
  assert.equal(p.title, "Easy week · Push");
  assert.equal(p.repeatOf, "2026-11-23");
  assert.equal(p.status, "published");
  assert.match(p.notes, /repeats Mon Nov 23/);
  assert.equal(p.blocks[0].sets[0].weight, 170);
});

test("a repeated plan does not mutate its source document", ()=>{
  const src=plan("2026-11-23", "Push");
  Logic.repeatPlanFor("2026-11-30", {"2026-11-23": src});
  assert.equal(src.date, "2026-11-23");
  assert.equal(src.status, "completed");
});

test("unrunnable or missing candidates give null", ()=>{
  assert.equal(Logic.repeatPlanFor("2026-11-30", {}), null);
  assert.equal(Logic.repeatPlanFor("2026-11-30", {"2026-11-23": {date:"2026-11-23", blocks:[]}}), null);
  assert.equal(Logic.repeatPlanFor("bad", {"2026-11-23": plan("2026-11-23","Push")}), null);
});

test("skips an unrunnable week and uses the one before", ()=>{
  const p=Logic.repeatPlanFor("2026-11-30", {
    "2026-11-23": {date:"2026-11-23", title:"Empty", blocks:[{type:"lift"}]},
    "2026-11-16": plan("2026-11-16", "Push")
  });
  assert.equal(p.repeatOf, "2026-11-16");
});

test("a repeated plan opens the gate like a real plan", ()=>{
  const p=Logic.repeatPlanFor("2026-11-30", {"2026-11-23": plan("2026-11-23", "Push")});
  const r=Logic.reviewDay({today:"2026-11-30", timeZone:"America/Toronto", signedIn:true,
    listenedDate:"2026-11-30", planReady:true, lastDone:"2026-11-24", plan:p});
  assert.equal(r.gate, "plan");
});

const LEG_GATES=new Set(["pLower","pLegs","hLegs"]);
test("hunter built-in week never puts legs on Monday", ()=>{
  const mon=Programs.WEEKS.hunter[0];
  assert.equal(mon.key, "pPush");
  assert.ok(!LEG_GATES.has(mon.key));
});

test("hunter built-in week follows the coach split with one leg day on Thursday", ()=>{
  const w=Programs.WEEKS.hunter;
  assert.deepEqual(w.slice(0,5).map(g=>g.key||g.t), ["pPush","pPull","cardio","pLegs","pUpper"]);
  const legDays=w.map((g,i)=>LEG_GATES.has(g.key)?i:-1).filter(i=>i>=0);
  assert.deepEqual(legDays, [3]);
});
