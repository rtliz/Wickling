import { parseRoom, newRound, step, toGhost, evaluate, key, TICKS, type Ghost, type LevelDef, type Pos, type Room } from "./sim";

// ตัวแก้ปริศนาอัตโนมัติ (ใช้แค่เงา ไม่ใช้สกิล) สำหรับห้องแบบหอคอย:
// ส่งเงาไปยืนสวิตช์/จุดบังเลเซอร์ทีละตัว โดยเลือกเป้าหมายที่เดินไปได้โดยไม่ผ่านลำแสงที่ยังไม่ถูกบัง
// แต่ละรอบรอให้เงาเก่าเข้าที่ครบก่อนออกเดิน แล้วรอบสุดท้ายเดินไปทางออก · เล่นด้วยกติกาจริง (sim.ts)

export interface SolveResult {
  ok: boolean; ghosts: number; why?: string; plan?: Pos[];
  rounds?: Pos[][];   // autoSolveTimed: ตำแหน่งตัวจริงทุกจังหวะของแต่ละรอบ (ช่อง 0 = จุดเริ่ม) · รอบสุดท้าย = ไปทางออก
  slack?: number;     // autoSolveTimed: รอบสุดท้ายถึงทางออกแล้วเหลือเวลากี่จังหวะ
}

export function targetsOf(room: Room) {
  const out: { p: Pos; kind: "switch" | "block"; k: string; lane?: number }[] = [];
  room.grid.forEach((row, r) => row.forEach((c, cc) => { if (c.t === "switch") out.push({ p: [r, cc], kind: "switch", k: c.k }); }));
  room.emitters.forEach((e, i) => { if (e.pulse === undefined) out.push({ p: [e.r + e.d[0], e.c + e.d[1]], kind: "block", k: "L" + i, lane: i }); });
  return out;
}

/** ช่องที่ลำแสงของปืน i ผ่าน (ถ้าไม่มีใครบัง) */
function laneCells(room: Room, i: number): Set<string> {
  const e = room.emitters[i], s = new Set<string>();
  let r = e.r + e.d[0], c = e.c + e.d[1];
  while (r >= 0 && c >= 0 && r < room.rows && c < room.cols) {
    const cell = room.grid[r][c];
    if (cell.t === "wall" || cell.t === "emit" || cell.t === "door") break;
    s.add(r + "," + c); r += e.d[0]; c += e.d[1];
  }
  return s;
}

function safePath(room: Room, from: Pos, to: Pos, held: Set<string>): Pos[] | null {
  const bad = new Set<string>();
  room.emitters.forEach((e, i) => { if (e.pulse === undefined && !held.has("L" + i)) laneCells(room, i).forEach(k => bad.add(k)); });
  bad.delete(key(to));
  const prev = new Map<string, Pos | null>([[key(from), null]]), q: Pos[] = [from];
  while (q.length) {
    const cur = q.shift()!;
    if (key(cur) === key(to)) break;
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const n: Pos = [cur[0] + dr, cur[1] + dc], k = key(n);
      if (n[0] < 0 || n[1] < 0 || n[0] >= room.rows || n[1] >= room.cols || prev.has(k) || bad.has(k)) continue;
      const cell = room.grid[n[0]][n[1]];
      if (cell.t === "wall" || cell.t === "emit" || (cell.t === "door" && !held.has(cell.k))) continue;
      prev.set(k, cur); q.push(n);
    }
  }
  if (!prev.has(key(to))) return null;
  const path: Pos[] = []; let k: Pos | null = to;
  while (k && key(k) !== key(from)) { path.unshift(k); k = prev.get(key(k)) ?? null; }
  return path;
}

export function autoSolve(def: LevelDef | Room): SolveResult {
  const room = "grid" in def ? def : parseRoom(def);
  const ghosts: Ghost[] = [], held = new Set<string>(), plan: Pos[] = [];
  let ready = 0;
  const run = (path: Pos[]) => {
    const r = newRound(room, ghosts);
    for (let t = 0; t < TICKS && !r.outcome; t++) { if (t === ready) r.path = path.map(p => [...p] as Pos); step(room, ghosts, r); }
    return r;
  };
  const left = targetsOf(room).sort((a, b) => b.p[0] - a.p[0]);
  while (left.length) {
    let done = false;
    for (let i = 0; i < left.length && !done; i++) {
      const tg = left[i], path = safePath(room, room.start, tg.p, held);
      if (!path || ready + path.length >= TICKS) continue;
      const r = run(path), end = r.rec[r.rec.length - 1];
      if (key(end) !== key(tg.p)) continue;
      ready = Math.max(ready, r.rec.findIndex(p => key(p) === key(tg.p)));
      ghosts.push(toGhost(r)); held.add(tg.k); plan.push(tg.p); left.splice(i, 1); done = true;
    }
    if (!done) return { ok: false, ghosts: ghosts.length, why: `ส่งเงาไปเป้าหมายที่เหลือไม่ได้ (${left.map(t => t.p.join(",")).join(" ")})` };
  }
  const path = safePath(room, room.start, room.exit, held);
  if (!path) return { ok: false, ghosts: ghosts.length, why: "ไม่มีทางไปทางออก" };
  const r = run(path);
  if (r.outcome !== "win") return { ok: false, ghosts: ghosts.length, why: `รอบสุดท้ายไม่ผ่าน (${r.outcome})` };
  return { ok: true, ghosts: ghosts.length, plan };
}

// ---------- ตัวแก้แบบมีเวลา (หอคอยรุ่น 2: เลเซอร์กะพริบ) ----------
// ค้นทางในช่อง × จังหวะ: ยืนรอได้ · ห้ามอยู่ในลำแสงตอนติด · ช่องเป้าของเงาโดนได้ (รอบนั้นจบเป็นเงาตรงนั้นพอดี)
// ลำแสง/ประตูของแต่ละจังหวะคำนวณด้วย evaluate() ของ sim จริง (เงาที่มีอยู่เดินตามที่จดไว้) แล้วเล่นแผนซ้ำด้วย step() ยืนยันอีกที
// ใช้แค่เงา ไม่ใช้สกิล · ไม่มีการสุ่ม ผลเหมือนเดิมทุกครั้ง · autoSolve เดิมเก็บไว้ให้หอคอยรุ่น 1 (ห้ามแก้ ผลต้องเหมือนเดิม)

export interface Probe { beam: Set<string>[]; open: Record<string, boolean>[] }

/** ลำแสงและประตูทุกจังหวะ 0..TICKS จากเงาที่มี · ตัวจริงจอดไว้ในกำแพง (ไม่กดสวิตช์ ไม่บังลำแสง) */
export function probe(room: Room, ghosts: Ghost[]): Probe {
  let park: Pos = room.start;
  outer: for (let r = 0; r < room.rows; r++) for (let c = 0; c < room.cols; c++) if (room.grid[r][c].t === "wall") { park = [r, c]; break outer; }
  const rd = newRound(room, ghosts), out: Probe = { beam: [], open: [] };
  for (let t = 0; t <= TICKS; t++) {
    rd.t = t; rd.gt = t; rd.p = park;
    evaluate(room, ghosts, rd);
    out.beam.push(rd.beam); out.open.push(rd.open);
  }
  return out;
}

/** ทางที่เร็วที่สุด (ช่อง × จังหวะ) จากจุดเริ่มถึงเป้า · zapOk = ถึงเป้าตอนลำแสงติดได้ · คืนตำแหน่งทุกจังหวะ t0..ถึงเป้า
 *  from/t0: เริ่มจากช่องอื่นหรือกลางรอบ (ตัวแก้ห้องสกิลใช้ เช่น หลังย้อนเปลว) · ค่าเริ่มต้น = จุดเริ่มที่จังหวะ 0 */
export function timedPath(room: Room, pr: Probe, to: Pos, zapOk: boolean, avoid: Pos | null, from: Pos = room.start, t0 = 0): Pos[] | null {
  const R = room.rows, C = room.cols, N = R * C, goal = to[0] * C + to[1], bad = avoid ? avoid[0] * C + avoid[1] : -1;
  const prev = new Int32Array(N * (TICKS + 1)).fill(-1);
  let layer = [from[0] * C + from[1]];
  prev[t0 * N + layer[0]] = layer[0];
  for (let t = t0; t < TICKS && layer.length; t++) {
    const next: number[] = [];
    for (const cur of layer) {
      const r = (cur / C) | 0, c = cur % C;
      for (const [dr, dc] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nr = r + dr, nc = c + dc;
        if (nr < 0 || nc < 0 || nr >= R || nc >= C) continue;
        const n = nr * C + nc, idx = (t + 1) * N + n;
        if (prev[idx] !== -1 || n === bad) continue;
        const cell = room.grid[nr][nc];
        if (cell.t === "wall" || cell.t === "emit" || (cell.t === "door" && (dr || dc) && !pr.open[t][cell.k])) continue;
        const hit = pr.beam[t + 1].has(nr + "," + nc);
        if (hit && !(zapOk && n === goal)) continue;
        prev[idx] = cur;
        if (n === goal) {
          const path: Pos[] = [];
          for (let tt = t + 1, k = n; tt >= t0; tt--) { path.unshift([(k / C) | 0, k % C]); k = prev[tt * N + k]; }
          return path;
        }
        next.push(n);
      }
    }
    layer = next;
  }
  return null;
}

/** เล่นแผน (ตำแหน่งทุกจังหวะ) ด้วยกติกาจริง: ทุกจังหวะที่ต้องขยับ สั่งเดินไปช่องถัดไป 1 ช่อง */
export function runPlan(room: Room, ghosts: Ghost[], plan: Pos[]) {
  const r = newRound(room, ghosts);
  for (let t = 0; t < TICKS && !r.outcome; t++) {
    const nx = plan[t + 1];
    r.path = nx && key(nx) !== key(r.p) ? [[...nx] as Pos] : [];
    step(room, ghosts, r);
  }
  return r;
}

export function autoSolveTimed(def: LevelDef | Room): SolveResult {
  const room = "grid" in def ? def : parseRoom(def);
  const ghosts: Ghost[] = [], plan: Pos[] = [], rounds: Pos[][] = [];
  const left = targetsOf(room).sort((a, b) => b.p[0] - a.p[0]);
  while (left.length) {
    const pr = probe(room, ghosts);
    let done = false;
    for (let i = 0; i < left.length && !done; i++) {
      const tg = left[i], path = timedPath(room, pr, tg.p, true, room.exit);
      if (!path) continue;
      const r = runPlan(room, ghosts, path);
      if (r.outcome === "win" || key(r.rec[r.rec.length - 1]) !== key(tg.p)) continue;
      ghosts.push(toGhost(r)); plan.push(tg.p); rounds.push(path); left.splice(i, 1); done = true;
    }
    if (!done) return { ok: false, ghosts: ghosts.length, why: `ส่งเงาไปเป้าหมายที่เหลือไม่ได้ (${left.map(t => t.p.join(",")).join(" ")})` };
  }
  const path = timedPath(room, probe(room, ghosts), room.exit, false, null);
  if (!path) return { ok: false, ghosts: ghosts.length, why: "ไม่มีทางไปทางออกทันเวลา" };
  const r = runPlan(room, ghosts, path);
  if (r.outcome !== "win") return { ok: false, ghosts: ghosts.length, why: `รอบสุดท้ายไม่ผ่าน (${r.outcome})` };
  rounds.push(path);
  return { ok: true, ghosts: ghosts.length, plan, rounds, slack: TICKS - r.t };
}
