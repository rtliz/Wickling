// pnpm check: ให้โปรแกรมเล่นผ่านห้องจริงตามกติกาเกม (src/core/sim.ts)
// 1) ห้องที่ออกแบบเอง: โครงสร้างถูกต้อง + เล่นตามคำตอบที่เขียนไว้แล้วต้องผ่าน (รวมสกิลทุกตัวที่มีห้องสอน)
// 2) หอคอย ∞: รุ่น 1 ชั้น 1–200 ผังเหมือนเดิมทุกช่อง (ลายนิ้วมือ) และเล่นผ่าน · รุ่น 2 ชั้น 1–500 สุ่มได้และเล่นผ่าน (ตัวแก้แบบมีเวลา)
//    ชั้น 1–8 รุ่น 2 = รุ่น 1 · หลักฐาน sv 1 / sv 2 ของชั้นเดียวกันเล่นซ้ำด้วยหอคอยรุ่นของตัวเอง
//    ห้องสกิลทุก 5 ชั้น (10, 15 …): ผ่านด้วยเงาอย่างเดียว (par) และคำตอบแบบใช้สกิลเล่นซ้ำแบบ server ผ่าน · ถอดสกิลแล้วไม่ผ่าน
// 1b) หลักฐานการชนะ: เล่นซ้ำแบบ server ผ่าน · ปลอมไม่ผ่าน
// 3) เซฟ: เซฟ v1 ของผู้เล่นเดิม migrate เป็น v2 → v3 ได้ · ลายเซ็นกันแก้ · validate ตัดค่าหัวใจ · กติกาหัวใจ
import { LEVELS } from "../src/core/levels";
import { genTower, genTowerV1, TOWER_V2, pulseCount, skillFloor, SKILL_FLOOR_ORDER } from "../src/core/tower";
import { solveSkill, SAVES_GHOST } from "../src/core/skillsolve";
import { createHash } from "node:crypto";
import { autoSolve, autoSolveTimed } from "../src/core/solve";
import { parseSave, serializeSave, SAVE_VERSION } from "../src/core/save";
import { sealSave } from "../src/core/saveguard";
import { replayProof, SIM_VERSION, type Proof, type ProofRound, type Input, type Op } from "../src/core/proof";
import { HEARTS, payToPlay, refreshDay, unlimited, addUnlimited, freshHearts, dayKey } from "../src/core/hearts";
import {
  parseRoom, newRound, step, tapCell, toGhost, useSkill, findPath, key, MAX_GHOSTS, TICKS,
  type Ghost, type Pos, type Room, type Round, type SkillId, type LevelDef,
} from "../src/core/sim";

let fails = 0;
const fail = (msg: string) => { fails++; console.log("  ✗ " + msg); };

type Act = { tap: Pos } | { skill: SkillId } | { end: true } | { twin: number } | { delay: [number, number] };
type Script = Record<number, Act[]>[];   // ทีละรอบ: { จังหวะ: [การกระทำ] }

function play(room: Room, script: Script): { outcome: string; ghosts: Ghost[]; r: Round } {
  const ghosts: Ghost[] = [];
  let r = newRound(room, ghosts);
  for (let i = 0; i < script.length; i++) {
    r = newRound(room, ghosts);
    for (let t = 0; t <= TICKS && !r.outcome; t++) {
      let ended = false;
      for (const a of script[i][t] ?? []) {
        if ("tap" in a) { if (!tapCell(room, r, a.tap)) throw new Error(`แตะ ${a.tap} ไม่ได้`); }
        else if ("skill" in a) { if (!useSkill(room, ghosts, r, a.skill)) throw new Error(`ใช้สกิล ${a.skill} ไม่ได้`); }
        else if ("end" in a) ended = true;
      }
      if (ended) { r.outcome = "timeout"; break; }
      step(room, ghosts, r);
    }
    if (r.outcome === "win") return { outcome: "win", ghosts, r };
    if (i < script.length - 1) {
      ghosts.push(toGhost(r));
      for (const a of Object.values(script[i + 1]).flat()) {
        if ("twin" in a) ghosts[a.twin].twin = true;
        if ("delay" in a) ghosts[a.delay[0]].delay = a.delay[1];
      }
    }
  }
  return { outcome: r.outcome ?? "none", ghosts, r };
}

function structure(def: LevelDef, label: string) {
  const room = parseRoom(def);
  const flat = def.map.join("");
  if (def.map.some(row => row.length !== def.map[0].length)) fail(`${label}: แถวยาวไม่เท่ากัน`);
  if ((flat.match(/S/g) ?? []).length !== 1 || (flat.match(/E/g) ?? []).length !== 1) fail(`${label}: ต้องมี S และ E อย่างละ 1`);
  for (const d of new Set(flat.match(/[ABCD]/g) ?? [])) if (!flat.includes(d.toLowerCase())) fail(`${label}: ประตู ${d} ไม่มีสวิตช์`);
  if (!findPath(room, room.start, room.exit)) fail(`${label}: เดินจากจุดเริ่มไปทางออกไม่ได้`);
  return room;
}

// ---------- 1) ห้องที่ออกแบบเอง ----------
console.log("ห้องที่ออกแบบเอง");
const W = (t: number, ...a: Act[]) => ({ [t]: a });
const merge = (...o: Record<number, Act[]>[]) => Object.assign({}, ...o);
const SOLUTIONS: Record<string, { script: Script; ghosts: number; also?: (room: Room) => void }> = {
  "สวิตช์แรก": { ghosts: 1, script: [W(0, { tap: [7, 1] }), W(0, { tap: [1, 3] })] },
  "ห้องมืด": { ghosts: 2, script: [W(0, { tap: [5, 1] }), W(10, { tap: [3, 5] }), W(14, { tap: [1, 3] })] },
  "ข้ามลำแสง": { ghosts: 0, script: [merge(W(0, { tap: [5, 3] }), W(3, { skill: "l2" }, { tap: [3, 3] }), W(4, { tap: [1, 3] }))] },
  "เลเซอร์กะพริบ": { ghosts: 0, script: [merge(W(0, { tap: [5, 3] }), W(2, { skill: "t2" }, { tap: [1, 3] }))] },
  "โคมเฝ้าสวิตช์": { ghosts: 0, script: [merge(W(0, { tap: [7, 1] }), W(4, { skill: "l3" }, { tap: [1, 3] }))] },
  "สวิตช์คู่": { ghosts: 1, script: [W(0, { tap: [6, 1] }), W(0, { twin: 0 }, { tap: [1, 3] })] },
  "ทางแยก": { ghosts: 0, script: [W(5, { tap: [1, 1] })],
    also: room => {   // แตะเร็วเกินไปต้องโดนเลเซอร์กะพริบ · ย้อนเปลวต้องพากลับจุดเริ่ม
      if (play(room, [W(0, { tap: [1, 1] })]).outcome !== "zap") fail("ทางแยก: แตะตอนเริ่มควรโดนเลเซอร์");
      const g: Ghost[] = [], r = newRound(room, g); tapCell(room, r, [1, 1]); step(room, g, r); step(room, g, r);
      useSkill(room, g, r, "t3");
      if (key(r.p) !== key(room.start)) fail("ทางแยก: ย้อนเปลวไม่กลับจุดเริ่ม");
    } },
  "สองดวงพร้อมกัน": { ghosts: 0, script: [W(0, { skill: "cap" }, { tap: [7, 5] }, { skill: "cap" }, { tap: [1, 3] })] },
};
LEVELS.forEach((def, i) => {
  const label = `ห้อง ${i + 1} ${def.name}`;
  const room = structure(def, label);
  const sol = SOLUTIONS[def.name];
  if (!sol) {   // ห้องที่ไม่มีคำตอบเขียนไว้: ให้ตัวแก้อัตโนมัติเล่น (ใช้แค่เงา) ต้องผ่านด้วยเงาไม่เกิน par + 1
    const res = autoSolve(room);
    if (!res.ok) fail(`${label}: ตัวแก้อัตโนมัติไม่ผ่าน (${res.why})`);
    else if (res.ghosts > def.par + 1) fail(`${label}: ตัวแก้ใช้เงา ${res.ghosts} ตัว มากกว่า par ${def.par} + 1`);
    else console.log(`  ✓ ${label}: ตัวแก้อัตโนมัติผ่านด้วยเงา ${res.ghosts} ตัว (par ${def.par}${res.ghosts > def.par ? " ต้องใช้จังหวะเพื่อได้ 3 ดาว" : ""})`);
    return;
  }
  const res = play(room, sol.script);
  if (res.outcome !== "win") fail(`${label}: เล่นตามคำตอบแล้วไม่ผ่าน (${res.outcome})`);
  else if (res.ghosts.length !== sol.ghosts) fail(`${label}: ผ่านแต่ใช้เงา ${res.ghosts.length} ตัว (คาด ${sol.ghosts})`);
  else console.log(`  ✓ ${label}: ผ่านด้วยเงา ${res.ghosts.length} ตัว`);
  sol.also?.(room);
});

// ---------- 1b) หลักฐานการชนะ (src/core/proof.ts = ตัวเดียวกับที่ server ใช้ใน functions/wins.js) ----------
console.log("หลักฐานการชนะ (เล่นซ้ำแบบ server)");
// แปลงคำตอบด้านบนเป็นหลักฐานแบบที่เกมจด: input ที่จังหวะ t ใส่ก่อน step · twin/delay = การปรับเงาก่อนเริ่มรอบ
function toProof(n: number, script: Script): Proof {
  const eq = new Set<SkillId>();
  const rounds: ProofRound[] = script.map(sc => {
    const ops: Op[] = [], inp: Input[] = [];
    for (const [t, acts] of Object.entries(sc).sort((x, y) => Number(x[0]) - Number(y[0]))) for (const a of acts) {
      if ("tap" in a) inp.push([Number(t), "tap", a.tap[0], a.tap[1]]);
      else if ("skill" in a) { inp.push([Number(t), "sk", a.skill]); eq.add(a.skill); }
      else if ("end" in a) inp.push([Number(t), "end"]);
      else if ("twin" in a) { ops.push(["twin", a.twin]); eq.add("s3"); }
      else if ("delay" in a) { for (let k = 0; k < a.delay[1] / 4; k++) ops.push(["delay", a.delay[0]]); eq.add("s2"); }
    }
    return { ops, inp };
  });
  return { v: 1, sv: SIM_VERSION, kind: "r", n, eq: [...eq, null, null].slice(0, 2) as (SkillId | null)[], rounds };
}
LEVELS.forEach((def, i) => {
  const sol = SOLUTIONS[def.name];
  if (!sol) return;
  const proof = toProof(i, sol.script), res = replayProof(proof);
  if (!res.ok || res.ghosts !== sol.ghosts) { fail(`ห้อง ${i + 1}: หลักฐานจากคำตอบเล่นซ้ำไม่ผ่าน (${res.why ?? res.ghosts})`); return; }
  // ปลอม: ตัดรอบแรก / เอาสกิลออกจากช่องติดตัว → ต้องไม่ผ่าน
  if (proof.rounds.length > 1 && replayProof({ ...proof, rounds: proof.rounds.slice(1) }).ok) fail(`ห้อง ${i + 1}: ตัดรอบเงาออกแล้วยังผ่าน`);
  if (proof.eq.some(Boolean) && replayProof({ ...proof, eq: [null, null] }).ok) fail(`ห้อง ${i + 1}: ไม่มีสกิลในช่องแต่ยังผ่าน`);
});
console.log(`  ✓ หลักฐานจากคำตอบ ${Object.keys(SOLUTIONS).length} ห้องเล่นซ้ำผ่าน · ตัดเงา/ถอดสกิลแล้วไม่ผ่าน`);
{
  const r1 = toProof(0, SOLUTIONS["สวิตช์แรก"].script);
  const bads: unknown[] = [null, {}, { ...r1, v: 2 }, { ...r1, n: 99 }, { ...r1, kind: "t", n: 0 },
    { ...r1, rounds: [{ ops: [], inp: [[0, "tap", 0, 0]] }] }, { ...r1, rounds: [{ ops: [["undo"]], inp: [[0, "tap", 1, 3]] }] },
    { ...r1, rounds: Array.from({ length: 61 }, () => r1.rounds[0]) }, { ...r1, sv: 99 }, { ...r1, sv: undefined },
    // รูปแบบแปลก ๆ ต้องไม่ throw
    { ...r1, rounds: [{ ops: [null], inp: [] }] }, { ...r1, rounds: [{ ops: [["del"]], inp: [[0, "tap", 7, 1]] }] }, { ...r1, rounds: [{ ops: [], inp: [5] }] },
    { ...r1, rounds: [{ ops: [], inp: [[0, "tap", "7", 1]] }] }, { ...r1, eq: "t2" }, { ...r1, rounds: [null] }, [], 42];
  let threw = false;
  const passed = bads.filter(b => { try { return replayProof(b).ok; } catch { threw = true; return false; } });
  if (passed.length || threw) fail("หลักฐานผิดรูปแบบผ่านได้หรือทำให้ throw"); else console.log("  ✓ หลักฐานผิดรูปแบบ/ห้องไม่มีจริง/เกินขนาด/รุ่น sim ไม่รู้จัก ไม่ผ่าน และไม่ throw");
  if (replayProof({ ...r1, sv: 99 }).why !== "sim-version") fail("รุ่น sim ที่ไม่รู้จักต้องตอบ sim-version");
}

// ---------- 1c) ตัวแก้แบบมีเวลา (เลเซอร์กะพริบ) · แผนแปลงเป็นหลักฐานแล้ว server เล่นซ้ำได้ผลเดิม ----------
console.log("ตัวแก้แบบมีเวลา");
/** แผนของ autoSolveTimed (ตำแหน่งทุกจังหวะ) → หลักฐานแบบที่เกมจด: แตะช่องข้าง ๆ ทุกจังหวะที่ขยับ (แตะครั้งแรกที่จังหวะ 0 เสมอ) */
function planProof(kind: "r" | "t", n: number, rounds: Pos[][], sv = SIM_VERSION): Proof {
  return { v: 1, sv, kind, n, eq: [null, null], rounds: rounds.map(path => {
    const inp: Input[] = [];
    for (let t = 0; t + 1 < path.length; t++) if (key(path[t + 1]) !== key(path[t])) inp.push([t, "tap", path[t + 1][0], path[t + 1][1]]);
    if (!inp.length || inp[0][0] !== 0) inp.unshift([0, "tap", path[0][0], path[0][1]]);
    return { ops: [], inp };
  }) };
}
{
  let bad = 0;
  LEVELS.forEach((def, i) => {
    const res = autoSolveTimed(def);
    if (!res.ok) { bad++; fail(`ห้อง ${i + 1}: ตัวแก้แบบมีเวลาไม่ผ่าน (${res.why})`); return; }
    const rp = replayProof(planProof("r", i, res.rounds!));
    if (!rp.ok || rp.ghosts !== res.ghosts) { bad++; fail(`ห้อง ${i + 1}: แผนของตัวแก้แบบมีเวลาเล่นซ้ำเป็นหลักฐานไม่ผ่าน (${rp.why})`); }
  });
  for (const name of ["เลเซอร์กะพริบ", "ทางแยก"]) {
    const res = autoSolveTimed(LEVELS.find(l => l.name === name)!);
    if (res.ghosts !== 0) { bad++; fail(`${name}: ตัวแก้แบบมีเวลาควรผ่านโดยไม่ใช้เงา (ข้ามตอนเลเซอร์ดับ) แต่ใช้ ${res.ghosts}`); }
  }
  if (!bad) console.log(`  ✓ ห้องสอน ${LEVELS.length} ห้องผ่านด้วยแผนแบบมีเวลา · ห้องกะพริบผ่านโดยไม่ใช้เงา · แผนเล่นซ้ำเป็นหลักฐานผ่านทุกห้อง`);
}

// ---------- 2) หอคอย ∞ ----------
// ลายนิ้วมือของ genTower รุ่น 1 ชั้น 1–200 (sha256 ของ "ชั้น:par:แผนที่") วัดจากโค้ดก่อนมีรุ่น 2 (2026-12-10) · ⚠️ ห้ามแก้ค่านี้
const V1_FINGERPRINT = "d8f79a83138bf843cdb69346f37d5b139cb1a404d4c4cdc377d0eb490b9703a4";
// ลายนิ้วมือของหอคอยรุ่น 2 (วัด 2026-12-11 หลังลงห้องสกิล) · ⚠️ ห้ามแก้ค่านี้เมื่อแอปที่ส่งหลักฐาน sv 2 ปล่อยแล้ว
// server (submitWin) เล่นหลักฐาน sv 2 ซ้ำบนห้องจาก genTowerV2 · ผังเปลี่ยน = หลักฐานของผู้เล่นเดิมไม่ผ่าน
// ต้องเปลี่ยนตัวสุ่ม/กติกา: เก็บรุ่น 2 ไว้เหมือนเดิม แล้วทำรุ่น 3 + SIM_VERSION 3 (SIM_VERSIONS เพิ่ม 3) แทน
// V2_FINGERPRINT = ชั้น 1–500 ทุกชั้นรวมห้องสกิล: sha256 ของ "ชั้น:par:skill:dark:แผนที่" (genTowerV2 + TOWER_V2 + genSkillTemplate)
// V2_SKILL_FINGERPRINT = คำตอบของ solveSkill ทุกห้องสกิล: sha256 ของ "ชั้น:สกิล:เงา:รอบ" (skillsolve.ts ซึ่งตัวสุ่มใช้คัดห้อง)
const V2_FINGERPRINT = "f9aa82010145715912374f8bfffceefa62dfce561db2730849aa77b6d72cbe09";
const V2_SKILL_FINGERPRINT = "3e9c633a692da6d449ca14ed4120ece47db8af27a768f65976d6db3570a1a4e8";
const FLOORS = 200, FLOORS_V2 = 500;
console.log(`หอคอย ∞ รุ่น 1 ชั้น 1–${FLOORS}`);
let towerOk = 0;
const used: number[] = [], fp = createHash("sha256");
for (let f = 1; f <= FLOORS; f++) {
  let def: LevelDef;
  try { def = genTower(f, 1); } catch (e) { fail(`ชั้น ${f}: ${(e as Error).message}`); continue; }
  fp.update(f + ":" + def.par + ":" + def.map.join("/") + "\n");
  structure(def, `ชั้น ${f}`);
  const res = autoSolve(def);
  if (res.ok && res.ghosts <= Math.min(def.par, MAX_GHOSTS)) { towerOk++; used.push(res.ghosts); }
  else fail(`ชั้น ${f}: ${res.why ?? `ใช้เงา ${res.ghosts} > par ${def.par}`}`);
}
const dist = [0, 1, 2, 3, 4].map(n => used.filter(x => x === n).length);
console.log(`  ${towerOk}/${FLOORS} ชั้นเล่นผ่านอัตโนมัติ · จำนวนเงาที่ใช้ 0–4 ตัว: ${dist.join(" / ")}`);
if (fp.digest("hex") !== V1_FINGERPRINT) fail("หอคอยรุ่น 1 ชั้น 1–200 ผังเปลี่ยน (ลายนิ้วมือไม่ตรง) · ห้ามแก้ genTowerV1");
else console.log("  ✓ ผังรุ่น 1 ชั้น 1–200 ตรงกับของเดิมทุกช่อง (ลายนิ้วมือ)");

console.log(`หอคอย ∞ รุ่น 2 ชั้น 1–${FLOORS_V2}`);
{
  const t0 = performance.now();
  let ok2 = 0, sameV1 = 0, proofsOk = 0, proofsTried = 0;
  const fp2 = createHash("sha256");
  const bands: [number, number][] = [[1, 8], [9, 11], [12, 17], [18, 25], [26, 29], [30, 39], [40, 100], [101, 200], [201, 500]];
  const stat = bands.map(() => ({ n: 0, slack: 0, min: 99, dark: 0, pulse: 0, ghosts: 0 }));
  for (let f = 1; f <= FLOORS_V2; f++) {
    let def: LevelDef;
    try { def = genTower(f, 2); } catch (e) { fail(`รุ่น 2 ชั้น ${f}: ${(e as Error).message}`); continue; }
    fp2.update(`${f}:${def.par}:${def.skill ?? ""}:${def.dark ? 1 : 0}:${def.map.join("/")}\n`);
    structure(def, `รุ่น 2 ชั้น ${f}`);
    if (f <= TOWER_V2.keepV1Until && def.map.join("/") === genTowerV1(f).map.join("/")) sameV1++;
    const pulses = def.map.join("").replace(/[^{}]/g, "").length, sk = skillFloor(f);
    const wantPulse = !sk || sk === "l1" ? pulseCount(f) : sk === "t3" ? Math.max(1, pulseCount(f)) : sk === "t2" ? 2 : 0;
    if (pulses !== wantPulse) fail(`รุ่น 2 ชั้น ${f}: เลเซอร์กะพริบ ${pulses} เส้น (คาด ${wantPulse})`);
    if (sk && def.skill !== sk) fail(`รุ่น 2 ชั้น ${f}: ห้องสกิลต้องแนะนำ ${sk} (ได้ ${def.skill})`);
    const res = autoSolveTimed(def);
    if (!res.ok || res.ghosts > Math.min(def.par, MAX_GHOSTS)) { fail(`รุ่น 2 ชั้น ${f}: ${res.why ?? `ใช้เงา ${res.ghosts} > par ${def.par}`}`); continue; }
    ok2++;
    const b = stat[bands.findIndex(([lo, hi]) => f >= lo && f <= hi)];
    b.n++; b.slack += res.slack!; b.min = Math.min(b.min, res.slack!); b.ghosts += res.ghosts; if (def.dark) b.dark++; if (pulses) b.pulse++;
    // หลักฐานจากแผนของตัวแก้ (แบบที่เกมจด) ต้องเล่นซ้ำผ่านที่ "server" ทุก 7 ชั้น + ช่วงที่มีของใหม่
    if (f % 7 === 0 || f === 9 || f === 12 || f === 15 || f === 30 || f === 40) {
      proofsTried++;
      const pf = planProof("t", f, res.rounds!, 2), rp = replayProof(pf);
      if (rp.ok && rp.ghosts === res.ghosts) proofsOk++; else fail(`รุ่น 2 ชั้น ${f}: หลักฐาน sv 2 เล่นซ้ำไม่ผ่าน (${rp.why})`);
      // หลักฐานเดียวกันแต่ติดป้าย sv 1 → server ใช้ห้องรุ่น 1 (ชั้น 9+ ผังต่างกัน) ต้องไม่ผ่าน
      if (f > TOWER_V2.keepV1Until && replayProof({ ...pf, sv: 1 }).ok) fail(`รุ่น 2 ชั้น ${f}: หลักฐานรุ่น 2 ติดป้าย sv 1 แล้วยังผ่าน`);
    }
  }
  console.log(`  ${ok2}/${FLOORS_V2} ชั้นสุ่มได้และเล่นผ่าน (${Math.round(performance.now() - t0)} ms) · ชั้น 1–${TOWER_V2.keepV1Until} เหมือนรุ่น 1: ${sameV1}/${TOWER_V2.keepV1Until}`);
  if (sameV1 !== TOWER_V2.keepV1Until) fail(`ชั้น 1–${TOWER_V2.keepV1Until} รุ่น 2 ต้องเหมือนรุ่น 1 ทุกช่อง`);
  const got2 = fp2.digest("hex");
  if (got2 !== V2_FINGERPRINT) fail(`หอคอยรุ่น 2 ชั้น 1–${FLOORS_V2} ผังเปลี่ยน (ลายนิ้วมือ ${got2}) · รุ่น 2 แช่แข็งแล้ว ต้องทำรุ่น 3 + SIM_VERSION 3`);
  else console.log(`  ✓ ผังรุ่น 2 ชั้น 1–${FLOORS_V2} (รวมห้องสกิล) ตรงกับของเดิมทุกช่อง (ลายนิ้วมือ)`);
  console.log(`  ${proofsOk}/${proofsTried} หลักฐาน sv 2 เล่นซ้ำผ่าน · ติดป้าย sv 1 ไม่ผ่าน`);
  console.log("  ชั้น      | ห้อง | เงาเฉลี่ย | กะพริบ | มืด | เวลาเหลือเฉลี่ย/ต่ำสุด (จังหวะ)");
  bands.forEach(([lo, hi], i) => { const b = stat[i]; if (b.n) console.log(`  ${`${lo}–${hi}`.padEnd(9)} | ${String(b.n).padStart(4)} | ${(b.ghosts / b.n).toFixed(1).padStart(9)} | ${String(b.pulse).padStart(6)} | ${String(b.dark).padStart(3)} | ${(b.slack / b.n).toFixed(1)} / ${b.min}`); });
  // ห้องสกิล (GAME_DESIGN ข้อ 1.3 ง.): คำตอบแบบใช้สกิลของทุกห้องสกิล = หลักฐานที่ server เล่นซ้ำผ่าน · ถอดสกิลออกแล้วไม่ผ่าน
  {
    const per: Record<string, { n: number; par: number; skill: number }> = {};
    let okSk = 0, nSk = 0;
    const fpSk = createHash("sha256");
    for (let f = TOWER_V2.skillFrom; f <= FLOORS_V2; f += TOWER_V2.skillEvery) {
      const sk = skillFloor(f)!, def = genTower(f, 2), sol = solveSkill(def, sk);
      nSk++;
      fpSk.update(`${f}:${sk}:${sol.ok ? sol.ghosts : "x"}:${JSON.stringify(sol.rounds ?? null)}\n`);
      if (!sol.ok) { fail(`ห้องสกิลชั้น ${f} (${sk}): ตัวแก้แบบใช้สกิลไม่ผ่าน (${sol.why})`); continue; }
      const pf: Proof = { v: 1, sv: 2, kind: "t", n: f, eq: [sk, null], rounds: sol.rounds! as ProofRound[] }, rp = replayProof(pf);
      if (!rp.ok || rp.ghosts !== sol.ghosts) { fail(`ห้องสกิลชั้น ${f} (${sk}): หลักฐานแบบใช้สกิลเล่นซ้ำไม่ผ่าน (${rp.why})`); continue; }
      if (SAVES_GHOST.has(sk) ? sol.ghosts >= def.par : sol.ghosts > def.par) { fail(`ห้องสกิลชั้น ${f} (${sk}): ใช้สกิลแล้วเงา ${sol.ghosts} ไม่น้อยกว่า par ${def.par}`); continue; }
      if (sk !== "l1" && replayProof({ ...pf, eq: [null, null] }).ok) { fail(`ห้องสกิลชั้น ${f} (${sk}): ไม่ได้ติดสกิลแต่หลักฐานยังผ่าน`); continue; }
      if (rp.stars !== 3) { fail(`ห้องสกิลชั้น ${f}: ใช้สกิลแล้วไม่ได้ 3 ดาว`); continue; }
      okSk++;
      const s = per[sk] ??= { n: 0, par: 0, skill: 0 };
      s.n++; s.par += def.par; s.skill += sol.ghosts;
    }
    console.log(`  ${okSk}/${nSk} ห้องสกิล (ชั้น ${TOWER_V2.skillFrom}–${FLOORS_V2} ทุก ${TOWER_V2.skillEvery} ชั้น) ผ่านด้วยเงาอย่างเดียว + คำตอบแบบใช้สกิลเล่นซ้ำแบบ server ผ่าน · ถอดสกิลแล้วไม่ผ่าน`);
    const gotSk = fpSk.digest("hex");
    if (gotSk !== V2_SKILL_FINGERPRINT) fail(`คำตอบของ solveSkill ห้องสกิลรุ่น 2 เปลี่ยน (ลายนิ้วมือ ${gotSk}) · skillsolve.ts แช่แข็งแล้ว ต้องทำรุ่น 3 + SIM_VERSION 3`);
    else console.log("  ✓ คำตอบ solveSkill ทุกห้องสกิลตรงกับของเดิม (ลายนิ้วมือ)");
    console.log("  สกิล | ห้อง | เงาไม่ใช้สกิล (par) | เงาเมื่อใช้สกิล");
    for (const sk of SKILL_FLOOR_ORDER) { const s = per[sk]; if (s) console.log(`  ${sk.padEnd(4)} | ${String(s.n).padStart(4)} | ${(s.par / s.n).toFixed(1).padStart(18)} | ${(s.skill / s.n).toFixed(1)}`); }
  }
  // หลักฐาน sv 1 ของแอปเก่า (ชั้นรุ่น 1) ยังเล่นซ้ำผ่าน
  let v1ok = 0;
  for (const f of [3, 9, 12, 30, 77, 150]) {
    const res = autoSolveTimed(genTowerV1(f)), rp = res.ok ? replayProof(planProof("t", f, res.rounds!, 1)) : null;
    if (rp?.ok && rp.ghosts === res.ghosts) v1ok++; else fail(`หลักฐาน sv 1 ชั้น ${f} เล่นซ้ำไม่ผ่าน (${rp?.why ?? res.why})`);
  }
  console.log(`  ✓ หลักฐาน sv 1 (หอคอยรุ่น 1 ของแอปเก่า) เล่นซ้ำผ่าน ${v1ok}/6`);
  // กติกาความแฟร์ (sv 2): เงาครบ 4 แล้วรอบสุดท้ายพลาด → เงายังอยู่ ลองใหม่แล้วชนะได้ · sv 1 ล้างเงา (ชนะไม่ได้)
  const miss = { ops: [], inp: [[0, "end"]] as Input[] };
  const withMiss = (pf: Proof): Proof => ({ ...pf, rounds: [...pf.rounds.slice(0, -1), miss, miss, pf.rounds[pf.rounds.length - 1]] });
  const r2 = autoSolveTimed(genTower(12, 2)), r1 = autoSolveTimed(genTowerV1(12));
  const keep = replayProof(withMiss(planProof("t", 12, r2.rounds!, 2))), wipe = replayProof(withMiss(planProof("t", 12, r1.rounds!, 1)));
  if (keep.ok && keep.ghosts === 4 && !wipe.ok) console.log("  ✓ sv 2: เงาครบ 4 แล้วพลาดรอบสุดท้าย 2 ครั้ง เงายังอยู่และชนะได้ · sv 1 ยังล้างเงาเหมือนเดิม");
  else fail(`กติกาเก็บเงา: sv 2 ${keep.ok ? "ok" : keep.why} (เงา ${keep.ghosts}) · sv 1 ${wipe.ok ? "ok (ผิด)" : wipe.why}`);
}

// ---------- 3) เซฟและหัวใจ ----------
console.log("เซฟ v1 → v2 → v3 และหัวใจ");
{
  const now = new Date(2026, 10, 3, 15, 0).getTime();
  const expect = (ok: boolean, msg: string) => { if (ok) console.log("  ✓ " + msg); else fail(msg); };
  // เซฟจริงแบบที่ v1 เขียน (JSON ไม่มีลายเซ็น)
  const v1 = JSON.stringify({ v: 1, best: { 0: 3, 1: 2, 4: 1 }, tower: { floor: 7, best: 6 }, skills: { owned: ["root", "t1", "t2"], eq: ["t2", null], spent: 6 }, devBonus: 0 });
  const a = parseSave(v1, false, now);
  expect(a.v === SAVE_VERSION && a.best[0] === 3 && a.best[4] === 1 && a.tower.floor === 7 && a.tower.best === 6
    && a.skills.owned.includes("t2") && a.skills.eq[0] === "t2" && a.skills.spent === 6, "เซฟ v1 ย้ายเป็น v2 ดาว/หอคอย/สกิลครบ");
  expect(a.hearts.n === HEARTS.perDay && !a.hearts.noAds && a.hearts.until === 0 && a.hearts.day === dayKey(new Date(now)), "เซฟ v1 ได้หัวใจเริ่มต้น 5 ดวง ไม่มีสิทธิ์ซื้อ");
  // JSON ไม่มีลายเซ็นปลอมหัวใจ/ลบโฆษณามา → ไม่ได้
  const forged = JSON.stringify({ ...JSON.parse(v1), v: 2, hearts: { ...freshHearts(now), n: 99, noAds: true, from: now, until: now + 9e6 } });
  const f = parseSave(forged, false, now);
  expect(f.hearts.n === HEARTS.perDay && !f.hearts.noAds && f.hearts.until === 0, "JSON ไม่มีลายเซ็นตั้งหัวใจ/ลบโฆษณาเองไม่ได้");
  let threw = false; try { parseSave(v1, true, now); } catch { threw = true; }
  expect(threw, "เครื่องที่เคยเซฟแบบมีลายเซ็นแล้ว ไม่รับ JSON ไม่มีลายเซ็น");
  // วนเซฟ/โหลด v2
  a.hearts.n = 2; a.hearts.noAds = true; a.hearts.tx = ["p1"];
  const sealed = serializeSave(a), b = parseSave(sealed, true, now);
  expect(b.hearts.n === 2 && b.hearts.noAds && b.hearts.tx[0] === "p1" && b.best[1] === 2, "เซฟ v2 มีลายเซ็นโหลดกลับได้ครบ");
  threw = false; try { parseSave(sealed.slice(0, -3) + "zzz", true, now); } catch { threw = true; }
  expect(threw, "แก้เซฟที่มีลายเซ็นแล้วโหลดไม่ผ่าน");
  // validate ตัดค่าเกินเพดาน
  const big = parseSave(serializeSave({ ...a, hearts: { ...a.hearts, n: 500, ad: 99, from: now, until: now + 1e12, attempt: "<x>" } }), true, now);
  expect(big.hearts.n === HEARTS.max && big.hearts.ad === 0 && big.hearts.until === 0 && big.hearts.attempt === null, `validate ตัดหัวใจ ≤ ${HEARTS.max} และเวลาไม่จำกัดที่ผิดปกติ`);
  expect(big.lb.flagged, "เซฟที่ถูกแก้หัวใจเกินเพดาน = flagged (ไม่ขึ้นกระดาน)");
  // รางวัลอันดับเก็บเกิน 8 ได้ (เซฟ v3 รูปแบบเดิม ไม่ต้องขึ้นเวอร์ชัน)
  const v3 = sealSave({ ...a, v: 3, lb: { checked: null, flagged: false, debug: false }, hearts: { ...a.hearts, n: 12, day: dayKey(new Date(now)) } });
  const rich = parseSave(v3, true, now);
  expect(rich.hearts.n === 12 && !rich.lb.flagged, "เซฟ v3 หัวใจ 12 (รางวัลอันดับ) โหลดได้ครบ ไม่ถูกตัด ไม่ flagged");
  expect(!refreshDay(rich.hearts, now) && refreshDay(rich.hearts, now + 86_400_000) && rich.hearts.n === 12, "เติมเที่ยงคืนไม่ลบหัวใจส่วนเกิน");
  rich.hearts.n = 12; const pp = { best: {} as Record<string, number>, tower: { floor: 1, best: 0 } };
  expect(payToPlay(rich.hearts, pp, 5, now + 86_400_000) === "paid" && rich.hearts.n === 11, "ใช้หัวใจส่วนเกินได้ตามปกติ (12 → 11)");
  // v2 → v3 (กระดาน): เซฟ v2 จริงแบบมีลายเซ็น (sealSave ตรงแบบที่เวอร์ชันก่อนเขียน)
  const v2 = sealSave({ v: 2, best: { 0: 3, 1: 2, 4: 1 }, tower: { floor: 7, best: 6 }, skills: { owned: ["root", "t1"], eq: [null, null], spent: 2 }, devBonus: 0,
    hearts: { ...freshHearts(now), n: 3, noAds: true, tx: ["gpa.1"] } });
  const c = parseSave(v2, true, now);
  expect(c.v === SAVE_VERSION && !c.lb.flagged && !c.lb.debug && c.lb.checked === null && c.hearts.n === 3 && c.hearts.noAds && c.hearts.tx[0] === "gpa.1"
    && c.best[4] === 1 && c.tower.best === 6 && c.skills.owned.includes("t1"), "เซฟ v2 → v3: หัวใจ/สิทธิ์ซื้อ/ดาว/หอคอย/สกิลเดิมครบ + สถานะกระดานเริ่มต้น");
  c.lb.checked = "u:W:M";
  const d = parseSave(serializeSave(c), true, now);
  expect(d.lb.checked === "u:W:M" && !d.lb.flagged, "เซฟ v3 วนเซฟ/โหลดสถานะกระดานครบ");
  const dbg = parseSave(serializeSave({ ...c, devBonus: 20 }), true, now);
  expect(dbg.lb.debug || !import.meta.env?.DEV, "ดาวทดสอบ (dev) = debug ไม่ขึ้นกระดาน");
  // กติกาหัวใจ
  const p = { best: { 0: 1 } as Record<string, number>, tower: { floor: 3, best: 2 } };
  const h = freshHearts(now);
  expect(payToPlay(h, p, 0, now) === "ok" && payToPlay(h, p, 1, now) === "ok" && h.n === 5, "ห้องที่ผ่านแล้ว/ห้อง 1–2 ไม่ใช้หัวใจ");
  expect(payToPlay(h, p, 5, now) === "paid" && h.n === 4 && payToPlay(h, p, 5, now) === "ok" && h.n === 4, "ห้องใหม่ใช้ 1 ดวง เล่นรอบต่อไปในห้องเดิมไม่เสียเพิ่ม");
  h.attempt = null;
  expect(payToPlay(h, p, 5, now) === "paid" && h.n === 3, "เริ่มห้องใหม่ (ล้างเงา) ใช้อีก 1 ดวง");
  expect(payToPlay(h, p, -1, now) === "paid" && h.attempt === "t3", "หอคอยชั้นที่ยังไม่ผ่านใช้หัวใจ");
  h.n = 0; h.attempt = null;
  expect(payToPlay(h, p, 6, now) === "empty", "หัวใจหมด → เล่นห้องใหม่ไม่ได้");
  addUnlimited(h, HEARTS.unlimitedMs, now);
  expect(unlimited(h, now) && payToPlay(h, p, 6, now) === "ok" && h.n === 0, "หัวใจไม่จำกัดเล่นได้ไม่หัก");
  expect(!unlimited(h, now - 60_000), "ย้อนนาฬิกาไปก่อนเวลาซื้อ = หมดสิทธิ์ไม่จำกัด");
  expect(!unlimited(h, now + HEARTS.unlimitedMs), "ครบ 2 ชม. แล้วหมด");
  expect(!refreshDay(h, now) && h.n === 0, "วันเดิมไม่เติม");
  expect(!refreshDay(h, now - 86_400_000) && h.n === 0, "ย้อนนาฬิกาไปเมื่อวานไม่เติม");
  expect(refreshDay(h, now + 86_400_000) && h.n === HEARTS.perDay, "ขึ้นวันใหม่เติมเป็น 5");
  h.noAds = true; h.n = 6;
  expect(refreshDay(h, now + 2 * 86_400_000) && h.n === HEARTS.perDayNoAds, "ลบโฆษณาแล้ววันใหม่เติมเป็น 8");
}

if (fails) { console.log(`\nไม่ผ่าน ${fails} ข้อ`); process.exit(1); }
console.log("\nผ่านทั้งหมด");
