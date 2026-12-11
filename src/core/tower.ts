import { DIRS, type LevelDef, type SkillId } from "./sim";
import { autoSolve, autoSolveTimed } from "./solve";
import { solveSkill, SAVES_GHOST } from "./skillsolve";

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
  skillEvery: 5, skillFrom: 10,                // ห้องสกิล: ชั้น 10, 15, 20 … (skillFloor)
  skillSalt: 3 * 7777777,                      // seed ห้องสกิลแม่แบบเฉพาะ (+ seedSalt) · ย้อนเปลวใช้ salt นี้กับตัวสุ่มปกติ
  skillPillarsT3: 2,                           // ย้อนเปลว: เสาเพิ่ม +2 (ทางเดินแคบ)
  seedSalt: 2 * 7777777,                       // seed รุ่น 2 = สูตรรุ่น 1 + salt
  darkSeed: 31337,                             // ตัวสุ่มแยกสำหรับห้องมืด (floor × 31337 + 2) ไม่เลื่อนผังห้อง
} as const;

export const extraPillars = (f: number) => f < TOWER_V2.extraFrom ? 0 : Math.min(TOWER_V2.extraMax, 1 + Math.floor((f - TOWER_V2.extraFrom) / TOWER_V2.extraEvery));
export const pulseCount = (f: number) => (f >= TOWER_V2.pulse1 ? 1 : 0) + (f >= TOWER_V2.pulse2 ? 1 : 0);
export const isDarkFloor = (f: number) => f >= TOWER_V2.darkFrom && f > TOWER_V2.keepV1Until
  && rng(f * TOWER_V2.darkSeed + 2)() < (f >= TOWER_V2.darkHiFrom ? TOWER_V2.darkHi : TOWER_V2.darkLo);

// ⚠️ ผังชั้น 1–500 ของรุ่น 2 ล็อกด้วย V2_FINGERPRINT ใน scripts/check.ts · ปล่อยแอป sv 2 แล้วห้ามแก้ (ทำรุ่น 3 + SIM_VERSION 3 แทน)
export function genTowerV2(floor: number): LevelDef {
  if (floor <= TOWER_V2.keepV1Until) return genTowerV1(floor);
  const sk = skillFloor(floor);
  if (sk === "l1") return genV2Room(floor, { dark: true, nPulse: pulseCount(floor), pillarBonus: 0, salt: 0, skill: sk });
  if (sk === "t3") return genV2Room(floor, { dark: false, nPulse: Math.max(1, pulseCount(floor)), pillarBonus: TOWER_V2.skillPillarsT3, salt: TOWER_V2.skillSalt, skill: sk });
  if (sk) return genSkillTemplate(floor, sk);
  return genV2Room(floor, { dark: isDarkFloor(floor), nPulse: pulseCount(floor), pillarBonus: 0, salt: 0 });
}

/** ตัวสุ่มห้องปกติรุ่น 2 · ห้องสกิลส่องไกล/ย้อนเปลวใช้ตัวนี้ด้วย (skill + ค่าที่ต่างกัน) แล้วต้องผ่านตัวแก้แบบใช้สกิลด้วย */
function genV2Room(floor: number, o: { dark: boolean; nPulse: number; pillarBonus: number; salt: number; skill?: SkillId }): LevelDef {
  const { dark, nPulse } = o;
  for (let attempt = 0; attempt < 300; attempt++) {
    const R = rng(floor * 7919 + attempt * 104729 + 13 + TOWER_V2.seedSalt + o.salt), ri = (a: number, b: number) => a + Math.floor(R() * (b - a + 1));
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
    const P = Math.min(TOWER_V2.pillarsBase, Math.floor((floor - 1) / 2)) + extraPillars(floor) + o.pillarBonus;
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
    if (o.skill) skillText(def, floor, o.skill, D + Lz, parts, extra);
    const res = autoSolveTimed(def);
    if (!res.ok || res.ghosts > def.par) continue;
    if (o.skill && !skillOk(def, o.skill)) continue;
    return def;
  }
  throw new Error(`สุ่มห้องชั้น ${floor} ไม่สำเร็จ`);
}

// ---------- ห้องสกิล ทุก 5 ชั้นจากชั้น 10 (GAME_DESIGN ข้อ 1.3 ง.) · ⚠️ หลังปล่อยห้ามแก้ (ผังห้องของผู้เล่นจะเปลี่ยน) ----------
// แม่แบบหมุนตามลำดับห้องสอน · ทุกห้องต้องผ่านทั้งตัวแก้เงาอย่างเดียว (par = จำนวนเงานั้น ทุกคนได้ 3 ดาว) และตัวแก้แบบใช้สกิล (skillsolve.ts)
// ไม่มีดาวพิเศษ ไม่มีของรางวัลใหม่ (ดาวหอคอยยังเป็น 1 ดวงต่อชั้นเหมือนเดิม)
export const SKILL_FLOOR_ORDER: readonly SkillId[] = ["l1", "l2", "t2", "l3", "s2", "s3", "t3", "cap"];
const SKILL_INFO: Record<string, { name: string; how: string }> = {
  l1: { name: "ส่องไกล", how: "วงแสงกว้างขึ้น เห็นปืนเลเซอร์ในความมืด" },
  l2: { name: "เปลวพุ่ง", how: "ยืนใต้เลเซอร์แถวล่างทางออก แล้วพุ่งข้ามไปเลย ไม่ต้องใช้เงาบัง" },
  t2: { name: "หยุดเปลว", how: "รอใต้เลเซอร์กะพริบ 2 เส้น พอดับพร้อมกันกดหยุดเวลา แล้วเดินขึ้นสบาย ๆ" },
  l3: { name: "โคมค้างไว้", how: "ยืนบนสวิตช์ วางโคม แล้วรีบผ่านประตูภายใน 3 วินาที ไม่ต้องใช้เงากด" },
  s2: { name: "ควันหน่วงเวลา", how: "เงาตัวเดียวเฝ้า a แล้วย้ายไป b · ตั้งให้ออกตัวช้าลงให้ทันจังหวะ" },
  s3: { name: "ควันกระจก", how: "สวิตช์ a กับ b อยู่ตรงข้ามกันพอดี เปิดเงากระจกให้เงาบน a ไปยืน b ให้" },
  t3: { name: "ย้อนเปลว", how: "ทางแคบมีเลเซอร์กะพริบ ก้าวผิดจังหวะแล้วย้อนกลับไปลองใหม่ได้" },
  cap: { name: "แยกเปลว", how: "แยกดวงที่สองไปเฝ้าสวิตช์ a แล้วพาดวงแรกผ่านประตู ไม่ต้องใช้เงากด a" },
};

/** สกิลของห้องสกิลชั้นนี้ หรือ null ถ้าเป็นชั้นปกติ · ชั้น 10, 15, 20 … ใช้แม่แบบ (ชั้น/5 − 2) % 8 */
export function skillFloor(f: number): SkillId | null {
  if (f < TOWER_V2.skillFrom || f % TOWER_V2.skillEvery !== 0 || f <= TOWER_V2.keepV1Until) return null;
  return SKILL_FLOOR_ORDER[(f / TOWER_V2.skillEvery - TOWER_V2.skillFrom / TOWER_V2.skillEvery) % SKILL_FLOOR_ORDER.length];
}

function skillText(def: LevelDef, floor: number, sk: SkillId, par: number, parts: string[], extra = "") {
  const info = SKILL_INFO[sk], fewer = SAVES_GHOST.has(sk) ? " · ใช้เงาน้อยกว่านี้ได้" : "";
  def.skill = sk;
  def.tip = `ห้องสกิล: ${info.name} ช่วยได้${fewer}`;
  def.hint = `ห้องสกิล ชั้น ${floor} · ${parts.join(" · ")}<br>สกิลแนะนำ: <b>${info.name}</b> ${info.how}${fewer}`
    + `<br>ไม่มีสกิลก็ผ่านได้ด้วยเงา ${par} ตัว (3 ดาว)${extra ? "<br>" + extra : ""}`;
}

/** ห้องสกิลต้องผ่านด้วยสกิลของมัน · สกิลที่ช่วยประหยัดเงาต้องใช้เงาน้อยกว่า par จริง */
function skillOk(def: LevelDef, sk: SkillId) {
  const s = solveSkill(def, sk);
  return s.ok && (SAVES_GHOST.has(sk) ? s.ghosts < def.par : s.ghosts <= def.par);
}

/** แม่แบบห้องสกิลที่สร้างเอง (เปลวพุ่ง หยุดเปลว โคม หน่วงเวลา กระจก แยกเปลว) · ไม่มืด ไม่มีเลเซอร์กะพริบนอกจากที่แม่แบบกำหนด */
function genSkillTemplate(floor: number, sk: SkillId): LevelDef {
  for (let attempt = 0; attempt < 300; attempt++) {
    const R = rng(floor * 7919 + attempt * 104729 + 13 + TOWER_V2.seedSalt + TOWER_V2.skillSalt), ri = (a: number, b: number) => a + Math.floor(R() * (b - a + 1));
    const pick = <T>(arr: T[]) => arr.splice(Math.floor(R() * arr.length), 1)[0];
    const g: string[][] = Array.from({ length: 9 }, (_, r) => Array.from({ length: 7 }, (_, c) => (r === 0 || r === 8 || c === 0 || c === 6) ? "#" : "."));
    const keep = new Set<string>();   // ช่องที่ห้ามวางเสา
    const gaps: [number, number][] = [], lanes: number[] = [], blockers: [number, number][] = [], sw: [number, number][] = [];
    const door = (row: number, k: string) => { const gap = ri(1, 5); for (let c = 1; c < 6; c++) g[row][c] = "#"; g[row][gap] = k; gaps.push([row, gap]); keep.add(`${row - 1},${gap}`); keep.add(`${row + 1},${gap}`); };
    const laser = (row: number) => {
      lanes.push(row);
      if (ri(0, 1)) { g[row][0] = ">"; blockers.push([row, 1]); keep.add(`${row + 1},1`); } else { g[row][6] = "<"; blockers.push([row, 5]); keep.add(`${row + 1},5`); }
    };
    const start: [number, number] = [7, ri(1, 5)], exit: [number, number] = [1, ri(1, 5)];
    let pillRows: number[] = [], parts: string[] = [];
    if (sk === "l2") {          // เลเซอร์นิ่งแถวใต้ทางออก + ประตู 1 บาน · แถว 3 โล่ง (จุดพุ่ง)
      laser(2); door(4, "A"); pillRows = [5, 6, 7];
      parts = ["ประตู 1 บาน", "เลเซอร์ 1 เส้นใต้ทางออก"];
    } else if (sk === "t2") {   // เลเซอร์กะพริบ 2 เส้นติดกัน จังหวะต่างกัน + ประตู 1 + เลเซอร์นิ่ง 1
      if (ri(0, 1)) { g[2][0] = "}"; g[3][6] = "{"; } else { g[2][6] = "{"; g[3][0] = "}"; }
      door(4, "A"); laser(6); pillRows = [5, 7];
      parts = ["ประตู 1 บาน", "เลเซอร์ 1 เส้น", "กะพริบ 2 เส้นติดกัน"];
    } else if (sk === "l3") {   // ประตูบนสุด + เลเซอร์นิ่ง 1 · สวิตช์อยู่ใกล้ประตู
      door(2, "A"); laser(ri(4, 5)); pillRows = [3, 4, 5, 6, 7];
      parts = ["ประตู 1 บาน", "เลเซอร์ 1 เส้น"];
    } else if (sk === "s2") {   // ประตู 2 บานเรียงกัน สวิตช์ทั้งคู่อยู่ล่าง (ส่งไม้ต่อ)
      door(2, "B"); door(4, "A"); pillRows = [3, 5, 6, 7];
      parts = ["ประตู 2 บาน"];
    } else if (sk === "s3") {   // ประตู 2 บาน · สวิตช์ a/b แถวเดียวกันตรงข้ามซ้าย-ขวาพอดี + เลเซอร์นิ่ง 1
      door(2, "B"); door(4, "A"); laser(6); pillRows = [3, 5, 7];
      parts = ["ประตู 2 บาน", "เลเซอร์ 1 เส้น", "สวิตช์คู่ตรงข้าม"];
    } else if (sk === "cap") {  // เลเซอร์นิ่ง 2 เส้นเหนือประตู 1 บาน · สวิตช์ใกล้จุดเริ่ม
      laser(2); laser(3); door(5, "A"); pillRows = [4, 6, 7];
      parts = ["ประตู 1 บาน", "เลเซอร์ 2 เส้น"];
    }
    g[start[0]][start[1]] = "S"; g[exit[0]][exit[1]] = "E";
    if (blockers.some(([br, bc]) => g[br + 1][bc] === "#")) continue;
    // สวิตช์: ใต้ประตูล่างสุด ไม่อยู่ในแถวเลเซอร์ · s3 = คู่ตรงข้าม (คอลัมน์ c กับ 6 − c)
    const low = Math.max(...gaps.map(([r]) => r)), nSw = gaps.length;
    const swCand: [number, number][] = [];
    for (let r = low + 1; r <= 7; r++) for (let c = 1; c <= 5; c++) if (!lanes.includes(r) && g[r][c] === ".") swCand.push([r, c]);
    if (sk === "s3") {
      const pairs = swCand.filter(([r, c]) => c < 3 && g[r][6 - c] === ".");
      if (!pairs.length) continue;
      const [r, c] = pick(pairs), flip = ri(0, 1);
      sw.push([r, flip ? 6 - c : c], [r, flip ? c : 6 - c]);
    } else {
      if (swCand.length < nSw) continue;
      for (let k = 0; k < nSw; k++) sw.push(pick(swCand));
    }
    sw.forEach(([r, c], k) => { g[r][c] = "ab"[k]; keep.add(`${r},${c}`); });
    // เสา: เสาพื้นฐาน 2 + เสาเพิ่มตามชั้น · ห้ามขวางเลน ช่องข้างประตู ช่องใต้จุดบัง
    const pillCand: [number, number][] = [];
    for (const r of pillRows) for (let c = 1; c <= 5; c++) if (g[r][c] === "." && !lanes.includes(r) && !keep.has(`${r},${c}`)) pillCand.push([r, c]);
    const P = 2 + extraPillars(floor);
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
    const def: LevelDef = { name: `หอคอย ชั้น ${floor}`, par: 0, tower: true, hint: "", map: g.map(r => r.join("")) };
    const res = autoSolveTimed(def);
    if (!res.ok || res.ghosts > 4) continue;
    def.par = res.ghosts;
    skillText(def, floor, sk, res.ghosts, parts);
    if (!skillOk(def, sk)) continue;
    return def;
  }
  throw new Error(`สุ่มห้องสกิลชั้น ${floor} ไม่สำเร็จ`);
}
