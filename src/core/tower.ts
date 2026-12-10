import { DIRS, type LevelDef } from "./sim";
import { autoSolve, autoSolveTimed } from "./solve";

// หอคอย ∞: สุ่มห้องแบบ "สร้างจากคำตอบ" · สวิตช์ทุกตัวอยู่ใต้ประตูทั้งหมด · เลเซอร์ทุกเส้นมีช่องข้างปืนให้เงายืนบัง
// ห้องของแต่ละชั้นสุ่มจาก seed ของเลขชั้น จึงเหมือนเดิมทุกครั้ง · ⚠️ หลังปล่อยเกมห้ามแก้ตัวสุ่ม (ห้องของผู้เล่นจะเปลี่ยน)
// ทุกชั้นต้องผ่านตัวแก้อัตโนมัติ (เล่นจริงด้วยกติกาเกม) ก่อนส่งให้ผู้เล่น · scripts/check.ts ตรวจซ้ำ
// มี 2 รุ่น (GAME_DESIGN ข้อ 1): รุ่น 1 = genTowerV1 แช่แข็ง (หลักฐาน sv 1 ของแอปเก่า) · รุ่น 2 = genTowerV2 (sv 2) · genTower(floor, sv) เลือกรุ่น

export const TOWER_MAX_DIST = 26;   // จุดสำคัญต้องเดินถึงภายในกี่จังหวะ

function rng(seed: number) {
  return () => {
    seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/** เลือกตัวสุ่มตามรุ่นกติกา (sv ของหลักฐาน) · sv 1 = รุ่น 1 · sv ≥ 2 = รุ่น 2 */
export function genTower(floor: number, sv: number): LevelDef {
  return sv <= 1 ? genTowerV1(floor) : genTowerV2(floor);
}

/** ⚠️ รุ่น 1: แช่แข็ง ห้ามแก้แม้แต่บรรทัดเดียว (scripts/check.ts เทียบลายนิ้วมือชั้น 1–200 กับของเดิม) */
export function genTowerV1(floor: number): LevelDef {
  for (let attempt = 0; attempt < 300; attempt++) {
    const R = rng(floor * 7919 + attempt * 104729 + 13), ri = (a: number, b: number) => a + Math.floor(R() * (b - a + 1));
    const pick = <T>(arr: T[]) => arr.splice(Math.floor(R() * arr.length), 1)[0];
    const elements = Math.min(4, 1 + Math.floor((floor - 1) / 2));
    let D = ri(0, Math.min(2, elements)), Lz = elements - D;
    if (Lz > 2) { D += Lz - 2; Lz = 2; }
    const g: string[][] = Array.from({ length: 9 }, (_, r) => Array.from({ length: 7 }, (_, c) => (r === 0 || r === 8 || c === 0 || c === 6) ? "#" : "."));
    const doorRows = D === 2 ? [4, 2] : D === 1 ? [ri(0, 1) ? 4 : 2] : [];   // ตัวแรก = ประตู A (ล่าง)
    const gaps: [number, number][] = [];
    doorRows.forEach((row, k) => { const gap = ri(1, 5); for (let c = 1; c < 6; c++) g[row][c] = "#"; g[row][gap] = "AB"[k]; gaps.push([row, gap]); });
    const laneCand = [2, 3, 4, 5, 6].filter(r => !doorRows.includes(r)), lanes: number[] = [];
    for (let k = 0; k < Lz && laneCand.length; k++) lanes.push(pick(laneCand));
    if (lanes.length < Lz) continue;
    const blockers: [number, number][] = [];
    for (const r of lanes) { if (ri(0, 1)) { g[r][0] = ">"; blockers.push([r, 1]); } else { g[r][6] = "<"; blockers.push([r, 5]); } }
    const start: [number, number] = [7, ri(1, 5)], exit: [number, number] = [1, ri(1, 5)];
    g[start[0]][start[1]] = "S"; g[exit[0]][exit[1]] = "E";
    const low = doorRows.length ? Math.max(...doorRows) : 0;
    const swCand: [number, number][] = [], sw: [number, number][] = [];
    for (let r = low + 1; r <= 7; r++) for (let c = 1; c <= 5; c++) if (!lanes.includes(r) && g[r][c] === ".") swCand.push([r, c]);
    if (swCand.length < D) continue;
    for (let k = 0; k < D; k++) { const p = pick(swCand); g[p[0]][p[1]] = "ab"[k]; sw.push(p); }
    // เสากลางห้อง: เพิ่มตามชั้น แต่ห้ามขวางเลนเลเซอร์ ช่องประตู หรือช่องข้างปืน
    // ช่องใต้จุดบังต้องเป็นทางเดิน เงาจะเดินขึ้นไปบังได้ตรง ๆ โดยไม่ต้องเดินเลียบลำแสง
    if (blockers.some(([br, bc]) => g[br + 1][bc] === "#")) continue;
    const near = (r: number, c: number) => gaps.some(([gr, gc]) => gc === c && Math.abs(gr - r) === 1) || blockers.some(([br, bc]) => (br === r || br + 1 === r) && bc === c);
    const pillCand: [number, number][] = [];
    for (let r = 1; r <= 7; r++) for (let c = 1; c <= 5; c++) if (g[r][c] === "." && !lanes.includes(r) && !near(r, c)) pillCand.push([r, c]);
    const P = Math.min(4, Math.floor((floor - 1) / 2));
    for (let k = 0; k < P && pillCand.length; k++) { const p = pick(pillCand); g[p[0]][p[1]] = "#"; }
    // ทุกจุดสำคัญต้องเดินถึงภายในเวลา (เปิดประตูทุกบาน)
    const dist = new Map<string, number>([[start.join(), 0]]), q: [number, number][] = [start];
    while (q.length) {
      const [r, c] = q.shift()!, d = dist.get(r + "," + c)!;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nr = r + dr, nc = c + dc, ch = g[nr][nc];
        if (ch === "#" || ch in DIRS || dist.has(nr + "," + nc)) continue;
        dist.set(nr + "," + nc, d + 1); q.push([nr, nc]);
      }
    }
    if (![exit, ...sw, ...blockers].every(t => dist.has(t.join()) && dist.get(t.join())! <= TOWER_MAX_DIST)) continue;
    const parts: string[] = [];
    if (D) parts.push(`ประตู ${D} บาน`);
    if (Lz) parts.push(`เลเซอร์ ${Lz} เส้น`);
    const def: LevelDef = { name: `หอคอย ชั้น ${floor}`, par: D + Lz, tower: true,
      hint: `ห้องสุ่มชั้น ${floor} · ${parts.join(" · ")}`, tip: parts.join(" · "), map: g.map(r => r.join("")) };
    // เก็บเฉพาะห้องที่ตัวแก้อัตโนมัติเล่นผ่านจริงด้วยเงา ≤ par
    const res = autoSolve(def);
    if (!res.ok || res.ghosts > def.par) continue;
    return def;
  }
  throw new Error(`สุ่มห้องชั้น ${floor} ไม่สำเร็จ`);
}

// ---------- รุ่น 2 (GAME_DESIGN ข้อ 1.5) · ค่าทั้งหมดอยู่ที่นี่ที่เดียว · ⚠️ หลังปล่อยห้ามแก้ (ผังห้องของผู้เล่นจะเปลี่ยน) ----------
export const TOWER_V2 = {
  keepV1Until: 8,                              // ชั้น ≤ 8 ใช้รุ่น 1 ตรง ๆ (ห้องเหมือนเดิมทุกช่อง)
  pillarsBase: 4,                              // เสาพื้นฐาน
  extraFrom: 10, extraEvery: 8, extraMax: 3,   // เสาเพิ่ม(f) = f < 10 ? 0 : min(3, 1 + floor((f − 10) / 8))
  pulse1: 12,                                  // เลเซอร์กะพริบเส้นที่ 1 (แถวทางออก)
  pulse2: 30,                                  // เส้นที่ 2 (แถวว่างที่เหลือระหว่างเลนเลเซอร์)
  darkFrom: 15, darkLo: 0.25, darkHiFrom: 40, darkHi: 0.40,
  darkRevealTicks: 6,                          // ห้องมืด: สว่าง 6 จังหวะแรกของรอบแรก (วาดอย่างเดียว ไม่แตะ sim)
  skillEvery: 5, skillFrom: 10,                // ห้องสกิล (เฟส 2 ยังไม่ทำ)
  seedSalt: 2 * 7777777,                       // seed รุ่น 2 = สูตรรุ่น 1 + salt
  darkSeed: 31337,                             // ตัวสุ่มแยกสำหรับห้องมืด (floor × 31337 + 2) ไม่เลื่อนผังห้อง
} as const;

export const extraPillars = (f: number) => f < TOWER_V2.extraFrom ? 0 : Math.min(TOWER_V2.extraMax, 1 + Math.floor((f - TOWER_V2.extraFrom) / TOWER_V2.extraEvery));
export const pulseCount = (f: number) => (f >= TOWER_V2.pulse1 ? 1 : 0) + (f >= TOWER_V2.pulse2 ? 1 : 0);
export const isDarkFloor = (f: number) => f >= TOWER_V2.darkFrom && f > TOWER_V2.keepV1Until
  && rng(f * TOWER_V2.darkSeed + 2)() < (f >= TOWER_V2.darkHiFrom ? TOWER_V2.darkHi : TOWER_V2.darkLo);

export function genTowerV2(floor: number): LevelDef {
  if (floor <= TOWER_V2.keepV1Until) return genTowerV1(floor);
  const dark = isDarkFloor(floor), nPulse = pulseCount(floor);
  for (let attempt = 0; attempt < 300; attempt++) {
    const R = rng(floor * 7919 + attempt * 104729 + 13 + TOWER_V2.seedSalt), ri = (a: number, b: number) => a + Math.floor(R() * (b - a + 1));
    const pick = <T>(arr: T[]) => arr.splice(Math.floor(R() * arr.length), 1)[0];
    const elements = Math.min(4, 1 + Math.floor((floor - 1) / 2));
    let D = ri(0, Math.min(2, elements)), Lz = elements - D;
    if (Lz > 2) { D += Lz - 2; Lz = 2; }
    const g: string[][] = Array.from({ length: 9 }, (_, r) => Array.from({ length: 7 }, (_, c) => (r === 0 || r === 8 || c === 0 || c === 6) ? "#" : "."));
    const doorRows = D === 2 ? [4, 2] : D === 1 ? [ri(0, 1) ? 4 : 2] : [];
    const gaps: [number, number][] = [];
    doorRows.forEach((row, k) => { const gap = ri(1, 5); for (let c = 1; c < 6; c++) g[row][c] = "#"; g[row][gap] = "AB"[k]; gaps.push([row, gap]); });
    const laneCand = [2, 3, 4, 5, 6].filter(r => !doorRows.includes(r)), lanes: number[] = [];
    for (let k = 0; k < Lz && laneCand.length; k++) lanes.push(pick(laneCand));
    if (lanes.length < Lz) continue;
    // เลเซอร์กะพริบ: แถวทางออก แล้วแถวว่างที่เหลือ · แถวนี้ห้ามมีเสา/สวิตช์ (ลำแสงยาวเต็มแถว)
    const pulseRows: number[] = [];
    if (nPulse >= 1) pulseRows.push(1);
    if (nPulse >= 2 && laneCand.length) pulseRows.push(pick(laneCand));
    if (pulseRows.length < nPulse) continue;
    for (const r of pulseRows) { if (ri(0, 1)) g[r][0] = "}"; else g[r][6] = "{"; }
    const blockers: [number, number][] = [];
    for (const r of lanes) { if (ri(0, 1)) { g[r][0] = ">"; blockers.push([r, 1]); } else { g[r][6] = "<"; blockers.push([r, 5]); } }
    const start: [number, number] = [7, ri(1, 5)], exit: [number, number] = [1, ri(1, 5)];
    g[start[0]][start[1]] = "S"; g[exit[0]][exit[1]] = "E";
    const low = doorRows.length ? Math.max(...doorRows) : 0, busy = (r: number) => lanes.includes(r) || pulseRows.includes(r);
    const swCand: [number, number][] = [], sw: [number, number][] = [];
    for (let r = low + 1; r <= 7; r++) for (let c = 1; c <= 5; c++) if (!busy(r) && g[r][c] === ".") swCand.push([r, c]);
    if (swCand.length < D) continue;
    for (let k = 0; k < D; k++) { const p = pick(swCand); g[p[0]][p[1]] = "ab"[k]; sw.push(p); }
    if (blockers.some(([br, bc]) => g[br + 1][bc] === "#")) continue;
    const near = (r: number, c: number) => gaps.some(([gr, gc]) => gc === c && Math.abs(gr - r) === 1) || blockers.some(([br, bc]) => (br === r || br + 1 === r) && bc === c);
    const pillCand: [number, number][] = [];
    for (let r = 1; r <= 7; r++) for (let c = 1; c <= 5; c++) if (g[r][c] === "." && !busy(r) && !near(r, c)) pillCand.push([r, c]);
    const P = Math.min(TOWER_V2.pillarsBase, Math.floor((floor - 1) / 2)) + extraPillars(floor);
    for (let k = 0; k < P && pillCand.length; k++) { const p = pick(pillCand); g[p[0]][p[1]] = "#"; }
    const dist = new Map<string, number>([[start.join(), 0]]), q: [number, number][] = [start];
    while (q.length) {
      const [r, c] = q.shift()!, d = dist.get(r + "," + c)!;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nr = r + dr, nc = c + dc, ch = g[nr][nc];
        if (ch === "#" || ch in DIRS || dist.has(nr + "," + nc)) continue;
        dist.set(nr + "," + nc, d + 1); q.push([nr, nc]);
      }
    }
    if (![exit, ...sw, ...blockers].every(t => dist.has(t.join()) && dist.get(t.join())! <= TOWER_MAX_DIST)) continue;
    const parts: string[] = [];
    if (D) parts.push(`ประตู ${D} บาน`);
    if (Lz) parts.push(`เลเซอร์ ${Lz} เส้น`);
    if (nPulse) parts.push(`กะพริบ ${nPulse} เส้น`);
    if (dark) parts.push("ห้องมืด");
    const extra = [
      nPulse ? "เลเซอร์กะพริบ (วงประรอบปืน) ไม่ต้องใช้เงาบัง แต่ต้องข้ามตอนดับ · เส้นจางขึ้นก่อนติด 1 จังหวะ" : "",
      dark ? "ห้องมืด: ผังห้องสว่างให้ดูตอนเริ่มรอบแรก แล้วเห็นแค่รอบตัว เงา และทางออก" : "",
    ].filter(Boolean).join("<br>");
    const def: LevelDef = { name: `หอคอย ชั้น ${floor}`, par: D + Lz, tower: true, ...(dark ? { dark: true } : {}),
      hint: `ห้องสุ่มชั้น ${floor} · ${parts.join(" · ")}${extra ? "<br>" + extra : ""}`,
      tip: floor === TOWER_V2.pulse1 ? "ใหม่! เลเซอร์กะพริบ: ข้ามตอนดับ" : [`ประตู ${D}`, `เลเซอร์ ${Lz}`, nPulse ? `กะพริบ ${nPulse}` : "", dark ? "ห้องมืด" : ""].filter(Boolean).join(" · "), map: g.map(r => r.join("")) };
    const res = autoSolveTimed(def);
    if (!res.ok || res.ghosts > def.par) continue;
    return def;
  }
  throw new Error(`สุ่มห้องชั้น ${floor} ไม่สำเร็จ`);
}
