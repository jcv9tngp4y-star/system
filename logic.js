"use strict";
/* Pure training rules shared by the app and the node tests.
   No DOM, no Firebase, no localStorage. */

function round5(w){ return Math.max(5, Math.round(w/5)*5); }
function round5a(w){ return Math.round(w/5)*5; }
function e1rm(w,r){ return (Number(w)||0)*(1+(Number(r)||0)/30); }
function fw(w){ return w<0 ? Math.abs(w)+" lb assist" : w+" lb"; }

/* iOS keypads can insert a comma as the decimal mark. Empty and half-typed
   values stay NaN so callers can leave the field blank. */
function parseNum(v){
  if(v==null) return NaN;
  const s=String(v).trim().replace(",",".");
  if(s==="" || s==="-" || s==="+" || s==="." || s==="-." || s==="+.") return NaN;
  const n=parseFloat(s);
  return n;
}
function parseWhole(v){
  const n=parseNum(v);
  if(!isFinite(n)) return NaN;
  return Math.trunc(n);
}

/* Calendar deload is every 8th training week (8, 16, 24…), and only after
   the athlete accepts it. The prompt must use the week check WITHOUT the
   acceptance flag — folding both into one predicate made the prompt unreachable. */
function isCalendarDeloadWeek(profileDeload, trainWeek){
  return !!profileDeload && trainWeek>0 && trainWeek%8===0;
}
function shouldPromptDeload(o){
  if(!o || o.hasPlan) return false;
  if(o.authPending) return false;
  if(!isCalendarDeloadWeek(o.profileDeload, o.trainWeek)) return false;
  if(o.deloadWk===o.trainWeek) return false;
  if(o.deloadSkip===o.trainWeek) return false;
  return true;
}
function isDeloadActive(o){
  if(!o) return false;
  if(o.planDeload || o.sessionDeload) return true;
  return isCalendarDeloadWeek(o.profileDeload, o.trainWeek) && o.deloadWk===o.trainWeek;
}

function representativeWeight(done){
  const counts=new Map();
  for(const s of done){
    const w=Number(s.w);
    if(!isFinite(w)) continue;
    counts.set(w,(counts.get(w)||0)+1);
  }
  let best=null, bestN=-1;
  for(const [w,n] of counts){
    if(n>bestN || (n===bestN && w<best)){ best=w; bestN=n; }
  }
  return best;
}

/* Working-weight decisions for one exercise at the end of a session.
   `bot` sessions record only (optional e1RM PR) and never change `weight`.
   A manual override on a fallback, non-deload session is adopted before the
   usual rep rule runs, so the typed load is what progression builds on. */
function progressExercise(input){
  const e=input.exercise||{};
  const sets=input.sets||[];
  const st=Object.assign({calibrated:false,weight:0,fails:0,best:0,base:0}, input.state||{});
  const done=sets.filter(s=>s && s.done && !s.skipped);
  const name=e.name||e.id||"Exercise";
  if(!done.length){
    return {state:Object.assign({}, input.state||{}), notes:[], ton:0, det:name+": skipped", any:false, touched:false};
  }
  const ton=done.reduce((a,s)=>a+(Math.max(0, Number(s.w)||0)*(Number(s.r)||0)),0);
  const det=name+": "+done.map(s=>`${e.bw?"":s.w+"×"}${s.r}`).join(", ");
  const notes=[];
  const anyOverride=done.some(s=>s.plannedW!=null && Number(s.w)!==Number(s.plannedW));

  if(!e.bw){
    const bestSet=done.reduce((a,s)=>e1rm(s.w,s.r)>e1rm(a.w,a.r)?s:a);
    const best1=e1rm(bestSet.w, bestSet.r);
    if(bestSet.w>0 && best1>(st.best||0)) st.best=Math.round(best1);
  }

  if(input.bot){
    notes.push(name+": logged for your coach — working weight unchanged");
    return {state:st, notes, ton, det, any:true, touched:true, bot:true};
  }

  if(e.bw){
    const minReps=Math.min(...done.map(s=>Number(s.r)||0));
    if(done.length===e.sets && minReps>=e.hi) notes.push(name+": <b class=\"good\">max reps — keep pushing</b>");
    else notes.push(name+": build toward "+e.hi+" reps");
    st.calibrated=true;
    return {state:st, notes, ton, det, any:true, touched:true};
  }

  if(input.calibrating){
    if(e.assist) st.weight=round5a(Math.max(...done.map(s=>Number(s.w))));
    else {
      const bestSet=done.reduce((a,s)=>e1rm(s.w,s.r)>e1rm(a.w,a.r)?s:a);
      const best1=e1rm(bestSet.w, bestSet.r);
      st.weight=round5(best1*0.95/(1+e.hi/30));
      st.base=Math.round(best1);
    }
    st.calibrated=true;
    st.fails=0;
    notes.push(name+": calibrated → <b class=\"good\">"+fw(st.weight)+"</b>");
    return {state:st, notes, ton, det, any:true, touched:true};
  }

  if(input.deload){
    if(anyOverride){
      const used=representativeWeight(done);
      notes.push(name+": logged "+fw(used)+" — working weight held for the deload");
    }
    notes.push(name+": deload week — held at "+fw(st.weight));
    return {state:st, notes, ton, det, any:true, touched:true};
  }

  if(anyOverride){
    const used=representativeWeight(done);
    if(used!=null && used!==st.weight){
      st.weight=used;
      notes.push(name+": working weight updated to "+fw(st.weight)+" from this session");
    }
  }

  const minReps=Math.min(...done.map(s=>Number(s.r)||0));
  if(done.length===e.sets && minReps>=e.hi){
    st.weight=(Number(st.weight)||0)+(Number(e.inc)||0);
    st.fails=0;
    notes.push(name+": <b class=\"good\">+"+e.inc+" lb → "+fw(st.weight)+"</b>");
  } else if(minReps<e.lo){
    st.fails=(st.fails||0)+1;
    if(st.fails>=2){
      st.weight = e.assist ? round5a(st.weight-10) : round5(st.weight*0.9);
      st.fails=0;
      notes.push(name+": deload → "+fw(st.weight));
    } else notes.push(name+": hold at "+fw(st.weight));
  } else notes.push(name+": hold — push for "+e.hi+" reps");

  return {state:st, notes, ton, det, any:true, touched:true};
}

function setsRecord(sets){
  return (sets||[]).map((s,i)=>({
    index:i,
    planned:{
      weight: s.plannedW!=null ? s.plannedW : null,
      repsLo: s.plannedLo!=null ? s.plannedLo : null,
      repsHi: s.plannedHi!=null ? s.plannedHi : null,
      restSec: s.restSec!=null ? s.restSec : null,
      note: s.note||""
    },
    actual:{
      weight: s.w!=null ? s.w : null,
      reps: s.r!=null ? s.r : null,
      done: !!s.done,
      skipped: !s.done,
      explicitSkip: !!s.skipped
    },
    loggedAt: s.at||null
  }));
}

/* A dose may be a number or a string like "45s". Arrays are not doses. */
function firstDose(v){
  if(v==null || v==="" || typeof v==="boolean" || Array.isArray(v) || typeof v==="object") return null;
  if(typeof v==="number") return isFinite(v) ? v : null;
  const m=String(v).match(/-?\d+(?:\.\d+)?/);
  if(!m) return null;
  const n=Number(m[0]);
  return isFinite(n) ? n : null;
}
function firstOf(obj, keys){
  if(!obj) return null;
  for(let i=0;i<keys.length;i++){
    const n=firstDose(obj[keys[i]]);
    if(n!=null) return n;
  }
  return null;
}
/* Lifts store sets as a list of prescriptions. Core and stretch usually
   store a count. Accept either, so a hold still has a duration and a row. */
function prescriptionSets(sets){
  if(!Array.isArray(sets) || !sets.length) return null;
  if(typeof sets[0]!=="object" || sets[0]==null) return null;
  return sets;
}
function normalizeMoveItem(it, block){
  const src=it && typeof it==="object" ? it : {};
  const prescribed=prescriptionSets(src.sets);
  const counted=firstDose(src.sets!=null ? src.sets : src.holds);
  const count=prescribed
    ? prescribed.length
    : Math.max(1, Math.round(counted!=null && counted>0 ? counted : 1));
  let sec=firstOf(src, ["sec","seconds","second","duration","hold","time"]);
  let reps=firstOf(src, ["reps","rep"]);
  if(prescribed){
    if(sec==null) sec=firstOf(prescribed[0], ["sec","seconds","second","duration","hold","time"]);
    if(reps==null) reps=firstOf(prescribed[0], ["reps","rep"]);
  }
  const modeRaw=String(src.mode||"").toLowerCase();
  let mode;
  if(modeRaw==="reps" || modeRaw==="rep") mode="reps";
  else if(modeRaw==="hold" || modeRaw==="timed" || modeRaw==="time" || modeRaw==="sec" || modeRaw==="seconds") mode="hold";
  else if(reps!=null && sec==null) mode="reps";
  else mode="hold";
  const perText=String(src.per||"");
  return {
    exerciseId: src.exerciseId || (block && block.exerciseId) || null,
    name: String(src.name||src.title||"").trim(),
    mode,
    sets: count,
    sec: sec,
    reps: reps,
    perSide: src.perSide===true || src.perSide==="true" || /side/i.test(perText),
    note: src.note||""
  };
}
/* The saved log for one stretch or core item. Same fields either way:
   planned, actual.done / doneSets, per-set actual.done, loggedAt. */
function recordMoveItem(it){
  const src=it && typeof it==="object" ? it : {};
  const checks=Array.isArray(src.checks) ? src.checks : [];
  const doneN=checks.filter(Boolean).length;
  const repsMode=src.mode==="reps";
  const sets=checks.map((done,i)=>({
    index:i,
    planned:{
      sec: repsMode ? null : (src.sec!=null ? src.sec : null),
      reps: repsMode ? (src.reps!=null ? src.reps : null) : null,
      perSide: !!src.perSide
    },
    actual:{done:!!done, skipped:!done},
    loggedAt: src.at||null
  }));
  return {
    exerciseId: src.exerciseId||null,
    name: src.name||"",
    planned:{
      sets: src.sets!=null ? src.sets : checks.length,
      mode: repsMode ? "reps" : "hold",
      sec: src.sec!=null ? src.sec : null,
      reps: src.reps!=null ? src.reps : null,
      perSide: !!src.perSide
    },
    actual:{doneSets:doneN, done:doneN>0, skipped:doneN===0},
    sets,
    loggedAt: src.at||null
  };
}

/* Accept a coach plan document. Returns null when it should not replace
   the built-in week (missing blocks, or nothing we know how to run). */
function normalizePlan(raw){
  if(!raw || typeof raw!=="object" || !Array.isArray(raw.blocks)) return null;
  const blocks=[];
  for(const b of raw.blocks){
    if(!b || typeof b!=="object") continue;
    let type=String(b.type==null?"":b.type).trim().toLowerCase();
    if(type==="prehab") type="stretch";
    /* A stretch block titled exactly "Core" is core work. New plans should
       send type "core"; older Core blocks still run, just not as stretches. */
    if(type==="stretch" && /^core$/i.test(String(b.title||b.name||"").trim())) type="core";
    if(type!=="lift" && type!=="stretch" && type!=="core" && type!=="cardio" && type!=="skill") continue;
    const block=Object.assign({}, b, {type});
    if(type==="lift"){
      if(!block.exerciseId || !Array.isArray(block.sets) || !block.sets.length) continue;
      block.sets=block.sets.map(s=>{
        const reps=s && s.reps!=null ? Number(s.reps) : null;
        return {
          weight: s && s.weight!=null && s.weight!=="" ? Number(s.weight) : null,
          repsLo: s && s.repsLo!=null ? Number(s.repsLo) : reps,
          repsHi: s && s.repsHi!=null ? Number(s.repsHi) : reps,
          restSec: s && s.restSec!=null ? Number(s.restSec) : (block.restSec!=null ? Number(block.restSec) : null),
          note: (s && s.note) || ""
        };
      });
      block.swaps=Array.isArray(block.swaps) ? block.swaps.filter(sw=>sw && sw.exerciseId) : [];
    } else if(type==="stretch" || type==="core"){
      let items=Array.isArray(block.items) ? block.items.slice() : null;
      if(!items || !items.length){
        if(!block.exerciseId && !block.name && !block.title) continue;
        items=[{
          exerciseId:block.exerciseId, name:block.name||block.title||"",
          mode:block.mode, sets:block.sets!=null?block.sets:block.holds,
          sec:block.sec, seconds:block.seconds, duration:block.duration,
          hold:block.hold, time:block.time, reps:block.reps,
          perSide:block.perSide, note:block.note||""
        }];
      }
      block.items=items.map(it=>normalizeMoveItem(it, block)).filter(it=>it.exerciseId || it.name);
      if(!block.items.length) continue;
    } else if(type==="cardio"){
      block.minutes = Number(block.minutes||block.min||0);
      block.exerciseId = block.exerciseId || null;
      block.name = block.name || "Cardio";
    } else if(type==="skill"){
      if(block.mode!=="timed" && block.mode!=="made"){
        block.mode = block.seconds!=null ? "timed" : "made";
      }
      block.exerciseId = block.exerciseId || null;
      if(!block.exerciseId && !block.name) continue;
      block.name = block.name || block.exerciseId;
      if(block.mode==="made") block.targetMakes = block.targetMakes!=null ? Number(block.targetMakes) : null;
      if(block.mode==="timed") block.seconds = block.seconds!=null ? Number(block.seconds) : null;
    }
    blocks.push(block);
  }
  if(!blocks.length) return null;
  const status = ["published","started","completed","skipped"].includes(raw.status) ? raw.status : "published";
  return {
    date: raw.date || null,
    title: raw.title || "COACH PLAN",
    deload: !!raw.deload,
    notes: raw.notes || "",
    status,
    blocks
  };
}

function buildPlanSession(plan, nowIso){
  const now=nowIso||new Date().toISOString();
  const norm=normalizePlan(plan);
  if(!norm) return null;
  const blocks=norm.blocks.map((b,bi)=>{
    const block={type:b.type, exerciseId:b.exerciseId||null, name:b.name||"", note:b.notes||b.note||"", _i:bi};
    if(b.type==="lift"){
      block.restSec=b.restSec!=null?b.restSec:null;
      block.notes=b.notes||"";
      block.swaps=(b.swaps||[]).map(sw=>({exerciseId:sw.exerciseId, name:sw.name||"", note:sw.note||"", sets:sw.sets||null}));
      block.swappedFrom=null;
      block.sets=(b.sets||[]).map(s=>{
        const hi=s.repsHi!=null?s.repsHi:(s.repsLo!=null?s.repsLo:0);
        return {
          plannedW:s.weight!=null?s.weight:null,
          w:s.weight!=null?s.weight:0,
          plannedLo:s.repsLo!=null?s.repsLo:null,
          plannedHi:s.repsHi!=null?s.repsHi:null,
          r:hi||0,
          restSec:s.restSec!=null?s.restSec:null,
          note:s.note||"",
          done:false, skipped:false, at:null
        };
      });
    } else if(b.type==="stretch" || b.type==="core"){
      block.title=b.title||b.name||(b.type==="core"?"CORE":"PREHAB");
      block.items=(b.items||[]).map(it=>({
        exerciseId:it.exerciseId, name:it.name||"", mode:it.mode, sets:it.sets,
        sec:it.sec, reps:it.reps, perSide:!!it.perSide, note:it.note||"",
        checks:Array.from({length:it.sets}, ()=>false), at:null
      }));
    } else if(b.type==="cardio"){
      block.name=b.name||"Cardio";
      block.minutes=b.minutes||0;
      block.note=b.note||"";
      block.actualMin=b.minutes||0;
      block.done=false; block.skipped=false; block.at=null;
    } else if(b.type==="skill"){
      block.name=b.name||b.exerciseId||"Skill";
      block.mode=b.mode;
      block.targetMakes=b.targetMakes!=null?b.targetMakes:null;
      block.seconds=b.seconds!=null?b.seconds:null;
      block.note=b.note||"";
      block.makes=0; block.attempts=0; block.actualSec=b.seconds||0;
      block.done=false; block.skipped=false; block.at=null;
    }
    return block;
  });
  return {
    kind:"plan", source:"bot", planDate:norm.date, title:norm.title,
    notes:norm.notes||"", deload:!!norm.deload, startedAt:now, blocks
  };
}

const WEEKDAY_SHORT=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const MONTH_SHORT=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const WORKOUT_NAME_MAP=[
  [/^lower a\s*-\s*squat$/i, "Legs (squat day)"],
  [/^lower\s*\(\s*squat focus\s*\)$/i, "Legs (squat day)"],
  [/^lower b\s*-\s*hinge$/i, "Legs (deadlift day)"],
  [/^lower\s*-\s*hinge$/i, "Legs (deadlift day)"],
  [/^upper push$/i, "Chest, shoulders & triceps"],
  [/^upper pull\s*\+\s*shoulders$/i, "Back, biceps & shoulders"],
  [/^conditioning\s*\+\s*basketball\s*\+\s*core$/i, "Cardio, basketball & abs"]
];

function parseIsoDate(iso){
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(iso||"");
  if(!m) return null;
  return Date.UTC(+m[1], +m[2]-1, +m[3]);
}
function formatIsoDate(ms){
  const d=new Date(ms);
  const y=d.getUTCFullYear();
  const mo=String(d.getUTCMonth()+1).padStart(2,"0");
  const da=String(d.getUTCDate()).padStart(2,"0");
  return y+"-"+mo+"-"+da;
}
function addIsoDays(iso, n){
  const ms=parseIsoDate(iso);
  if(ms==null || !isFinite(n)) return "";
  return formatIsoDate(ms + Math.trunc(n)*864e5);
}
function mondayIndex(iso){
  const ms=parseIsoDate(iso);
  if(ms==null) return 0;
  const sun0=new Date(ms).getUTCDay();
  return sun0===0 ? 6 : sun0-1;
}
function monthDay(iso){
  const ms=parseIsoDate(iso);
  if(ms==null) return "";
  const d=new Date(ms);
  return MONTH_SHORT[d.getUTCMonth()]+" "+d.getUTCDate();
}

/* Old coach titles stay readable after the names in Firestore change.
   "Ramp-in ·" is a phase label, not the workout. */
function friendlyWorkoutName(title){
  let s=String(title==null?"":title).replace(/\s+/g," ").trim();
  s=s.replace(/^ramp-in\s*[·•|:–—-]\s*/i,"").trim();
  if(!s) return "";
  const key=s.replace(/[–—]/g,"-").replace(/\s+/g," ").trim();
  if(/^rest$/i.test(key)) return "Rest";
  for(let i=0;i<WORKOUT_NAME_MAP.length;i++){
    if(WORKOUT_NAME_MAP[i][0].test(key)) return WORKOUT_NAME_MAP[i][1];
  }
  return s;
}

function programRange(program){
  if(!program || typeof program!=="object") return null;
  const start=program.startDate;
  const weeks=Number(program.weeks);
  if(typeof start==="string" && parseIsoDate(start)!=null && isFinite(weeks) && weeks>0){
    return {start:start, end:addIsoDays(start, Math.round(weeks)*7)};
  }
  const dates=[];
  const days=Array.isArray(program.days)?program.days:[];
  for(let i=0;i<days.length;i++){
    const d=days[i] && days[i].date;
    if(parseIsoDate(d)!=null) dates.push(d);
  }
  if(!dates.length) return null;
  dates.sort();
  return {start:dates[0], end:addIsoDays(dates[dates.length-1], 1)};
}
function programTitle(program, date){
  const days=program && Array.isArray(program.days) ? program.days : [];
  let title="";
  for(let i=0;i<days.length;i++){
    if(days[i] && days[i].date===date) title=days[i].title||"";
  }
  return title;
}

/* Today plus the next six days. A published plan wins, then a coach
   program day inside the program's range, then the standard week.
   A date inside the program with nothing written is a rest day. */
function weekAhead(opts){
  const today=opts && opts.today;
  const plans=opts && opts.plans || {};
  const program=opts && opts.program || null;
  const weekNames=opts && opts.weekNames || [];
  const doneDate=opts && opts.doneDate || "";
  const range=programRange(program);
  const rows=[];
  if(parseIsoDate(today)==null) return rows;
  for(let i=0;i<7;i++){
    const date=addIsoDays(today, i);
    const wd=mondayIndex(date);
    const plan=plans && plans[date];
    const hasPlan=!!(plan && typeof plan==="object");
    let name="";
    let planStatus="";
    let source="week";
    if(hasPlan){
      planStatus=plan.status||"";
      name=friendlyWorkoutName(plan.title)||"Training";
      source="plan";
    } else if(range && date>=range.start && date<range.end){
      const raw=programTitle(program, date);
      if(raw){
        name=friendlyWorkoutName(raw)||"Training";
        source="program";
      } else {
        name="Rest";
        source="rest";
      }
    } else {
      const raw=weekNames[wd]||"";
      name=raw ? (friendlyWorkoutName(raw)||"Rest") : "Rest";
      if(name==="Rest") source="rest";
    }
    const isToday=date===today;
    let status="UPCOMING";
    if(name==="Rest") status="REST";
    else if(planStatus==="completed" || planStatus==="skipped" || (isToday && doneDate===date)) status="DONE";
    else if(isToday) status="TODAY";
    rows.push({
      date:date,
      today:isToday,
      label:isToday ? "Today · "+WEEKDAY_SHORT[wd] : WEEKDAY_SHORT[wd],
      when:monthDay(date),
      name:name,
      status:status,
      wd:wd,
      source:source
    });
  }
  return rows;
}

/* Daily quest ramp. Levels move once a week, and only after a week with
   at least 4 clears. The first week is anchored on 2026-10-29. */
const QUEST_START="2026-10-29";

function questCurve(profile){
  const p=profile||{};
  const oldBase=Number(p.repBase)||50;
  const oldCap=Number(p.repCap)||100;
  const repCap=Math.min(100, oldCap);
  const repStart=Math.max(1, Math.min(repCap, Math.round(15*oldBase/50)));
  const repStep=Math.max(1, Math.round(5*oldBase/50));
  const timed=(Array.isArray(p.timed)?p.timed:[]).map(tm=>{
    const base=Number(tm.base)||0;
    const cap=Math.min(30, Number(tm.cap)||30);
    const start=Math.max(1, Math.min(cap, Math.round(5*base/15)));
    const step=Math.max(1, Math.round(base/15));
    return {kind:tm.kind||"timed", name:tm.n||"Timed", start, step, cap, dist:!!tm.dist};
  });
  return {reps:{start:repStart, step:repStep, cap:repCap}, timed};
}

function blankQuest(startDate){
  const start=parseIsoDate(startDate)?startDate:QUEST_START;
  return {
    startDate:start,
    pace:"standard",
    reps:null,
    timed:{},
    clears:[],
    settledThrough:addIsoDays(start, -1)
  };
}
function cloneQuest(raw){
  const src=raw && typeof raw==="object" ? raw : blankQuest();
  const start=parseIsoDate(src.startDate)?src.startDate:QUEST_START;
  const timed={};
  if(src.timed && typeof src.timed==="object"){
    for(const k of Object.keys(src.timed)){
      const n=Number(src.timed[k]);
      if(isFinite(n)) timed[k]=n;
    }
  }
  const clears=Array.isArray(src.clears) ? src.clears.filter(d=>parseIsoDate(d)!=null) : [];
  return {
    startDate:start,
    pace:"standard",
    reps:src.reps==null || src.reps==="" || !isFinite(Number(src.reps)) ? null : Number(src.reps),
    timed,
    clears,
    settledThrough:parseIsoDate(src.settledThrough)?src.settledThrough:addIsoDays(start, -1)
  };
}
function clampLevel(n, cap){
  const v=Math.round(Number(n));
  if(!isFinite(v)) return 1;
  return Math.max(1, Math.min(cap, v));
}
function settleQuest(raw, today, curve){
  const q=cloneQuest(raw);
  if(!curve || !curve.reps) return q;
  if(q.reps==null) q.reps=curve.reps.start;
  q.reps=clampLevel(q.reps, curve.reps.cap);
  for(const t of curve.timed){
    if(q.timed[t.kind]==null) q.timed[t.kind]=t.start;
    q.timed[t.kind]=clampLevel(q.timed[t.kind], t.cap);
  }
  if(parseIsoDate(today)==null || today<q.startDate) return q;
  let weekStart=q.startDate;
  for(let guard=0; guard<520; guard++){
    const weekEnd=addIsoDays(weekStart, 6);
    if(!weekEnd || weekEnd>=today) break;
    if(q.settledThrough<weekEnd){
      let n=0;
      for(const d of q.clears) if(d>=weekStart && d<=weekEnd) n++;
      if(n>=4){
        q.reps=clampLevel(q.reps+curve.reps.step, curve.reps.cap);
        for(const t of curve.timed){
          const cur=q.timed[t.kind]==null?t.start:q.timed[t.kind];
          q.timed[t.kind]=clampLevel(cur+t.step, t.cap);
        }
      }
      q.settledThrough=weekEnd;
    }
    weekStart=addIsoDays(weekStart, 7);
  }
  return q;
}
function recordQuestClear(raw, date, curve){
  const q=settleQuest(raw, date, curve);
  if(parseIsoDate(date) && date>=q.startDate && q.clears.indexOf(date)<0) q.clears.push(date);
  q.clears=q.clears.filter(d=>d>=q.startDate).sort();
  if(q.clears.length>120) q.clears=q.clears.slice(-120);
  return q;
}
function nudgeQuest(raw, curve, dir){
  const q=cloneQuest(raw);
  const sign=dir<0?-1:1;
  if(!curve || !curve.reps) return q;
  if(q.reps==null) q.reps=curve.reps.start;
  q.reps=clampLevel(q.reps+sign*curve.reps.step, curve.reps.cap);
  for(const t of curve.timed){
    const cur=q.timed[t.kind]==null?t.start:q.timed[t.kind];
    q.timed[t.kind]=clampLevel(cur+sign*t.step, t.cap);
  }
  return q;
}
function restartQuest(today, curve){
  const start=parseIsoDate(today)?today:QUEST_START;
  const q=blankQuest(start);
  q.reps=curve && curve.reps ? curve.reps.start : 15;
  q.timed={};
  for(const t of (curve && curve.timed)||[]) q.timed[t.kind]=t.start;
  return q;
}
function questStatus(quest, today, curve){
  const q=quest||blankQuest();
  const startMs=parseIsoDate(q.startDate);
  const todayMs=parseIsoDate(today);
  const week=(startMs==null || todayMs==null || today<q.startDate)
    ? 0
    : Math.floor((todayMs-startMs)/864e5/7)+1;
  const timed=(curve.timed||[]).map(t=>({
    kind:t.kind, name:t.name,
    value:q.timed && q.timed[t.kind]!=null ? q.timed[t.kind] : t.start
  }));
  const nextTimed=(curve.timed||[]).map(t=>({
    kind:t.kind, name:t.name,
    value:Math.min(t.cap, (q.timed && q.timed[t.kind]!=null ? q.timed[t.kind] : t.start)+t.step)
  }));
  const reps=q.reps==null ? curve.reps.start : q.reps;
  const nextReps=Math.min(curve.reps.cap, reps+curve.reps.step);
  const atCap=nextReps===reps && nextTimed.every((t,i)=>t.value===timed[i].value);
  return {week, startDate:q.startDate, reps, nextReps, timed, nextTimed, atCap};
}

function previewText(v){
  return v==null ? "" : String(v).trim();
}
function previewWeightText(w){
  if(w==null || w==="" || !isFinite(Number(w))) return "BW";
  const n=Number(w);
  return n<0 ? Math.abs(n)+" lb assist" : n+" lb";
}
function previewRepText(s){
  const reps=s && s.reps!=null ? s.reps : null;
  const lo=s && s.repsLo!=null ? s.repsLo : reps;
  const hi=s && s.repsHi!=null ? s.repsHi : reps;
  if(lo==null && hi==null) return "";
  if(lo!=null && hi!=null && Number(lo)!==Number(hi)) return lo+"–"+hi;
  return String(hi!=null ? hi : lo);
}
function previewSide(s){
  if(!s) return "";
  if(s.perArm || s.per==="arm" || s.per==="per arm") return "per arm";
  if(s.perSide || s.per==="side" || s.per==="per side") return "per side";
  if(typeof s.per==="string" && previewText(s.per)) return previewText(s.per);
  return "";
}
function isWarmupSet(s){
  if(!s || typeof s!=="object") return false;
  if(s.warmup || s.warmUp || s.wu || s.isWarmup) return true;
  const kind=previewText(s.kind||s.role||s.tag).toLowerCase();
  if(kind==="warmup" || kind==="warm-up" || kind==="warm up") return true;
  return /warm[\s-]?up/i.test(previewText(s.note));
}
/* Work sets that share a weight, rep range, and side collapse to
   "2 × 8 @ 95 lb". Warm-up sets stay out of that count. */
function compactLiftValue(sets){
  const list=(Array.isArray(sets)?sets:[]).filter(s=>s && typeof s==="object");
  const warm=list.filter(isWarmupSet);
  const work=list.filter(s=>!isWarmupSet(s));
  const use=work.length ? work : list;
  const groups=[];
  for(let i=0;i<use.length;i++){
    const s=use[i];
    const reps=previewRepText(s);
    const weight=previewWeightText(s.weight);
    const side=previewSide(s);
    const key=reps+"|"+weight+"|"+side;
    const last=groups[groups.length-1];
    if(last && last.key===key) last.n++;
    else groups.push({key:key, n:1, reps:reps, weight:weight, side:side});
  }
  const main=groups.map(g=>{
    const dose=g.reps ? g.n+" × "+g.reps+" @ "+g.weight : g.n+" @ "+g.weight;
    return g.side ? dose+" · "+g.side : dose;
  }).join(" · ");
  if(!work.length || !warm.length) return main || "—";
  const weights=[];
  for(let i=0;i<warm.length;i++){
    const w=previewWeightText(warm[i].weight);
    if(weights.indexOf(w)<0) weights.push(w);
  }
  return main+" · warm-up "+weights.join(", ");
}
function stretchItems(b){
  if(Array.isArray(b.items) && b.items.length) return b.items.filter(it=>it && typeof it==="object");
  if(b && (previewText(b.name) || previewText(b.exerciseId) || b.sec!=null || b.reps!=null || b.perSide)) return [b];
  return [];
}
function stretchMoveCount(b){
  const items=stretchItems(b);
  if(items.length) return items.length;
  if(previewText(b && b.title)) return 1;
  return 0;
}
/* perSide means every set is done on each side, not "set 1 is the left leg". */
function itemIsPerSide(it){
  if(!it) return false;
  if(it.perSide) return true;
  const per=previewText(it.per).toLowerCase();
  return per==="side" || per==="per side" || per==="each side";
}
function itemRepsMode(it){
  return it.mode==="reps" || (it.reps!=null && it.mode!=="hold" && it.sec==null);
}
function setSideLabel(it){
  if(!it) return "";
  const per=itemIsPerSide(it);
  if(itemRepsMode(it)){
    const n=it.reps!=null ? it.reps : 0;
    return per ? n+" / side" : n+" reps";
  }
  const n=it.sec!=null ? it.sec : 0;
  return per ? n+"s / side" : n+"s";
}
function itemSideDose(it){
  if(!it) return "";
  const norm=(it.mode==="reps" || it.mode==="hold") && typeof it.sets==="number" ? it : normalizeMoveItem(it);
  const sets=Math.max(1, Number(norm.sets)||1);
  return sets+" × "+setSideLabel(norm);
}
function movesLabel(n){
  return n+" "+(n===1 ? "move" : "moves");
}
/* A short activity word ("easy bike") belongs in the row label.
   A sentence stays off the row — plan notes get one muted line instead. */
function activityPhrase(note){
  const t=previewText(note);
  if(!t || t.length>28 || /[.!?]/.test(t)) return "";
  return t;
}
function previewMinutes(b){
  if(b.minutes!=null && b.minutes!=="") return b.minutes;
  if(b.min!=null && b.min!=="") return b.min;
  return 0;
}
function previewDuration(seconds){
  const n=Number(seconds);
  if(!isFinite(n) || n<=0) return "";
  if(n%60===0) return (n/60)+" min";
  if(n>60) return Math.floor(n/60)+" min "+(n%60)+"s";
  return n+"s";
}
function previewNoteLine(notes){
  const t=previewText(notes).replace(/\s+/g," ");
  if(t.length<=90) return t;
  const cut=t.slice(0,87);
  const sp=cut.lastIndexOf(" ");
  return (sp>40 ? cut.slice(0,sp) : cut).replace(/[.,;:\s]+$/,"")+"…";
}
/* One compact row per block. Lifts keep work-set weight, reps, and
   per-arm / per-side. Stretch blocks collapse to a move count. */
function previewRow(b){
  if(!b || typeof b!=="object") return null;
  const type=b.type==="prehab" ? "stretch" : (b.type||"block");
  const optional=!!b.optional;
  if(type==="lift"){
    return {
      name:previewText(b.name)||previewText(b.exerciseId)||"Lift",
      value:compactLiftValue(b.sets)
    };
  }
  if(type==="stretch" || type==="core"){
    const items=stretchItems(b);
    const name=previewText(b.title)||previewText(b.name)||(type==="core"?"Core":"Prehab");
    const value=items.length===1
      ? itemSideDose(items[0])+(optional?" · optional":"")
      : movesLabel(items.length)+(optional?" · optional":"");
    return {name:name, value:value};
  }
  if(type==="cardio"){
    const name=previewText(b.name)||"Cardio";
    const act=activityPhrase(b.note);
    return {name:act ? name+": "+act : name, value:previewMinutes(b)+" min"};
  }
  if(type==="skill"){
    const timed=b.mode==="timed" || (b.seconds!=null && b.mode!=="made");
    let value=timed
      ? (previewDuration(b.seconds)||"timed")
      : (b.targetMakes!=null ? b.targetMakes+" makes" : "makes");
    if(optional) value+=" · optional";
    return {name:previewText(b.name)||previewText(b.exerciseId)||"Skill", value:value};
  }
  const name=previewText(b.name)||previewText(b.title)||type;
  const act=activityPhrase(b.note);
  return {name:name, value:act||(optional?"optional":"—")};
}
/* Later unfinished sets that still carry the edited set's old weight follow it.
   Completed sets stay as logged. Sets before the edit stay put. */
function sameLoad(a, b){
  const x=Number(a), y=Number(b);
  return isFinite(x) && isFinite(y) && x===y;
}
function cascadeWeight(sets, index, next){
  if(!Array.isArray(sets) || !sets[index]) return 0;
  const old=sets[index].w;
  if(!sameLoad(old, old) || sameLoad(old, next)) {
    if(sets[index] && !sameLoad(old, next) && isFinite(Number(next))) sets[index].w=next;
    return 0;
  }
  let n=0;
  for(let j=index+1; j<sets.length; j++){
    const s=sets[j];
    if(!s || s.done) continue;
    if(sameLoad(s.w, old)){ s.w=next; n++; }
  }
  sets[index].w=next;
  return n;
}

/* The menu always offers the plan's original exercise once you've left it. */
function swapMenu(block){
  if(!block) return [];
  const cur=block.exerciseId;
  const out=[];
  const orig=block.original;
  if(orig && orig.exerciseId && orig.exerciseId!==cur){
    out.push({exerciseId:orig.exerciseId, name:orig.name||orig.exerciseId, note:"", revert:true});
  }
  const swaps=Array.isArray(block.swaps)?block.swaps:[];
  for(let i=0;i<swaps.length;i++){
    const sw=swaps[i];
    if(!sw || !sw.exerciseId || sw.exerciseId===cur) continue;
    if(out.some(x=>x.exerciseId===sw.exerciseId)) continue;
    out.push({exerciseId:sw.exerciseId, name:sw.name||sw.exerciseId, note:sw.note||"", revert:false});
  }
  return out;
}
function applySwap(block, choice){
  if(!block || !choice || !choice.exerciseId) return block;
  if(!block.original) block.original={exerciseId:block.exerciseId, name:block.name||"", note:""};
  block.exerciseId=choice.exerciseId;
  block.name=choice.name||choice.exerciseId;
  block.swappedFrom = block.original && block.exerciseId!==block.original.exerciseId
    ? block.original.exerciseId : null;
  const note=previewText(choice.note);
  if(note && String(block.notes||"").indexOf(note)<0){
    block.notes=((block.notes?block.notes+" ":"")+note).trim();
  }
  return block;
}

const COACH_QUESTIONS=[
  "How did the workout feel overall?",
  "Anything feel too easy or too heavy?",
  "Any pain, tightness or discomfort? Where?",
  "Did you change or swap anything?",
  "Energy, sleep or food today?",
  "Anything else for your coach?"
];
function coachNotes(answers){
  const notes={};
  const list=Array.isArray(answers)?answers:[];
  for(let i=0;i<COACH_QUESTIONS.length;i++){
    const raw=list[i]==null?"":list[i];
    notes[COACH_QUESTIONS[i]]=String(raw).replace(/\s+/g," ").trim();
  }
  return notes;
}
function notesPlain(notes){
  if(notes==null) return "";
  if(typeof notes==="string") return notes.trim();
  if(typeof notes!=="object") return "";
  const lines=[];
  const keys=Object.keys(notes);
  for(let i=0;i<keys.length;i++){
    const a=String(notes[keys[i]]==null?"":notes[keys[i]]).trim();
    if(a) lines.push(keys[i]+" "+a);
  }
  return lines.join("\n");
}

/* Calendar day of an instant in an IANA zone. en-CA parts stay YYYY-MM-DD
   even when the zone is behind UTC (America/Toronto around midnight). */
function localIsoDate(input, timeZone){
  const d=input instanceof Date ? input : new Date(input);
  if(!isFinite(d.getTime())) return "";
  let tz=timeZone;
  if(!tz){
    try{ tz=Intl.DateTimeFormat().resolvedOptions().timeZone; }catch(e){ tz="UTC"; }
  }
  try{
    const parts=new Intl.DateTimeFormat("en-CA",{
      timeZone:tz, year:"numeric", month:"2-digit", day:"2-digit"
    }).formatToParts(d);
    let y="", m="", day="";
    for(let i=0;i<parts.length;i++){
      const p=parts[i];
      if(p.type==="year") y=p.value;
      else if(p.type==="month") m=p.value;
      else if(p.type==="day") day=p.value;
    }
    if(y.length===4 && m && day) return y+"-"+String(m).padStart(2,"0")+"-"+String(day).padStart(2,"0");
  }catch(e){}
  return "";
}
function formatDayLabel(iso){
  const ms=parseIsoDate(iso);
  if(ms==null) return "";
  const d=new Date(ms);
  return WEEKDAY_SHORT[mondayIndex(iso)]+" "+MONTH_SHORT[d.getUTCMonth()]+" "+d.getUTCDate();
}
/* Coach planDate is already the training day. Otherwise use the local
   calendar day of startedAt, not the UTC date. */
function sessionStartDay(session, timeZone){
  if(!session || typeof session!=="object") return "";
  if(parseIsoDate(session.planDate)!=null) return session.planDate;
  if(session.startedAt) return localIsoDate(session.startedAt, timeZone);
  return "";
}
function sessionHasLoggedWork(session){
  if(!session || typeof session!=="object") return false;
  const blocks=Array.isArray(session.blocks)?session.blocks:[];
  for(let i=0;i<blocks.length;i++){
    const b=blocks[i];
    if(!b) continue;
    if(b.type==="lift" && (b.sets||[]).some(s=>s && s.done && !s.skipped)) return true;
    if((b.type==="stretch" || b.type==="core") && (b.items||[]).some(it=>it && (it.checks||[]).some(Boolean))) return true;
    if((b.type==="cardio" || b.type==="skill") && b.done && !b.skipped) return true;
  }
  const entries=session.entries;
  if(entries && typeof entries==="object"){
    const ids=Object.keys(entries);
    for(let i=0;i<ids.length;i++){
      const ent=entries[ids[i]];
      if(ent && (ent.sets||[]).some(s=>s && s.done && !s.skipped)) return true;
    }
  }
  if(session.timerDone || session.subDone) return true;
  return false;
}
/* A session that started on an earlier local day is stored under that day.
   Same-day sessions, and ones we cannot date, stay on today. */
function finishFileDate(session, today, timeZone){
  const start=sessionStartDay(session, timeZone);
  if(start && today && start<today) return start;
  return today||start||"";
}
function nextLastDone(current, fileDate){
  if(parseIsoDate(fileDate)==null) return current||null;
  if(parseIsoDate(current)==null) return fileDate;
  return fileDate>current ? fileDate : current;
}
function sessionDisplayName(session){
  if(!session) return "Workout";
  const named=session.title||session.name;
  if(named && String(named).trim()) return String(named).trim();
  if(session.kind==="cardio") return "Endurance";
  if(session.kind==="rec" || session.kind==="stretch" || session.kind==="rbonus") return "Recovery";
  return "Workout";
}
function fileToast(title, iso){
  const name=String(title||"Workout").trim()||"Workout";
  const when=formatDayLabel(iso)||iso||"";
  return "Filed your unfinished "+name+" workout under "+when;
}
function rollDailyState(daily, today){
  if(!daily || typeof daily!=="object") return null;
  const next=Object.assign({}, daily);
  next.parts=Array.isArray(daily.parts)?daily.parts.slice():[];
  if(parseIsoDate(today)!=null && next.todayD!==today){
    next.todayD=today;
    next.parts=next.parts.map(()=>0);
  }
  return next;
}
/* What the gate should do for one device state. Does not mutate `state`.
   A signed-in athlete with no confirmed plan for today gets "loading" or
   "hold", never the built-in program. */
function reviewDay(state){
  const s=state||{};
  const today=s.today||"";
  const tz=s.timeZone||"America/Toronto";
  const signedIn=!!s.signedIn;
  const authPending=!!s.authPending;
  const original=s.session||null;
  let session=original;
  let lastDone=s.lastDone||null;
  let sessionAction="none";
  let fileDate="";
  let toast="";
  let markPlan="";
  if(session){
    const start=sessionStartDay(session, tz);
    if(start && today && start<today){
      if(sessionHasLoggedWork(session)){
        sessionAction="file";
        fileDate=start;
        lastDone=nextLastDone(lastDone, fileDate);
        toast=fileToast(sessionDisplayName(session), fileDate);
        if(session.source==="bot" || session.kind==="plan") markPlan=session.planDate||fileDate;
      } else {
        sessionAction="discard";
      }
      session=null;
    }
  }
  const plan=s.plan && typeof s.plan==="object" ? s.plan : null;
  const planIsToday=!!(plan && plan.date===today);
  const listened=s.listenedDate||"";
  const needsRelisten=signedIn && listened!==today;
  const planReady=s.planReady!==false;
  const planError=!!s.planError;
  const openPlan=planIsToday && plan.status!=="completed" && plan.status!=="skipped" && lastDone!==today;
  const cleared=lastDone===today || (planIsToday && (plan.status==="completed" || plan.status==="skipped"));
  let gate="fallback";
  if(session) gate="raid";
  else if(openPlan) gate="plan";
  else if(authPending && !planIsToday) gate="loading";
  else if(signedIn && needsRelisten && !planIsToday) gate="loading";
  else if(signedIn && !planReady && !planIsToday) gate="loading";
  else if(signedIn && planError && !planIsToday) gate="hold";
  else if(cleared && (planIsToday || lastDone===today)) gate="done";
  return {
    sessionAction:sessionAction,
    fileDate:fileDate,
    finishDate:original ? finishFileDate(original, today, tz) : "",
    lastDone:lastDone,
    session:session,
    needsRelisten:needsRelisten,
    gate:gate,
    canStart:gate==="plan",
    toast:toast,
    markPlan:markPlan,
    daily:rollDailyState(s.daily, today)
  };
}

function normQuestId(id){
  return String(id||"").toLowerCase().replace(/[^a-z0-9]/g,"");
}
/* Ids the bot should use so workout reps land on the daily quest.
   A matching display name counts too, so a new id still works. */
function questKind(exerciseId, name){
  const id=normQuestId(exerciseId);
  const nm=String(name||"").toLowerCase();
  const has=list=>list.indexOf(id)>=0;
  if(has(["plank","frontplank","forearmplank"]) || /\bplank\b/.test(nm)) return "plank";
  if(has(["pushup","pushups","pu","kneepush","kneepu","kneepushup","inclinepu","inclinepushup","jpush","awpu","wallpu","wallpushup","wallpushups"]) || /push-?\s?ups?/.test(nm)) return "push";
  if(has(["situp","situps","crunch","crunches"]) || /sit-?\s?ups?|\bcrunches?\b/.test(nm)) return "sit";
  if(has(["bridge","glutebridge","gbridge","hipbridge"]) || /glute bridges?|hip bridges?/.test(nm)) return "bridge";
  if(has(["sitstand","sittostand","sts"]) || /sit-?\s?to-?\s?stands?/.test(nm)) return "sts";
  if(has(["bwsquat","airsquat","bw-squat","bodyweightsquat","squatbw"]) || /bodyweight squats?|air squats?/.test(nm)) return "squat";
  if(has(["run","jog","treadmill","outdoorrun","easyrun"]) || (/\brun(?:ning)?\b|\bjog(?:ging)?\b/.test(nm) && !/\bbike\b|\brow\b/.test(nm))) return "run";
  if(has(["walk","briskwalk"]) || (/\bwalk(?:ing)?\b/.test(nm) && !/\bfarmer\b/.test(nm))) return "walk";
  return "";
}
function repSlot(profile, kind){
  const reps=profile && Array.isArray(profile.reps) ? profile.reps : [];
  const re = kind==="push" ? /push/i
    : kind==="sit" ? /sit-?\s?up|crunch/i
    : kind==="squat" ? /squat/i
    : kind==="bridge" ? /bridge/i
    : kind==="sts" ? /sit-?\s?to-?\s?stand/i
    : null;
  if(!re) return -1;
  for(let i=0;i<reps.length;i++) if(re.test(String(reps[i]||""))) return i;
  return -1;
}
function timedSlot(profile, kind){
  const reps=profile && Array.isArray(profile.reps) ? profile.reps.length : 0;
  const timed=profile && Array.isArray(profile.timed) ? profile.timed : [];
  for(let i=0;i<timed.length;i++){
    const name=String(timed[i] && timed[i].n || "").toLowerCase();
    const k=timed[i] && timed[i].kind || "";
    if(kind==="plank" && (k==="plank" || /plank/.test(name))) return reps+i;
    if(kind==="run" && /run|jog/.test(name)) return reps+i;
    if(kind==="walk" && /walk/.test(name)) return reps+i;
  }
  return -1;
}
function pushCredit(merged, profile, kind, amount, unit){
  if(!(amount>0)) return;
  const idx=unit==="min" ? timedSlot(profile, kind) : repSlot(profile, kind);
  if(idx<0) return;
  merged[idx]=(merged[idx]||0)+amount;
}
/* Reps and running minutes from a logged plan, keyed to this profile's quest. */
function questCredits(profile, blocks){
  const merged={};
  const list=Array.isArray(blocks)?blocks:[];
  for(let i=0;i<list.length;i++){
    const b=list[i];
    if(!b) continue;
    if(b.type==="lift"){
      const kind=questKind(b.exerciseId, b.name);
      if(!kind || kind==="run" || kind==="walk" || kind==="plank") continue;
      let reps=0;
      const sets=Array.isArray(b.sets)?b.sets:[];
      for(let s=0;s<sets.length;s++) if(sets[s] && sets[s].done) reps+=Number(sets[s].r)||0;
      pushCredit(merged, profile, kind, reps, "reps");
    } else if(b.type==="stretch" || b.type==="core"){
      const items=Array.isArray(b.items)?b.items:[];
      for(let j=0;j<items.length;j++){
        const it=items[j];
        if(!it) continue;
        const kind=questKind(it.exerciseId, it.name);
        if(!kind) continue;
        const checks=Array.isArray(it.checks)?it.checks:[];
        const done=checks.filter(Boolean).length;
        if(!done) continue;
        if(itemRepsMode(it) && kind!=="plank" && kind!=="run" && kind!=="walk"){
          const each=(Number(it.reps)||0)*(itemIsPerSide(it)?2:1);
          pushCredit(merged, profile, kind, done*each, "reps");
        } else if(kind==="plank"){
          const sec=done*(Number(it.sec)||0);
          pushCredit(merged, profile, "plank", Math.round(sec/60), "min");
        }
      }
    } else if(b.type==="cardio" && b.done && !b.skipped){
      const kind=questKind(b.exerciseId, b.name);
      if(kind!=="run" && kind!=="walk") continue;
      const mins=Number(b.actualMin!=null ? b.actualMin : b.minutes)||0;
      pushCredit(merged, profile, kind, mins, "min");
    }
  }
  return Object.keys(merged).map(k=>({index:Number(k), amount:merged[k]}));
}

function planPreview(raw){
  if(!raw || typeof raw!=="object") return null;
  const rows=(Array.isArray(raw.blocks)?raw.blocks:[]).map(previewRow).filter(Boolean);
  return {
    title:friendlyWorkoutName(previewText(raw.title))||previewText(raw.title)||"Coach plan",
    notes:previewNoteLine(raw.notes),
    rows:rows
  };
}

/* No coach plan for today: repeat the most recent coach plan written for the
   same weekday, so a gap in plans keeps Adam's split (Push on Monday, legs
   only on Thursday) instead of dropping to the built-in week.
   `candidates` maps ISO date -> raw plan document. Returns a normalized plan
   dated today, or null when no earlier same-weekday plan is runnable. */
const REPEAT_LOOKBACK_WEEKS=8;
function repeatLookbackDates(today, weeks){
  const out=[];
  const n=weeks||REPEAT_LOOKBACK_WEEKS;
  for(let w=1; w<=n; w++){
    const d=addIsoDays(today, -7*w);
    if(d) out.push(d);
  }
  return out;
}
function repeatPlanFor(today, candidates, weeks){
  if(parseIsoDate(today)==null || !candidates || typeof candidates!=="object") return null;
  const dates=repeatLookbackDates(today, weeks);
  for(const d of dates){
    const raw=candidates[d];
    if(!raw || typeof raw!=="object") continue;
    const copy=JSON.parse(JSON.stringify(raw));
    delete copy.clientUpdatedAt;
    copy.date=today;
    copy.status="published";
    copy.repeatOf=d;
    const norm=normalizePlan(copy);
    if(!norm || !Array.isArray(norm.blocks) || !norm.blocks.length) continue;
    const label=formatDayLabel(d);
    const why="Your coach hasn't written today's plan yet, so this repeats "+(label||d)+".";
    norm.notes=norm.notes ? why+" "+norm.notes : why;
    norm.repeatOf=d;
    return norm;
  }
  return null;
}

const Logic={
  round5, round5a, e1rm, fw, parseNum, parseWhole,
  isCalendarDeloadWeek, shouldPromptDeload, isDeloadActive,
  representativeWeight, progressExercise, setsRecord, normalizePlan, buildPlanSession,
  addIsoDays, friendlyWorkoutName, weekAhead, monthDay,
  QUEST_START, questCurve, settleQuest, recordQuestClear, nudgeQuest, restartQuest, questStatus,
  planPreview, setSideLabel, itemSideDose, cascadeWeight, swapMenu, applySwap,
  normalizeMoveItem, recordMoveItem,
  COACH_QUESTIONS, coachNotes, notesPlain, questKind, questCredits,
  localIsoDate, formatDayLabel, sessionStartDay, sessionHasLoggedWork,
  finishFileDate, nextLastDone, sessionDisplayName, fileToast, rollDailyState, reviewDay,
  REPEAT_LOOKBACK_WEEKS, repeatLookbackDates, repeatPlanFor
};
if(typeof module!=="undefined" && module.exports) module.exports=Logic;
