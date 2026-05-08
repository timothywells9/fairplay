import React, { useState, useEffect } from "react";
import {
  Plus, X, Lock, Unlock, Shuffle, ChevronRight, AlertCircle, Trophy, Copy, Check,
  Users, BarChart3, ArrowLeft, Save, CheckCircle2, Edit3, Trash2, Home
} from "lucide-react";

// ===== Constants =====
const POSITIONS = ["GK", "DEF", "MID_L", "MID_R", "ATT"];
const POSITION_LABELS = { GK: "GK", DEF: "DEF", MID_L: "MID L", MID_R: "MID R", ATT: "ATT" };
const OUTFIELD = ["DEF", "MID_L", "MID_R", "ATT"];
const QUARTERS = [1, 2, 3, 4];
const QUARTER_MINS = 10;

const STORAGE_KEYS = {
  SQUAD: "fairplay:squad",
  MATCHES: "fairplay:matches",
};

const DEFAULT_SQUAD = [
  "Alfie", "Oscar", "Leo", "Jack", "Freddie",
  "Harry", "Noah", "Arthur", "Charlie",
];

// ===== Utilities =====
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function bestPossibleSpread(N) {
  return (20 % N === 0) ? 0 : QUARTER_MINS;
}

function formatDate(isoDate) {
  if (!isoDate) return "";
  try {
    const d = new Date(isoDate);
    return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  } catch { return isoDate; }
}

function uid() { return crypto.randomUUID(); }

// ===== Storage (localStorage-based) =====
const mem = { squad: null, matches: null };

async function loadSquad() {
  try {
    const v = localStorage.getItem(STORAGE_KEYS.SQUAD);
    return v ? JSON.parse(v) : null;
  } catch { return mem.squad; }
}
async function saveSquad(squad) {
  mem.squad = squad;
  try { localStorage.setItem(STORAGE_KEYS.SQUAD, JSON.stringify(squad)); } catch {}
}
async function loadMatches() {
  try {
    const v = localStorage.getItem(STORAGE_KEYS.MATCHES);
    return v ? JSON.parse(v) : [];
  } catch { return mem.matches || []; }
}
async function saveMatches(matches) {
  mem.matches = matches;
  try { localStorage.setItem(STORAGE_KEYS.MATCHES, JSON.stringify(matches)); } catch {}
}

// ===== Season stats aggregation =====
function computeSeasonStats(squad, matches) {
  const stats = {};
  squad.forEach((p) => {
    stats[p.id] = { id: p.id, name: p.name, totalMins: 0, totalGkMins: 0, matchesPlayed: 0, matchesBenched: 0 };
  });
  const played = matches.filter((m) => m.status === "played");
  for (const m of played) {
    const source = m.actuals || m.lineup;
    const playerMins = {};
    const playerGk = {};
    QUARTERS.forEach((q) => {
      POSITIONS.forEach((pos) => {
        const pid = source[q]?.[pos];
        if (!pid || !stats[pid]) return;
        playerMins[pid] = (playerMins[pid] || 0) + QUARTER_MINS;
        if (pos === "GK") playerGk[pid] = (playerGk[pid] || 0) + QUARTER_MINS;
      });
    });
    for (const pid of Object.keys(playerMins)) {
      if (!stats[pid]) continue;
      stats[pid].totalMins += playerMins[pid];
      stats[pid].totalGkMins += playerGk[pid] || 0;
      stats[pid].matchesPlayed += 1;
    }
    for (const p of squad) {
      if (!playerMins[p.id] && m.squadIds?.includes(p.id)) {
        stats[p.id].matchesBenched += 1;
      }
    }
  }
  return stats;
}

// ===== Planner algorithm (season-aware) =====
function generatePlan(players, pins, seasonStats = null) {
  const N = players.length;
  if (N < 5) return { lineup: null, warnings: ["Need at least 5 players"] };

  const warnings = [];
  const ids = players.map((p) => p.id);
  const TOTAL_SLOTS = 20;
  const baseQuarters = Math.floor(TOTAL_SLOTS / N);
  const extraPlayers = TOTAL_SLOTS - baseQuarters * N;

  const lineup = {};
  QUARTERS.forEach((q) => {
    lineup[q] = {};
    POSITIONS.forEach((pos) => { lineup[q][pos] = pins[`${q}-${pos}`] || null; });
  });

  for (const q of QUARTERS) {
    const pinnedThisQ = POSITIONS.map((p) => lineup[q][p]).filter(Boolean);
    const dupes = pinnedThisQ.filter((id, i) => pinnedThisQ.indexOf(id) !== i);
    if (dupes.length) {
      const names = [...new Set(dupes)].map((id) => players.find((p) => p.id === id)?.name).join(", ");
      warnings.push(`Q${q}: ${names} pinned to multiple positions`);
    }
  }

  const stats = {};
  ids.forEach((id) => {
    stats[id] = { onQuarters: new Set(), gkQuarters: new Set(), positionsPlayed: new Set(), targetQuarters: baseQuarters, targetGk: 0 };
  });
  QUARTERS.forEach((q) => {
    POSITIONS.forEach((pos) => {
      const pid = lineup[q][pos];
      if (pid && stats[pid]) {
        stats[pid].onQuarters.add(q);
        if (pos === "GK") stats[pid].gkQuarters.add(q);
        stats[pid].positionsPlayed.add(pos);
      }
    });
  });

  let extrasRemaining = extraPlayers;
  for (const id of ids) {
    if (stats[id].onQuarters.size > stats[id].targetQuarters && extrasRemaining > 0) {
      stats[id].targetQuarters += 1;
      extrasRemaining -= 1;
    }
  }
  const candidatesForExtra = ids.filter((id) => stats[id].targetQuarters === baseQuarters);
  if (seasonStats && Object.values(seasonStats).some((s) => s.totalMins > 0)) {
    candidatesForExtra.sort((a, b) => {
      const diff = (seasonStats[a]?.totalMins || 0) - (seasonStats[b]?.totalMins || 0);
      return diff !== 0 ? diff : Math.random() - 0.5;
    });
  } else {
    const shuffled = shuffle(candidatesForExtra);
    candidatesForExtra.length = 0;
    candidatesForExtra.push(...shuffled);
  }
  for (let i = 0; i < extrasRemaining && i < candidatesForExtra.length; i++) {
    stats[candidatesForExtra[i]].targetQuarters += 1;
  }

  const alreadyGk = new Set();
  QUARTERS.forEach((q) => { if (lineup[q].GK) alreadyGk.add(lineup[q].GK); });
  alreadyGk.forEach((id) => { stats[id].targetGk = Math.max(stats[id].targetGk, 1); });

  const gkSlotsRemaining = QUARTERS.filter((q) => !lineup[q].GK).length;
  const gkCandidates = ids.filter((id) => !alreadyGk.has(id));
  gkCandidates.sort((a, b) => {
    if (seasonStats && Object.values(seasonStats).some((s) => s.totalGkMins > 0)) {
      const gkDiff = (seasonStats[a]?.totalGkMins || 0) - (seasonStats[b]?.totalGkMins || 0);
      if (gkDiff !== 0) return gkDiff;
    }
    const tDiff = stats[b].targetQuarters - stats[a].targetQuarters;
    if (tDiff !== 0) return tDiff;
    return Math.random() - 0.5;
  });
  for (let i = 0; i < gkSlotsRemaining && i < gkCandidates.length; i++) {
    stats[gkCandidates[i]].targetGk = 1;
  }
  if (gkCandidates.length < gkSlotsRemaining) {
    const extraNeeded = gkSlotsRemaining - gkCandidates.length;
    const recyclable = shuffle([...alreadyGk]).concat(gkCandidates);
    for (let i = 0; i < extraNeeded; i++) stats[recyclable[i % recyclable.length]].targetGk += 1;
  }

  const emptyGkQuarters = QUARTERS.filter((q) => !lineup[q].GK);
  for (const q of shuffle(emptyGkQuarters)) {
    const pinnedThisQ = new Set(POSITIONS.map((p) => lineup[q][p]).filter(Boolean));
    const candidates = ids.filter((id) =>
      stats[id].gkQuarters.size < stats[id].targetGk && !pinnedThisQ.has(id) && !stats[id].onQuarters.has(q)
    );
    let chosen;
    if (candidates.length > 0) chosen = shuffle(candidates)[0];
    else {
      const fallback = ids.filter((id) => !pinnedThisQ.has(id) && !stats[id].onQuarters.has(q));
      if (fallback.length === 0) { warnings.push(`Q${q}: no GK available`); continue; }
      chosen = shuffle(fallback)[0];
    }
    lineup[q].GK = chosen;
    stats[chosen].onQuarters.add(q);
    stats[chosen].gkQuarters.add(q);
    stats[chosen].positionsPlayed.add("GK");
  }

  for (const q of QUARTERS) {
    const emptySlots = OUTFIELD.filter((pos) => !lineup[q][pos]);
    for (const pos of emptySlots) {
      const currentOn = new Set(POSITIONS.map((p) => lineup[q][p]).filter(Boolean));
      let candidates = ids.filter((id) => stats[id].onQuarters.size < stats[id].targetQuarters && !currentOn.has(id));
      if (candidates.length === 0) {
        const fallback = ids.filter((id) => !currentOn.has(id));
        if (fallback.length === 0) { warnings.push(`Q${q}: couldn't fill ${POSITION_LABELS[pos]}`); continue; }
        fallback.sort((a, b) => stats[a].onQuarters.size - stats[b].onQuarters.size);
        candidates = [fallback[0]];
      }
      const scored = candidates.map((id) => {
        let score = 0;
        const satLastQ = q > 1 && !stats[id].onQuarters.has(q - 1);
        const budgetRemaining = stats[id].targetQuarters - stats[id].onQuarters.size;
        const satTwoAgo = q > 2 && !stats[id].onQuarters.has(q - 2);
        if (satLastQ) score -= 1000;
        if (satLastQ && satTwoAgo) score -= 500;
        score -= budgetRemaining * 10;
        if (stats[id].positionsPlayed.has(pos)) score += 1;
        return { id, score: score + Math.random() };
      });
      scored.sort((a, b) => a.score - b.score);
      const chosen = scored[0].id;
      lineup[q][pos] = chosen;
      stats[chosen].onQuarters.add(q);
      stats[chosen].positionsPlayed.add(pos);
    }
  }

  for (let i = 0; i < 10; i++) {
    const over = ids.filter((id) => stats[id].onQuarters.size > stats[id].targetQuarters);
    const under = ids.filter((id) => stats[id].onQuarters.size < stats[id].targetQuarters);
    if (over.length === 0 || under.length === 0) break;
    let swapped = false;
    for (const overId of over) {
      for (const underId of under) {
        for (const q of [...stats[overId].onQuarters]) {
          if (stats[underId].onQuarters.has(q)) continue;
          const pos = OUTFIELD.find((p) => lineup[q][p] === overId && !pins[`${q}-${p}`]);
          if (!pos) continue;
          lineup[q][pos] = underId;
          stats[overId].onQuarters.delete(q);
          stats[underId].onQuarters.add(q);
          stats[underId].positionsPlayed.add(pos);
          swapped = true; break;
        }
        if (swapped) break;
      }
      if (swapped) break;
    }
    if (!swapped) break;
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const violators = [];
    for (const p of players) {
      const off = QUARTERS.filter((q) => !stats[p.id].onQuarters.has(q));
      for (let i = 0; i < off.length - 1; i++) {
        if (off[i + 1] === off[i] + 1) { violators.push({ playerId: p.id, offQuarters: [off[i], off[i + 1]] }); break; }
      }
    }
    if (violators.length === 0) break;
    let swapped = false;
    for (const v of violators) {
      const vOn = [...stats[v.playerId].onQuarters];
      for (const offQ of v.offQuarters) {
        for (const pos of OUTFIELD) {
          if (pins[`${offQ}-${pos}`]) continue;
          const otherId = lineup[offQ][pos];
          if (!otherId || otherId === v.playerId) continue;
          const targetQ = vOn.find((oq) => !stats[otherId].onQuarters.has(oq));
          if (!targetQ) continue;
          const vPos = OUTFIELD.find((p) => lineup[targetQ][p] === v.playerId && !pins[`${targetQ}-${p}`]);
          if (!vPos) continue;
          const otherOffAfter = QUARTERS.filter((q) => {
            if (q === offQ) return true;
            if (q === targetQ) return false;
            return !stats[otherId].onQuarters.has(q);
          });
          let createsNewViolation = false;
          for (let i = 0; i < otherOffAfter.length - 1; i++) {
            if (otherOffAfter[i + 1] === otherOffAfter[i] + 1) { createsNewViolation = true; break; }
          }
          if (createsNewViolation) continue;
          lineup[offQ][pos] = v.playerId;
          lineup[targetQ][vPos] = otherId;
          stats[v.playerId].onQuarters.delete(targetQ);
          stats[v.playerId].onQuarters.add(offQ);
          stats[otherId].onQuarters.delete(offQ);
          stats[otherId].onQuarters.add(targetQ);
          stats[v.playerId].positionsPlayed.add(pos);
          stats[otherId].positionsPlayed.add(vPos);
          swapped = true; break;
        }
        if (swapped) break;
      }
      if (swapped) break;
    }
    if (!swapped) break;
  }

  for (const p of players) {
    const on = stats[p.id].onQuarters;
    const off = QUARTERS.filter((q) => !on.has(q));
    for (let i = 0; i < off.length - 1; i++) {
      if (off[i + 1] === off[i] + 1) { warnings.push(`${p.name} sits Q${off[i]} and Q${off[i + 1]} back-to-back`); break; }
    }
  }

  const finalStats = players.map((p) => ({
    id: p.id, name: p.name,
    quartersOn: stats[p.id].onQuarters.size,
    minsPlayed: stats[p.id].onQuarters.size * QUARTER_MINS,
    gkQuarters: stats[p.id].gkQuarters.size,
    positions: Array.from(stats[p.id].positionsPlayed),
  }));
  const mins = finalStats.map((s) => s.minsPlayed);
  const spread = Math.max(...mins) - Math.min(...mins);
  return { lineup, warnings, finalStats, spread };
}

// ================= UI =================

export default function App() {
  const [squad, setSquad] = useState([]);
  const [matches, setMatches] = useState([]);
  const [view, setView] = useState({ name: "home" });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    (async () => {
      let s = await loadSquad();
      if (!s || s.length === 0) {
        s = DEFAULT_SQUAD.map((name) => ({ id: uid(), name }));
        await saveSquad(s);
      }
      const m = await loadMatches();
      setSquad(s);
      setMatches(m || []);
      setLoaded(true);
    })();
  }, []);

  useEffect(() => { if (loaded) saveSquad(squad); }, [squad, loaded]);
  useEffect(() => { if (loaded) saveMatches(matches); }, [matches, loaded]);

  const seasonStats = computeSeasonStats(squad, matches);

  const saveDraftMatch = (plan, date, opponent) => {
    const match = {
      id: uid(),
      date: date || new Date().toISOString().split("T")[0],
      opponent: opponent || "",
      status: "draft",
      squadIds: squad.map((p) => p.id),
      lineup: plan.lineup,
      actuals: null,
    };
    setMatches((prev) => [...prev, match]);
    return match.id;
  };
  const markAsPlayed = (id) => setMatches((prev) => prev.map((m) => m.id === id ? { ...m, status: "played" } : m));
  const updateMatchActuals = (id, actuals) => setMatches((prev) => prev.map((m) => m.id === id ? { ...m, actuals } : m));
  const resetActuals = (id) => setMatches((prev) => prev.map((m) => m.id === id ? { ...m, actuals: null } : m));
  const deleteMatch = (id) => setMatches((prev) => prev.filter((m) => m.id !== id));

  if (!loaded) {
    return <div style={{ ...bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: 32, color: "#d97706" }}>FAIRPLAY</div>
    </div>;
  }

  return (
    <div style={bg}>
      <FontStyles />
      <div style={{ maxWidth: 560, margin: "0 auto", padding: "20px 18px 90px", fontFamily: "'Inter', sans-serif" }}>
        <AppHeader view={view} setView={setView} />
        {view.name === "home" && (
          <HomeView squad={squad} matches={matches} seasonStats={seasonStats} setView={setView} />
        )}
        {view.name === "squad" && (
          <SquadView squad={squad} setSquad={setSquad} />
        )}
        {view.name === "plan-new" && (
          <PlanNewFlow
            squad={squad}
            seasonStats={seasonStats}
            onSave={(plan, date, opponent) => {
              const id = saveDraftMatch(plan, date, opponent);
              setView({ name: "match-view", matchId: id });
            }}
          />
        )}
        {view.name === "match-view" && (
          <MatchView
            match={matches.find((m) => m.id === view.matchId)}
            squad={squad}
            markAsPlayed={markAsPlayed}
            updateMatchActuals={updateMatchActuals}
            resetActuals={resetActuals}
            deleteMatch={(id) => { deleteMatch(id); setView({ name: "home" }); }}
          />
        )}
        {view.name === "season" && (
          <SeasonView
            squad={squad}
            matches={matches}
            seasonStats={seasonStats}
            onMatchClick={(id) => setView({ name: "match-view", matchId: id })}
          />
        )}
        <BottomNav view={view} setView={setView} />
      </div>
    </div>
  );
}

function AppHeader({ view, setView }) {
  const showBack = view.name !== "home";
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
        <div style={{ fontSize: 11, letterSpacing: "0.3em", color: "#d97706", fontWeight: 700 }}>
          MATCHDAY PLANNER — U8s
        </div>
        {showBack && (
          <button onClick={() => setView({ name: "home" })}
            style={{ background: "transparent", color: "#666", padding: 4, display: "flex", alignItems: "center", gap: 4, fontSize: 12 }}>
            <ArrowLeft size={14} /> HOME
          </button>
        )}
      </div>
      <h1 style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: 48, margin: 0, lineHeight: 0.9, letterSpacing: "0.02em" }}>
        FAIR<span style={{ color: "#d97706" }}>PLAY</span>
      </h1>
    </div>
  );
}

function HomeView({ squad, matches, seasonStats, setView }) {
  const played = matches.filter((m) => m.status === "played");
  const drafts = matches.filter((m) => m.status === "draft");
  const sortedMatches = [...matches].sort((a, b) => (b.date || "").localeCompare(a.date || ""));

  return (
    <div className="fade-in">
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 14 }}>
        <StatTile label="SQUAD" value={squad.length} />
        <StatTile label="PLAYED" value={played.length} accent="#059669" />
        <StatTile label="DRAFTS" value={drafts.length} accent={drafts.length > 0 ? "#d97706" : "#999"} />
      </div>

      <button onClick={() => setView({ name: "plan-new" })} style={{
        width: "100%", padding: "20px", borderRadius: 14,
        background: "#d97706", color: "#fff",
        fontSize: 17, fontWeight: 700, letterSpacing: "0.08em",
        display: "flex", alignItems: "center", justifyContent: "center", gap: 10,
        marginBottom: 16, boxShadow: "0 4px 14px rgba(217, 119, 6, 0.25)", border: "none",
      }}>
        <Plus size={20} /> NEW MATCH PLAN
      </button>

      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 12 }}>
          <Label>RECENT MATCHES</Label>
          {matches.length > 0 && (
            <button onClick={() => setView({ name: "season" })} style={linkButton}>VIEW SEASON →</button>
          )}
        </div>
        {matches.length === 0 ? (
          <EmptyHint>No matches yet. Create your first plan — once marked played, it feeds season fairness.</EmptyHint>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {sortedMatches.slice(0, 5).map((m) => (
              <MatchRow key={m.id} match={m} squad={squad} onClick={() => setView({ name: "match-view", matchId: m.id })} />
            ))}
            {matches.length > 5 && (
              <button onClick={() => setView({ name: "season" })} style={{ ...linkButton, alignSelf: "center", marginTop: 6 }}>
                + {matches.length - 5} MORE
              </button>
            )}
          </div>
        )}
      </Card>

      {played.length > 0 && (
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 12 }}>
            <Label>SEASON SO FAR</Label>
            <button onClick={() => setView({ name: "season" })} style={linkButton}>DETAILS →</button>
          </div>
          <SeasonBars seasonStats={seasonStats} compact />
        </Card>
      )}
    </div>
  );
}

function StatTile({ label, value, accent = "#1a1a1a" }) {
  return (
    <div style={{ background: "#fff", border: "1px solid #e5decf", borderRadius: 10, padding: "14px 12px", textAlign: "center" }}>
      <div style={{ fontSize: 9, letterSpacing: "0.2em", color: "#999", fontWeight: 700, marginBottom: 4 }}>{label}</div>
      <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: 30, lineHeight: 1, color: accent }}>{value}</div>
    </div>
  );
}

function MatchRow({ match, squad, onClick }) {
  const isPlayed = match.status === "played";
  const badge = isPlayed
    ? { bg: "#ecfdf5", fg: "#059669", label: match.actuals ? "PLAYED · EDITED" : "PLAYED" }
    : { bg: "#fff7ed", fg: "#d97706", label: "DRAFT" };
  const dateStr = formatDate(match.date);
  const parts = dateStr.split(" ");
  return (
    <button onClick={onClick} style={{
      display: "flex", alignItems: "center", gap: 12,
      padding: "12px 14px", background: "#fff",
      border: "1px solid #e5decf", borderRadius: 10,
      textAlign: "left", fontFamily: "inherit", width: "100%", cursor: "pointer",
    }}>
      <div style={{
        width: 44, height: 44, borderRadius: 8,
        background: badge.bg, color: badge.fg,
        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
        flexShrink: 0, fontFamily: "'JetBrains Mono', monospace",
      }}>
        <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: "0.05em" }}>{parts[2] || "—"}</div>
        <div style={{ fontSize: 14, fontWeight: 700 }}>{parts[1] || ""}</div>
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: "#1a1a1a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {match.opponent || "Match"}
        </div>
        <div style={{ fontSize: 11, color: "#666", marginTop: 2 }}>{dateStr}</div>
      </div>
      <div style={{ fontSize: 9, padding: "3px 8px", background: badge.bg, color: badge.fg, borderRadius: 4, fontWeight: 700, letterSpacing: "0.05em" }}>
        {badge.label}
      </div>
      <ChevronRight size={16} color="#999" />
    </button>
  );
}

function SquadView({ squad, setSquad }) {
  const [newName, setNewName] = useState("");
  const addPlayer = () => {
    const name = newName.trim();
    if (!name) return;
    setSquad((s) => [...s, { id: uid(), name }]);
    setNewName("");
  };
  const removePlayer = (id) => {
    if (!confirm("Remove player? Past-match stats stay in the record but they won't appear in new plans.")) return;
    setSquad((s) => s.filter((p) => p.id !== id));
  };
  const renamePlayer = (id, name) => setSquad((s) => s.map((p) => p.id === id ? { ...p, name } : p));

  return (
    <div className="fade-in">
      <Card>
        <Label>SQUAD · {squad.length} PLAYERS {squad.length < 5 && <span style={{ color: "#d97706" }}>· NEED 5+</span>}</Label>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 12 }}>
          {squad.map((p, i) => (
            <div key={p.id} style={{
              display: "flex", alignItems: "center",
              padding: "8px 10px", background: "#f5f1e8",
              borderRadius: 8, border: "1px solid #e5decf",
            }}>
              <div style={{
                width: 26, height: 26, borderRadius: "50%",
                background: "#1a1a1a", color: "#f5f1e8",
                display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 11, fontWeight: 700, marginRight: 10, fontFamily: "'JetBrains Mono', monospace",
              }}>{String(i + 1).padStart(2, "0")}</div>
              <input value={p.name} onChange={(e) => renamePlayer(p.id, e.target.value)} style={{
                flex: 1, padding: "8px 10px", background: "transparent",
                border: "none", outline: "none", fontSize: 15, fontWeight: 500, fontFamily: "inherit",
              }} />
              <button onClick={() => removePlayer(p.id)} style={{ background: "transparent", color: "#999", padding: 6 }}>
                <X size={16} />
              </button>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <input value={newName} onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addPlayer()}
            placeholder="Add player name" style={textInputStyle} />
          <button onClick={addPlayer} style={addButtonStyle}><Plus size={16} /> ADD</button>
        </div>
      </Card>
      <EmptyHint>Players are shared across all matches. Rename, add, or remove any time — only future plans are affected.</EmptyHint>
    </div>
  );
}

function PlanNewFlow({ squad, seasonStats, onSave }) {
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [opponent, setOpponent] = useState("");
  const [pins, setPins] = useState({});
  const [plan, setPlan] = useState(null);
  const [pinModal, setPinModal] = useState(null);
  const [step, setStep] = useState("details");

  const generate = () => setPlan(generatePlan(squad, pins, seasonStats));
  const regenerate = () => setPlan(generatePlan(squad, pins, seasonStats));

  const handleTogglePin = (playerId) => {
    if (!pinModal) return;
    const key = `${pinModal.quarter}-${pinModal.position}`;
    const newPins = { ...pins };
    if (newPins[key] === playerId) delete newPins[key];
    else newPins[key] = playerId;
    setPins(newPins);
    setPinModal(null);
    setPlan(generatePlan(squad, newPins, seasonStats));
  };

  if (squad.length < 5) {
    return (
      <Card accent="#d97706">
        <Label color="#d97706">NOT ENOUGH PLAYERS</Label>
        <div style={{ fontSize: 14, color: "#7c2d12" }}>Add at least 5 players to the squad before planning a match.</div>
      </Card>
    );
  }

  if (step === "details") {
    const hasSeasonData = Object.values(seasonStats).some((s) => s.totalMins > 0);
    return (
      <div className="fade-in">
        <Card>
          <Label>MATCH DETAILS</Label>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <div style={{ fontSize: 11, color: "#666", marginBottom: 5, letterSpacing: "0.05em", fontWeight: 600 }}>DATE</div>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={textInputStyle} />
            </div>
            <div>
              <div style={{ fontSize: 11, color: "#666", marginBottom: 5, letterSpacing: "0.05em", fontWeight: 600 }}>OPPONENT (OPTIONAL)</div>
              <input type="text" value={opponent} onChange={(e) => setOpponent(e.target.value)} placeholder="e.g. Greenway Colts" style={textInputStyle} />
            </div>
          </div>
        </Card>
        <Card subtle>
          <div style={{ fontSize: 13, color: "#444", lineHeight: 1.6 }}>
            <strong style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: 16, letterSpacing: "0.03em" }}>SEASON-AWARE PLANNING</strong>
            <div style={{ marginTop: 6 }}>
              {hasSeasonData
                ? "This plan will balance minutes against season totals — players with fewer season minutes get priority for extra time and GK duty."
                : "First match of the season. Future plans will balance against this match's totals and onwards."}
            </div>
          </div>
        </Card>
        <button onClick={() => { generate(); setStep("plan"); }} style={primaryButton}>
          <Shuffle size={18} /> GENERATE PLAN <ChevronRight size={20} />
        </button>
      </div>
    );
  }

  return (
    <div className="fade-in">
      <PlanDisplay
        plan={plan}
        squad={squad}
        pins={pins}
        openPinModal={(pos, quarter) => setPinModal({ quarter, position: pos })}
        regenerate={regenerate}
        editDetails={() => setStep("details")}
        onSave={() => onSave(plan, date, opponent)}
        date={date}
        opponent={opponent}
      />
      {pinModal && (
        <PinModal
          quarter={pinModal.quarter}
          position={pinModal.position}
          squad={squad}
          pins={pins}
          currentLineup={plan?.lineup}
          onToggle={handleTogglePin}
          close={() => setPinModal(null)}
        />
      )}
    </div>
  );
}

function PlanDisplay({ plan, squad, pins, openPinModal, regenerate, editDetails, onSave, date, opponent }) {
  if (!plan || !plan.lineup) {
    return <Card>
      <div style={{ color: "#dc2626", display: "flex", gap: 10 }}>
        <AlertCircle size={20} />
        <div>{(plan?.warnings || ["Could not generate plan"]).join(". ")}</div>
      </div>
    </Card>;
  }
  const { lineup, warnings, finalStats, spread } = plan;

  return (
    <div>
      <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
        <button onClick={editDetails} style={secondaryButtonStyle}><Edit3 size={13} /> DETAILS</button>
        <button onClick={regenerate} style={{ ...secondaryButtonStyle, background: "#1a1a1a", color: "#f5f1e8", borderColor: "#1a1a1a" }}>
          <Shuffle size={13} /> SHUFFLE
        </button>
      </div>

      <MatchBanner date={date} opponent={opponent} status="draft" />

      {warnings.length > 0 && (
        <Card accent="#d97706">
          <Label color="#d97706">NOTES</Label>
          <div style={{ fontSize: 13, lineHeight: 1.6, color: "#7c2d12" }}>
            {warnings.map((w, i) => <div key={i}>• {w}</div>)}
          </div>
        </Card>
      )}

      <FairnessCard spread={spread} squadSize={squad.length} label="FAIRNESS (THIS MATCH)" />

      {QUARTERS.map((q) => (
        <QuarterCard key={q} quarter={q} lineup={lineup[q]} squad={squad} pins={pins} onSlotTap={openPinModal} />
      ))}

      <MinutesList stats={finalStats} />

      <button onClick={onSave} style={primaryButton}>
        <Save size={18} /> SAVE PLAN
      </button>
    </div>
  );
}

function MatchView({ match, squad, markAsPlayed, updateMatchActuals, resetActuals, deleteMatch }) {
  const [copied, setCopied] = useState(false);
  const [editingActuals, setEditingActuals] = useState(false);

  if (!match) return <Card><EmptyHint>Match not found.</EmptyHint></Card>;

  const source = match.actuals || match.lineup;
  const statsMap = {};
  squad.forEach((p) => { statsMap[p.id] = { id: p.id, name: p.name, quartersOn: 0, minsPlayed: 0, gkQuarters: 0 }; });
  QUARTERS.forEach((q) => {
    POSITIONS.forEach((pos) => {
      const pid = source[q]?.[pos];
      if (pid && statsMap[pid]) {
        statsMap[pid].quartersOn += 1;
        statsMap[pid].minsPlayed += QUARTER_MINS;
        if (pos === "GK") statsMap[pid].gkQuarters += 1;
      }
    });
  });
  const finalStats = Object.values(statsMap);
  const mins = finalStats.map((s) => s.minsPlayed);
  const spread = Math.max(...mins) - Math.min(...mins);

  const copyToClipboard = () => {
    let text = `FAIRPLAY MATCHDAY PLAN\n${match.opponent ? `vs. ${match.opponent} — ` : ""}${formatDate(match.date)}\n\n`;
    QUARTERS.forEach((q) => {
      text += `QUARTER ${q}\n`;
      POSITIONS.forEach((pos) => {
        const pid = source[q][pos];
        const name = squad.find((p) => p.id === pid)?.name || "—";
        text += `  ${POSITION_LABELS[pos]}: ${name}\n`;
      });
      const onIds = POSITIONS.map((p) => source[q][p]).filter(Boolean);
      const bench = squad.filter((p) => !onIds.includes(p.id)).map((p) => p.name).join(", ");
      text += `  BENCH: ${bench || "—"}\n\n`;
    });
    text += "MINUTES\n";
    finalStats.forEach((s) => { text += `  ${s.name}: ${s.minsPlayed} min${s.gkQuarters > 0 ? ` (GK ${s.gkQuarters * QUARTER_MINS} min)` : ""}\n`; });
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (editingActuals) {
    return <EditActualsView match={match} squad={squad}
      onSave={(actuals) => { updateMatchActuals(match.id, actuals); setEditingActuals(false); }}
      onReset={() => { resetActuals(match.id); setEditingActuals(false); }}
      onCancel={() => setEditingActuals(false)} />;
  }

  return (
    <div className="fade-in">
      <MatchBanner date={match.date} opponent={match.opponent} status={match.status} edited={!!match.actuals} />

      {match.status === "draft" && (
        <button onClick={() => markAsPlayed(match.id)} style={{ ...primaryButton, background: "#059669", marginTop: 0, marginBottom: 14 }}>
          <CheckCircle2 size={18} /> MARK AS PLAYED
        </button>
      )}

      {match.status === "played" ? (
        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          <button onClick={() => setEditingActuals(true)} style={{ ...secondaryButtonStyle, flex: 1 }}>
            <Edit3 size={13} /> EDIT ACTUALS
          </button>
          <button onClick={copyToClipboard} style={{ ...secondaryButtonStyle, flex: 1 }}>
            {copied ? <><Check size={13} /> COPIED</> : <><Copy size={13} /> COPY</>}
          </button>
        </div>
      ) : (
        <button onClick={copyToClipboard} style={{ ...secondaryButtonStyle, width: "100%", marginBottom: 14 }}>
          {copied ? <><Check size={13} /> COPIED</> : <><Copy size={13} /> COPY PLAN AS TEXT</>}
        </button>
      )}

      <FairnessCard spread={spread} squadSize={squad.length} label="MATCH FAIRNESS" />

      {QUARTERS.map((q) => (
        <QuarterCard key={q} quarter={q} lineup={source[q]} squad={squad} pins={{}} readOnly />
      ))}

      <MinutesList stats={finalStats} />

      <button onClick={() => { if (confirm(`Delete this match${match.opponent ? ` vs ${match.opponent}` : ""}?`)) deleteMatch(match.id); }} style={{
        width: "100%", padding: 12, borderRadius: 10,
        background: "transparent", color: "#dc2626",
        border: "1px solid #fca5a5", fontSize: 12, fontWeight: 700, letterSpacing: "0.1em",
        display: "flex", alignItems: "center", justifyContent: "center", gap: 8, marginTop: 10,
      }}>
        <Trash2 size={14} /> DELETE MATCH
      </button>
    </div>
  );
}

function EditActualsView({ match, squad, onSave, onReset, onCancel }) {
  const initial = match.actuals || JSON.parse(JSON.stringify(match.lineup));
  const [lineup, setLineup] = useState(initial);
  const [editSlot, setEditSlot] = useState(null);

  const setSlot = (q, pos, playerId) => {
    setLineup((prev) => ({ ...prev, [q]: { ...prev[q], [pos]: playerId } }));
    setEditSlot(null);
  };

  return (
    <div className="fade-in">
      <Card accent="#d97706">
        <Label color="#d97706">EDITING ACTUALS</Label>
        <div style={{ fontSize: 13, color: "#7c2d12", lineHeight: 1.6 }}>
          Tap any slot to change who actually played there. Season totals update once you save.
        </div>
      </Card>

      {QUARTERS.map((q) => (
        <QuarterCard key={q} quarter={q} lineup={lineup[q]} squad={squad} pins={{}}
          onSlotTap={(pos, quarter) => setEditSlot({ quarter, position: pos })} editingActuals />
      ))}

      <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
        <button onClick={onCancel} style={{ ...secondaryButtonStyle, flex: 1 }}>CANCEL</button>
        <button onClick={() => onSave(lineup)} style={{ ...primaryButton, flex: 2, marginTop: 0, background: "#059669" }}>
          <Save size={16} /> SAVE ACTUALS
        </button>
      </div>

      {match.actuals && (
        <button onClick={() => { if (confirm("Reset to original plan?")) onReset(); }} style={{
          width: "100%", marginTop: 10, padding: 12, borderRadius: 10,
          background: "transparent", color: "#666", border: "1px solid #e5decf",
          fontSize: 12, fontWeight: 700, letterSpacing: "0.1em",
        }}>RESET TO PLANNED LINEUP</button>
      )}

      {editSlot && (
        <PinModal quarter={editSlot.quarter} position={editSlot.position} squad={squad} pins={{}}
          currentLineup={lineup} onToggle={(pid) => setSlot(editSlot.quarter, editSlot.position, pid)}
          close={() => setEditSlot(null)} title="WHO PLAYED HERE?" />
      )}
    </div>
  );
}

function MatchBanner({ date, opponent, status, edited }) {
  const badgeBg = status === "played" ? "#ecfdf5" : "#fff7ed";
  const badgeFg = status === "played" ? "#059669" : "#d97706";
  const label = status === "played" ? (edited ? "PLAYED · EDITED" : "PLAYED") : "DRAFT";
  return (
    <div style={{ background: "#fff", border: "1px solid #e5decf", borderRadius: 12, padding: "14px 16px", marginBottom: 14, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      <div>
        <div style={{ fontSize: 10, letterSpacing: "0.2em", color: "#999", fontWeight: 700 }}>MATCH</div>
        <div style={{ fontSize: 17, fontWeight: 700, marginTop: 2 }}>{opponent || "vs. —"}</div>
        <div style={{ fontSize: 12, color: "#666", marginTop: 2 }}>{formatDate(date)}</div>
      </div>
      <div style={{ fontSize: 9, padding: "4px 10px", background: badgeBg, color: badgeFg, borderRadius: 4, fontWeight: 700, letterSpacing: "0.08em" }}>
        {label}
      </div>
    </div>
  );
}

function FairnessCard({ spread, squadSize, label }) {
  const optimal = bestPossibleSpread(squadSize);
  const isOptimal = spread <= optimal;
  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <Label>{label}</Label>
          <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: 38, lineHeight: 1, color: isOptimal ? "#059669" : "#d97706" }}>
            {spread === 0 ? "PERFECT" : `${spread} MIN SPREAD`}
          </div>
          <div style={{ fontSize: 12, color: "#666", marginTop: 4 }}>
            {spread === 0 ? "Every player gets identical minutes" : `Best possible for ${squadSize} players: ${optimal} min`}
          </div>
        </div>
        <Trophy size={38} color={isOptimal ? "#059669" : "#d97706"} strokeWidth={1.5} />
      </div>
    </Card>
  );
}

function MinutesList({ stats }) {
  const max = Math.max(...stats.map((s) => s.minsPlayed), 1);
  return (
    <Card>
      <Label>MATCH MINUTES</Label>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {[...stats].sort((a, b) => b.minsPlayed - a.minsPlayed).map((s) => {
          const pct = (s.minsPlayed / max) * 100;
          return (
            <div key={s.id}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
                <span style={{ fontWeight: 600 }}>{s.name}</span>
                <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, color: "#666" }}>
                  {s.minsPlayed}m{s.gkQuarters > 0 && <span style={{ color: "#d97706" }}> · GK×{s.gkQuarters}</span>}
                </span>
              </div>
              <div style={{ height: 4, background: "#e5decf", borderRadius: 2, overflow: "hidden" }}>
                <div style={{ width: `${pct}%`, height: "100%", background: "#d97706" }} />
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function QuarterCard({ quarter, lineup, squad, pins, onSlotTap, readOnly, editingActuals }) {
  const nameOf = (id) => squad.find((p) => p.id === id)?.name || "—";
  const onIds = POSITIONS.map((p) => lineup[p]).filter(Boolean);
  const bench = squad.filter((p) => !onIds.includes(p.id));
  const isPinned = (pos) => !!pins[`${quarter}-${pos}`];
  const tokenClick = (pos) => { if (!readOnly && onSlotTap) onSlotTap(pos, quarter); };

  return (
    <Card>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 12 }}>
        <div style={{ fontFamily: "'Bebas Neue', sans-serif", fontSize: 28, lineHeight: 1, color: "#d97706" }}>Q{quarter}</div>
        <div style={{ fontSize: 12, color: "#666", fontFamily: "'JetBrains Mono', monospace" }}>
          {(quarter - 1) * 10}′–{quarter * 10}′
        </div>
        {editingActuals && <div style={{ fontSize: 9, color: "#d97706", letterSpacing: "0.1em", fontWeight: 700, marginLeft: "auto" }}>TAP TO EDIT</div>}
      </div>

      <div style={{ position: "relative", background: "linear-gradient(180deg, #15803d 0%, #166534 100%)", borderRadius: 10, aspectRatio: "4 / 3", marginBottom: 12, overflow: "hidden" }}>
        <svg style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} viewBox="0 0 100 75" preserveAspectRatio="none">
          <rect x="1.5" y="1.5" width="97" height="72" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="0.3" />
          <line x1="1.5" y1="37.5" x2="98.5" y2="37.5" stroke="rgba(255,255,255,0.3)" strokeWidth="0.3" />
          <circle cx="50" cy="37.5" r="8" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="0.3" />
          <rect x="32" y="1.5" width="36" height="8" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="0.3" />
          <rect x="32" y="65.5" width="36" height="8" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="0.3" />
        </svg>
        <PitchToken pos="GK" top="85%" left="50%" name={nameOf(lineup.GK)} pinned={isPinned("GK")} gk readOnly={readOnly} onClick={() => tokenClick("GK")} />
        <PitchToken pos="DEF" top="62%" left="50%" name={nameOf(lineup.DEF)} pinned={isPinned("DEF")} readOnly={readOnly} onClick={() => tokenClick("DEF")} />
        <PitchToken pos="MID L" top="38%" left="28%" name={nameOf(lineup.MID_L)} pinned={isPinned("MID_L")} readOnly={readOnly} onClick={() => tokenClick("MID_L")} />
        <PitchToken pos="MID R" top="38%" left="72%" name={nameOf(lineup.MID_R)} pinned={isPinned("MID_R")} readOnly={readOnly} onClick={() => tokenClick("MID_R")} />
        <PitchToken pos="ATT" top="15%" left="50%" name={nameOf(lineup.ATT)} pinned={isPinned("ATT")} readOnly={readOnly} onClick={() => tokenClick("ATT")} />
      </div>

      <div style={{ fontSize: 12, color: "#666" }}>
        <span style={{ fontWeight: 700, letterSpacing: "0.05em", marginRight: 8 }}>BENCH:</span>
        {bench.length === 0 ? <em>None</em> : bench.map((p) => p.name).join(" · ")}
      </div>
    </Card>
  );
}

function PitchToken({ pos, top, left, name, pinned, gk, onClick, readOnly }) {
  const firstName = name.split(" ")[0];
  return (
    <button onClick={onClick} disabled={readOnly} style={{
      position: "absolute", top, left, transform: "translate(-50%, -50%)",
      background: gk ? "#fbbf24" : "#fff", color: "#1a1a1a",
      width: 56, height: 56, borderRadius: "50%",
      display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
      border: pinned ? "3px solid #d97706" : "2px solid #1a1a1a",
      boxShadow: "0 3px 8px rgba(0,0,0,0.3)", padding: 2,
      cursor: readOnly ? "default" : "pointer",
    }}>
      {pinned && <Lock size={8} style={{ position: "absolute", top: 4, right: 4, color: "#d97706" }} />}
      <div style={{ fontSize: 7, fontWeight: 700, opacity: 0.55, letterSpacing: "0.05em" }}>{pos}</div>
      <div style={{ fontSize: 11, fontWeight: 700, lineHeight: 1.1, marginTop: 1, textAlign: "center", maxWidth: 50, overflow: "hidden", textOverflow: "ellipsis" }}>
        {firstName}
      </div>
    </button>
  );
}

function PinModal({ quarter, position, squad, pins, currentLineup, onToggle, close, title }) {
  const key = `${quarter}-${position}`;
  const currentPin = pins[key];
  const currentPlayer = currentLineup?.[quarter]?.[position];
  return (
    <div onClick={close} style={modalBackdrop}>
      <div onClick={(e) => e.stopPropagation()} className="slide-up" style={modalPanel}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
          <div style={{ fontSize: 11, letterSpacing: "0.3em", color: "#d97706", fontWeight: 700 }}>
            {title || "PIN PLAYER"} — Q{quarter} · {POSITION_LABELS[position]}
          </div>
          <button onClick={close} style={{ background: "transparent", color: "#999", padding: 4 }}><X size={22} /></button>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {squad.map((p) => {
            const isPinned = currentPin === p.id;
            const isCurrent = currentPlayer === p.id;
            return (
              <button key={p.id} onClick={() => onToggle(p.id)} style={{
                display: "flex", alignItems: "center", gap: 12,
                padding: "12px 14px", borderRadius: 10,
                background: isPinned ? "#d97706" : isCurrent ? "#fef3c7" : "#fff",
                color: isPinned ? "#fff" : "#1a1a1a",
                border: "1px solid " + (isPinned ? "#d97706" : isCurrent ? "#fcd34d" : "#e5decf"),
                textAlign: "left", fontFamily: "inherit",
              }}>
                <div style={{ flex: 1, fontSize: 15, fontWeight: 600 }}>{p.name}</div>
                {isPinned ? <><Lock size={14} /><span style={{ fontSize: 11, letterSpacing: "0.1em", fontWeight: 700 }}>PINNED</span></>
                  : isCurrent ? <span style={{ fontSize: 11, color: "#d97706", letterSpacing: "0.1em", fontWeight: 700 }}>CURRENT</span>
                  : <Unlock size={14} style={{ opacity: 0.25 }} />}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function SeasonView({ squad, matches, seasonStats, onMatchClick }) {
  const played = matches.filter((m) => m.status === "played");
  const sortedMatches = [...matches].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const statsArr = Object.values(seasonStats).sort((a, b) => b.totalMins - a.totalMins);
  const totalSeasonMins = statsArr.reduce((s, p) => s + p.totalMins, 0);
  const maxMins = Math.max(...statsArr.map((s) => s.totalMins), 1);
  const maxGk = Math.max(...statsArr.map((s) => s.totalGkMins), 1);
  const avgMins = played.length > 0 && squad.length > 0 ? totalSeasonMins / squad.length : 0;
  const spread = statsArr.length > 0 && played.length > 0 ? Math.max(...statsArr.map((s) => s.totalMins)) - Math.min(...statsArr.map((s) => s.totalMins)) : 0;

  return (
    <div className="fade-in">
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 14 }}>
        <StatTile label="PLAYED" value={played.length} accent="#059669" />
        <StatTile label="TOTAL MINS" value={totalSeasonMins} />
        <StatTile label="SPREAD" value={`${spread}m`} accent={played.length === 0 ? "#999" : spread <= QUARTER_MINS * played.length ? "#059669" : "#d97706"} />
      </div>

      {played.length === 0 ? (
        <Card><EmptyHint>No matches played yet. Once you mark a plan as played, season stats appear here.</EmptyHint></Card>
      ) : (
        <>
          <Card>
            <Label>SEASON MINUTES</Label>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {statsArr.map((s) => {
                const pct = (s.totalMins / maxMins) * 100;
                const diff = Math.round(s.totalMins - avgMins);
                const diffColor = Math.abs(diff) < 5 ? "#059669" : diff > 0 ? "#059669" : "#dc2626";
                return (
                  <div key={s.id}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
                      <span style={{ fontWeight: 600 }}>{s.name}</span>
                      <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, color: "#666" }}>
                        {s.totalMins}m <span style={{ color: diffColor, fontSize: 11 }}>({diff >= 0 ? "+" : ""}{diff}m)</span>
                      </span>
                    </div>
                    <div style={{ height: 5, background: "#e5decf", borderRadius: 2, overflow: "hidden" }}>
                      <div style={{ width: `${pct}%`, height: "100%", background: "#d97706" }} />
                    </div>
                    <div style={{ fontSize: 10, color: "#666", marginTop: 4, fontFamily: "'JetBrains Mono', monospace" }}>
                      {s.matchesPlayed} match{s.matchesPlayed === 1 ? "" : "es"} · {s.totalGkMins}m in goal · {s.matchesBenched > 0 ? `${s.matchesBenched} full bench` : "always played"}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          <Card>
            <Label>GOALKEEPER MINUTES</Label>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {[...statsArr].sort((a, b) => b.totalGkMins - a.totalGkMins).map((s) => {
                const pct = maxGk > 0 ? (s.totalGkMins / maxGk) * 100 : 0;
                return (
                  <div key={s.id}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
                      <span style={{ fontWeight: 600 }}>{s.name}</span>
                      <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, color: s.totalGkMins === 0 ? "#999" : "#d97706" }}>
                        {s.totalGkMins}m
                      </span>
                    </div>
                    <div style={{ height: 4, background: "#e5decf", borderRadius: 2, overflow: "hidden" }}>
                      <div style={{ width: `${pct}%`, height: "100%", background: "#fbbf24" }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </>
      )}

      <Card>
        <Label>ALL MATCHES</Label>
        {matches.length === 0 ? <EmptyHint>No matches yet.</EmptyHint> : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {sortedMatches.map((m) => (
              <MatchRow key={m.id} match={m} squad={squad} onClick={() => onMatchClick(m.id)} />
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

function SeasonBars({ seasonStats, compact }) {
  const statsArr = Object.values(seasonStats).sort((a, b) => b.totalMins - a.totalMins);
  const maxMins = Math.max(...statsArr.map((s) => s.totalMins), 1);
  const limit = compact ? 5 : statsArr.length;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {statsArr.slice(0, limit).map((s) => {
        const pct = (s.totalMins / maxMins) * 100;
        return (
          <div key={s.id}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 3 }}>
              <span style={{ fontWeight: 600 }}>{s.name}</span>
              <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: "#666" }}>
                {s.totalMins}m{s.totalGkMins > 0 && <span style={{ color: "#d97706" }}> · GK {s.totalGkMins}m</span>}
              </span>
            </div>
            <div style={{ height: 4, background: "#e5decf", borderRadius: 2, overflow: "hidden" }}>
              <div style={{ width: `${pct}%`, height: "100%", background: "#d97706" }} />
            </div>
          </div>
        );
      })}
      {compact && statsArr.length > limit && (
        <div style={{ fontSize: 11, color: "#999", textAlign: "center", marginTop: 4 }}>
          + {statsArr.length - limit} more
        </div>
      )}
    </div>
  );
}

function BottomNav({ view, setView }) {
  const items = [
    { key: "home", label: "HOME", icon: Home, view: { name: "home" } },
    { key: "squad", label: "SQUAD", icon: Users, view: { name: "squad" } },
    { key: "season", label: "SEASON", icon: BarChart3, view: { name: "season" } },
  ];
  return (
    <div style={{
      position: "fixed", bottom: 0, left: 0, right: 0,
      background: "#fff", borderTop: "1px solid #e5decf",
      display: "flex", justifyContent: "center", padding: "8px 12px 12px", zIndex: 50,
    }}>
      <div style={{ display: "flex", gap: 4, maxWidth: 560, width: "100%" }}>
        {items.map((it) => {
          const Icon = it.icon;
          const active =
            (it.key === "home" && ["home", "plan-new", "match-view"].includes(view.name)) ||
            view.name === it.key;
          return (
            <button key={it.key} onClick={() => setView(it.view)} style={{
              flex: 1, padding: "8px 4px", borderRadius: 8,
              background: "transparent", color: active ? "#d97706" : "#666",
              display: "flex", flexDirection: "column", alignItems: "center", gap: 2, border: "none",
              cursor: "pointer",
            }}>
              <Icon size={20} strokeWidth={active ? 2.5 : 1.8} />
              <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.05em" }}>{it.label}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Card({ children, subtle, accent }) {
  return (
    <div style={{
      background: subtle ? "#fef9ed" : "#fff",
      border: "1px solid " + (accent || "#e5decf"),
      borderLeft: accent ? `4px solid ${accent}` : "1px solid #e5decf",
      borderRadius: 12, padding: 16, marginBottom: 12,
    }}>{children}</div>
  );
}

function Label({ children, color = "#999" }) {
  return <div style={{ fontSize: 10, letterSpacing: "0.25em", color, fontWeight: 700, marginBottom: 10 }}>{children}</div>;
}

function EmptyHint({ children }) {
  return <div style={{ fontSize: 13, color: "#666", lineHeight: 1.6, padding: "8px 0", textAlign: "center" }}>{children}</div>;
}

function FontStyles() {
  return <style>{`
    @import url('https://fonts.googleapis.com/css2?family=Bebas+Neue&family=JetBrains+Mono:wght@400;700&family=Inter:wght@400;500;600;700&display=swap');
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    body { margin: 0; background: #f5f1e8; }
    button { font-family: inherit; cursor: pointer; border: none; }
    .slide-up { animation: slideUp 0.25s ease-out; }
    @keyframes slideUp { from { transform: translateY(20px); opacity: 0 } to { transform: translateY(0); opacity: 1 } }
    .fade-in { animation: fadeIn 0.25s ease-out; }
    @keyframes fadeIn { from { opacity: 0 } to { opacity: 1 } }
  `}</style>;
}

const bg = { background: "#f5f1e8", minHeight: "100vh", color: "#1a1a1a" };
const textInputStyle = { padding: "11px 14px", borderRadius: 8, background: "#fff", border: "1px solid #e5decf", color: "#1a1a1a", fontSize: 15, fontFamily: "inherit", outline: "none", width: "100%" };
const addButtonStyle = { background: "#1a1a1a", color: "#f5f1e8", padding: "0 16px", borderRadius: 8, fontWeight: 700, display: "flex", alignItems: "center", gap: 6, fontSize: 14 };
const primaryButton = { width: "100%", padding: "17px", borderRadius: 12, background: "#d97706", color: "#fff", fontSize: 15, fontWeight: 700, letterSpacing: "0.1em", display: "flex", alignItems: "center", justifyContent: "center", gap: 10, marginTop: 8, border: "none", cursor: "pointer" };
const secondaryButtonStyle = { flex: 1, padding: "11px 14px", borderRadius: 10, background: "#fff", color: "#1a1a1a", border: "1px solid #e5decf", fontSize: 12, fontWeight: 700, letterSpacing: "0.1em", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, cursor: "pointer" };
const linkButton = { background: "transparent", color: "#d97706", fontSize: 11, fontWeight: 700, letterSpacing: "0.1em", padding: 0, border: "none", cursor: "pointer" };
const modalBackdrop = { position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 100, display: "flex", alignItems: "flex-end", justifyContent: "center" };
const modalPanel = { background: "#f5f1e8", borderRadius: "16px 16px 0 0", width: "100%", maxWidth: 560, padding: 22, borderTop: "4px solid #d97706", maxHeight: "85vh", overflowY: "auto" };
