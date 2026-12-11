import { parseRoom, newRound, step, tapCell, toGhost, useSkill, findPath, pulseOff, key, TICKS, type Ghost, type LevelDef, type Pos, type Room, type Round, type SkillId } from "./sim";
import { autoSolveTimed, probe, targetsOf, timedPath } from "./solve";

// ตัวแก้ห้องสกิลของหอคอย (GAME_DESIGN ข้อ 1.3 ง.): เล่นห้องสกิลแต่ละแม่แบบด้วยสกิลของมัน แล้วคืนคำตอบเป็นรอบ ๆ แบบหลักฐาน (proof.ts)
// ตัวสุ่ม (tower.ts) เก็บเฉพาะห้องที่ทั้ง "เงาอย่างเดียว" (autoSolveTimed) และ "ใช้สกิล" (ไฟล์นี้) ผ่าน · scripts/check.ts เล่นคำตอบซ้ำแบบ server
// ไม่มีการสุ่ม ผลเหมือนเดิมทุกครั้ง · ⚠️ ไฟล์นี้เป็นส่วนหนึ่งของตัวสุ่มหอคอยรุ่น 2 หลังปล่อยห้ามแก้ (ผังห้องสกิลจะเปลี่ยน)

export type SkillInput = [number, "tap", number, number] | [number, "sk", SkillId] | [number, "end"];
export type SkillOp = ["delay", number] | ["twin", number];
export interface SkillRound { ops: SkillOp[]; inp: SkillInput[] }
export interface SkillSolveResult { ok: boolean; ghosts: number; rounds?: SkillRound[]; why?: string }

/** สกิลที่ทำให้ใช้เงาน้อยกว่าคำตอบแบบเงาอย่างเดียว (อีก 3 สกิล = ผ่านง่ายขึ้น แต่จำนวนเงาเท่าเดิม) */
export const SAVES_GHOST: ReadonlySet<SkillId> = new Set<SkillId>(["l2", "l3", "s2", "s3", "cap"]);

/** ตำแหน่งทุกจังหวะ (ช่อง 0 = จังหวะ t0) → การแตะ: แตะช่องถัดไปทุกจังหวะที่ขยับ */
function pathInputs(path: Pos[], t0: number): SkillInput[] {
  const out: SkillInput[] = [];
  for (let i = 0; i + 1 < path.length; i++) if (key(path[i + 1]) !== key(path[i])) out.push([t0 + i, "tap", path[i + 1][0], path[i + 1][1]]);
  return out;
}

/** เล่น 1 รอบตามกติกาจริง (แบบ replayProof) · ops ปรับเงาก่อนเริ่ม · คืน null ถ้า input ใช้ไม่ได้ */
function runRound(room: Room, ghosts: Ghost[], rd: SkillRound): Round | null {
  for (const [op, i] of rd.ops) {
    if (op === "delay") ghosts[i].delay = (ghosts[i].delay + 4) % 16;
    else ghosts[i].twin = !ghosts[i].twin;
  }
  const r = newRound(room, ghosts);
  for (const ev of rd.inp) {
    while (r.t < ev[0] && !r.outcome) step(room, ghosts, r);
    if (r.outcome) return null;
    if (ev[1] === "tap") { if (!tapCell(room, r, [ev[2], ev[3]])) return null; }
    else if (ev[1] === "sk") { if (!useSkill(room, ghosts, r, ev[2])) return null; }
    else r.outcome = "timeout";
  }
  if (!rd.inp.length) return null;
  while (!r.outcome) step(room, ghosts, r);
  return r;
}

const cloneGhosts = (gs: Ghost[]) => gs.map(g => ({ ...g }));

/** ส่งเงาไปยืนเป้าหมายทีละตัว (แบบ autoSolveTimed) · extra = เงาชั่วคราวที่ช่วยเปิดทางระหว่างหาทาง (เช่น ดวงที่แยกออกไป) */
function shadowRounds(room: Room, keys: Set<string>, pre?: (ghosts: Ghost[]) => { inp: SkillInput[]; extra: Ghost[] }) {
  const ghosts: Ghost[] = [], rounds: SkillRound[] = [];
  const left = targetsOf(room).filter(t => keys.has(t.k)).sort((a, b) => b.p[0] - a.p[0]);
  while (left.length) {
    let done = false;
    for (let i = 0; i < left.length && !done; i++) {
      const tg = left[i], head = pre?.(ghosts) ?? { inp: [], extra: [] };
      const path = timedPath(room, probe(room, [...ghosts, ...head.extra]), tg.p, true, room.exit);
      if (!path) continue;
      const rd: SkillRound = { ops: [], inp: [...head.inp, ...pathInputs(path, 0)] };
      if (!rd.inp.length) continue;
      const r = runRound(room, ghosts, rd);
      if (!r || r.outcome === "win" || key(r.rec[r.rec.length - 1]) !== key(tg.p)) continue;
      ghosts.push(toGhost(r)); rounds.push(rd); left.splice(i, 1); done = true;
    }
    if (!done) return null;
  }
  return { ghosts, rounds };
}

const allKeys = (room: Room) => new Set(targetsOf(room).map(t => t.k));
const cellPos = (room: Room, pred: (r: number, c: number) => boolean): Pos[] => {
  const out: Pos[] = [];
  for (let r = 0; r < room.rows; r++) for (let c = 0; c < room.cols; c++) if (pred(r, c)) out.push([r, c]);
  return out;
};
const switchAt = (room: Room, k: string) => cellPos(room, (r, c) => { const cl = room.grid[r][c]; return cl.t === "switch" && cl.k === k; })[0];

/** รอบสุดท้าย: ต้องชนะ */
function finish(room: Room, ghosts: Ghost[], rounds: SkillRound[], last: SkillRound): SkillSolveResult {
  const r = runRound(room, cloneGhosts(ghosts), last);
  if (!r || r.outcome !== "win") return { ok: false, ghosts: ghosts.length, why: `รอบสุดท้ายไม่ผ่าน (${r?.outcome ?? "input"})` };
  return { ok: true, ghosts: ghosts.length, rounds: [...rounds, last] };
}

export function solveSkill(def: LevelDef, sk: SkillId): SkillSolveResult {
  const room = parseRoom(def), fail = (why: string): SkillSolveResult => ({ ok: false, ghosts: 0, why });
  const ex = room.exit;
  switch (sk) {
    case "l1": {   // ส่องไกล: เห็นห้องมืด (ไม่เปลี่ยนกติกา) → คำตอบเงาอย่างเดียวพร้อมติดสกิล
      const res = autoSolveTimed(room);
      if (!res.ok) return fail(res.why ?? "l1");
      return { ok: true, ghosts: res.ghosts, rounds: res.rounds!.map(p => ({ ops: [], inp: pathInputs(p, 0).length ? pathInputs(p, 0) : [[0, "tap", p[0][0], p[0][1]]] })) };
    }
    case "l2": {   // เปลวพุ่ง: ไม่ใช้เงาบังเลเซอร์แถวใต้ทางออก · ยืนใต้ลำแสงแล้วพุ่งข้ามไปทางออก
      const lane = room.emitters.findIndex(e => e.pulse === undefined && e.r === ex[0] + 1);
      if (lane < 0) return fail("ไม่มีเลเซอร์ใต้ทางออก");
      const sh = shadowRounds(room, new Set([...allKeys(room)].filter(k => k !== "L" + lane)));
      if (!sh) return fail("ส่งเงาไม่ได้");
      const X: Pos = [ex[0] + 2, ex[1]], path = timedPath(room, probe(room, sh.ghosts), X, false, null);
      if (!path) return fail("ไปจุดพุ่งไม่ได้");
      const k = path.length - 1;
      return finish(room, sh.ghosts, sh.rounds, { ops: [], inp: [...pathInputs(path, 0), [k, "sk", "l2"], [k, "tap", ex[0], ex[1]]] });
    }
    case "t2": {   // หยุดเปลว: รอใต้เลเซอร์กะพริบ 2 เส้นจนดับพร้อมกัน แล้วหยุดเวลาเดินขึ้นตรง ๆ
      const sh = shadowRounds(room, allKeys(room));
      if (!sh) return fail("ส่งเงาไม่ได้");
      const pulses = room.emitters.filter(e => e.pulse !== undefined), rows = pulses.map(e => e.r);
      if (pulses.length < 2) return fail("เลเซอร์กะพริบไม่ครบ");
      const below = Math.max(...rows) + 1, pr = probe(room, sh.ghosts);
      for (let c = 1; c < room.cols - 1; c++) {
        const X: Pos = [below, c], path = timedPath(room, pr, X, false, null);
        if (!path) continue;
        let k = path.length - 1;
        while (k < TICKS - 5 && !pulses.every(e => pulseOff(k, e.pulse!))) { k++; if (pr.beam[k].has(key(X))) { k = TICKS; break; } }
        if (k >= TICKS - 5) continue;
        const inp: SkillInput[] = [...pathInputs(path, 0), [k, "sk", "t2"], [k, "tap", ex[0], c]];
        if (c !== ex[1]) inp.push([k + below - ex[0], "tap", ex[0], ex[1]]);
        const res = finish(room, sh.ghosts, sh.rounds, { ops: [], inp });
        if (res.ok) return res;
      }
      return fail("ข้ามเลเซอร์กะพริบด้วยหยุดเปลวไม่ได้");
    }
    case "l3": {   // โคมค้างไว้: ไม่ใช้เงากดสวิตช์ a · ยืนสวิตช์ วางโคม แล้ววิ่งผ่านประตูใน 3 วิ
      const a = switchAt(room, "a");
      const sh = shadowRounds(room, new Set([...allKeys(room)].filter(k => k !== "a")));
      if (!a || !sh) return fail("ส่งเงาไม่ได้");
      const path = timedPath(room, probe(room, sh.ghosts), a, false, null);
      if (!path) return fail("ไปสวิตช์ไม่ได้");
      const k = path.length - 1;
      return finish(room, sh.ghosts, sh.rounds, { ops: [], inp: [...pathInputs(path, 0), [k, "sk", "l3"], [k, "tap", ex[0], ex[1]]] });
    }
    case "s2": {   // ควันหน่วงเวลา: เงาตัวเดียวเฝ้า a แล้วย้ายไป b · ตั้งให้ออกตัวช้าลงแล้วตัวจริงเดินตรงไปทางออก
      const a = switchAt(room, "a"), b = switchAt(room, "b");
      if (!a || !b) return fail("ไม่มีสวิตช์ a/b");
      const la = findPath(room, room.start, a)?.length;
      if (la === undefined) return fail("ไปสวิตช์ a ไม่ได้");
      for (const d of [1, 2, 3, 0]) for (let X = la; X < TICKS - 1; X++) {
        const rd: SkillRound = { ops: [], inp: [[0, "tap", a[0], a[1]], [X, "tap", b[0], b[1]]] };
        const ghosts: Ghost[] = [], r = runRound(room, ghosts, rd);
        if (!r || r.outcome === "win") continue;
        ghosts.push(toGhost(r));
        const res = finish(room, ghosts, [rd], { ops: Array.from({ length: d }, () => ["delay", 0] as SkillOp), inp: [[0, "tap", ex[0], ex[1]]] });
        if (res.ok) return res;
      }
      return fail("ส่งไม้ต่อไม่ทัน");
    }
    case "s3": {   // ควันกระจก: เงาบนสวิตช์ a เปิดเงากระจก ไปยืน b ให้
      const a = switchAt(room, "a");
      const sh = shadowRounds(room, new Set([...allKeys(room)].filter(k => k !== "b")));
      if (!a || !sh) return fail("ส่งเงาไม่ได้");
      const gi = sh.ghosts.findIndex(g => key(g.rec[g.rec.length - 1]) === key(a));
      if (gi < 0) return fail("ไม่มีเงาบน a");
      const gs = cloneGhosts(sh.ghosts); gs[gi].twin = true;
      const path = timedPath(room, probe(room, gs), ex, false, null);
      if (!path) return fail("ไปทางออกไม่ได้");
      return finish(room, sh.ghosts, sh.rounds, { ops: [["twin", gi]], inp: pathInputs(path, 0) });
    }
    case "t3": {   // ย้อนเปลว: ก้าวผิด 1 ก้าว ย้อนกลับจุดเริ่ม แล้วเดินใหม่ให้ตรงจังหวะเลเซอร์กะพริบ
      const sh = shadowRounds(room, allKeys(room));
      if (!sh) return fail("ส่งเงาไม่ได้");
      const pr = probe(room, sh.ghosts), s = room.start;
      for (const [dr, dc] of [[0, -1], [0, 1], [-1, 0]]) {
        const n: Pos = [s[0] + dr, s[1] + dc], cl = room.grid[n[0]][n[1]];
        if (cl.t !== "floor" || pr.beam[1].has(key(n)) || pr.beam[2].has(key(n))) continue;
        const path = timedPath(room, pr, ex, false, null, s, 2);
        if (!path) continue;
        const res = finish(room, sh.ghosts, sh.rounds, { ops: [], inp: [[0, "tap", n[0], n[1]], [2, "sk", "t3"], ...pathInputs(path, 2)] });
        if (res.ok) return res;
      }
      return fail("ย้อนเปลวแล้วไปทางออกไม่ได้");
    }
    case "cap": {   // แยกเปลว: ทุกรอบแยกดวงที่สองไปเฝ้าสวิตช์ a (3 วิ) แล้วพาดวงแรกผ่านประตู · ไม่ต้องใช้เงากด a
      const a = switchAt(room, "a"), cp = a && findPath(room, room.start, a);
      if (!a || !cp) return fail("ไปสวิตช์ a ไม่ได้");
      // ดวงที่สองแทนด้วยเงาชั่วคราวตอนหาทาง: เดินไป a ยืนจนหมดเวลา 3 วิ แล้วหายไป (จอดในกำแพง)
      const park = cellPos(room, (r, c) => room.grid[r][c].t === "wall")[0];
      const rec: Pos[] = [room.start, ...cp];
      while (rec.length < 12) rec.push(a);
      while (rec.length <= TICKS) rec.push(park);
      const head = () => ({ inp: [[0, "sk", "cap"], [0, "tap", a[0], a[1]], [0, "sk", "cap"]] as SkillInput[], extra: [{ rec, lantern: null, delay: 0, twin: false }] });
      const sh = shadowRounds(room, new Set([...allKeys(room)].filter(k => k !== "a")), head);
      if (!sh) return fail("ส่งเงาไม่ได้");
      const h = head(), path = timedPath(room, probe(room, [...sh.ghosts, ...h.extra]), ex, false, null);
      if (!path) return fail("ไปทางออกไม่ได้");
      return finish(room, sh.ghosts, sh.rounds, { ops: [], inp: [...h.inp, ...pathInputs(path, 0)] });
    }
  }
  return fail("ไม่รู้จักสกิล");
}
