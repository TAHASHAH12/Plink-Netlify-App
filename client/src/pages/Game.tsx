import { useState, useEffect, useRef, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useGameState, MULTIPLIERS } from "@/hooks/useGameState";
import PlinkoCanvas from "@/components/game/PlinkoCanvas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { PerplexityAttribution } from "@/components/PerplexityAttribution";

const ROW_OPTIONS = [8, 10, 12, 14, 16];
const STARTING_BALANCE = 1000;

function getBinColor(mult: number, maxMult: number): string {
  const r = Math.min(mult / maxMult, 1);
  if (r >= 0.8) return "bg-red-600 text-white";
  if (r >= 0.5) return "bg-orange-500 text-white";
  if (r >= 0.25) return "bg-yellow-400 text-gray-900";
  if (r >= 0.1) return "bg-green-500 text-white";
  return "bg-gray-500 text-white";
}

function getWinBadgeStyle(mult: number): string {
  if (mult >= 10) return "bg-yellow-400 text-gray-900 font-bold";
  if (mult >= 2) return "bg-green-500 text-white";
  if (mult >= 1) return "bg-gray-200 text-gray-700";
  return "bg-red-100 text-red-700";
}

type PowerUpKey = "WALL_GUIDE" | "MULTI_BALL" | "MAGNET" | "GOLDEN_PEG";

const POWER_UPS: { key: PowerUpKey; name: string; icon: string; reqLabel: string }[] = [
  { key: "WALL_GUIDE", name: "Wall Guide", icon: "🧱", reqLabel: "100 drops" },
  { key: "MULTI_BALL", name: "Multi Ball", icon: "🎱", reqLabel: "300 drops" },
  { key: "MAGNET", name: "Magnet", icon: "🧲", reqLabel: "$1K profit" },
  { key: "GOLDEN_PEG", name: "Golden Peg", icon: "✨", reqLabel: "3 jackpots" },
];

interface CelebrationState {
  show: boolean;
  title: string;
  amount: string;
  tier: "jackpot" | "bigwin" | "win" | null;
}

// Confetti component
function Confetti({ active }: { active: boolean }) {
  const colors = ["#E31837","#FFD700","#22C55E","#2563EB","#EC4899","#FF6B35","#FFFFFF"];
  const pieces = Array.from({ length: active ? 60 : 0 }, (_, i) => ({
    id: i,
    left: Math.random() * 100,
    color: colors[Math.floor(Math.random() * colors.length)],
    duration: 1.5 + Math.random() * 2,
    delay: Math.random() * 0.5,
    size: 8 + Math.random() * 8,
    round: Math.random() > 0.5,
  }));

  if (!active) return null;
  return (
    <div className="fixed inset-0 pointer-events-none z-50 overflow-hidden">
      {pieces.map(p => (
        <div
          key={p.id}
          className="absolute"
          style={{
            left: `${p.left}vw`,
            top: -20,
            width: p.size,
            height: p.size * 0.8,
            background: p.color,
            borderRadius: p.round ? "50%" : 2,
            animation: `confettiFall ${p.duration}s ${p.delay}s linear forwards`,
          }}
        />
      ))}
    </div>
  );
}

export default function Game() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const game = useGameState();

  const [mode, setMode] = useState<"manual" | "auto">("manual");
  const [autoCount, setAutoCount] = useState(10);
  const [isAutoRunning, setIsAutoRunning] = useState(false);
  const [autoRemaining, setAutoRemaining] = useState(0);
  const autoIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [pendingDrop, setPendingDrop] = useState<{ betAmount: number; id: number } | null>(null);
  const dropIdRef = useRef(0);

  const [celebration, setCelebration] = useState<CelebrationState>({ show: false, title: "", amount: "", tier: null });
  const [showConfetti, setShowConfetti] = useState(false);
  const [screenShake, setScreenShake] = useState(false);
  const celebTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [sfxOn, setSfxOn] = useState(false);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const [playerName, setPlayerName] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [optedIn, setOptedIn] = useState(false);

  // New unlock tracking
  const prevUnlockedRef = useRef({ WALL_GUIDE: false, MULTI_BALL: false, MAGNET: false, GOLDEN_PEG: false });

  // Leaderboard query
  const { data: leaderboard = [] } = useQuery<any[]>({
    queryKey: ["/api/leaderboard"],
    refetchInterval: 30000,
  });

  // Submit score mutation
  const submitMutation = useMutation({
    mutationFn: (data: { name: string; score: number; totalDrops: number }) =>
      apiRequest("POST", "/api/leaderboard", data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/api/leaderboard"] });
      toast({ title: "Score submitted! 🏆", description: "Your peak balance is on the board." });
    },
    onError: (err: any) => {
      toast({ title: "Could not submit", description: err.message || "Try again soon.", variant: "destructive" });
    },
  });

  // Audio helpers
  function initAudio() {
    if (!audioCtxRef.current) audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
    if (audioCtxRef.current.state === "suspended") audioCtxRef.current.resume();
  }

  function playTone(freq: number, duration: number, type: OscillatorType = "sine", vol = 0.2) {
    if (!sfxOn || !audioCtxRef.current) return;
    const osc = audioCtxRef.current.createOscillator();
    const gain = audioCtxRef.current.createGain();
    osc.type = type; osc.frequency.value = freq;
    gain.gain.setValueAtTime(vol, audioCtxRef.current.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtxRef.current.currentTime + duration);
    osc.connect(gain); gain.connect(audioCtxRef.current.destination);
    osc.start(); osc.stop(audioCtxRef.current.currentTime + duration + 0.01);
  }

  function playSfxJackpot() { [523,659,784,1047].forEach((f,i) => setTimeout(() => playTone(f,0.15,"sine",0.35), i*80)); }
  function playSfxBigWin() { [440,550,660].forEach((f,i) => setTimeout(() => playTone(f,0.12,"sine",0.3), i*70)); }
  function playSfxUnlock() { [261,329,392,523,659,784].forEach((f,i) => setTimeout(() => playTone(f,0.12,"sine",0.3), i*60)); }

  // Check milestones for new unlocks
  useEffect(() => {
    const prev = prevUnlockedRef.current;
    const nextUnlocked = { ...game.unlocked };
    let newUnlock: PowerUpKey | null = null;

    if (!prev.WALL_GUIDE && game.milestoneDrops >= 100) { nextUnlocked.WALL_GUIDE = true; newUnlock = "WALL_GUIDE"; }
    if (!prev.MULTI_BALL && game.milestoneDrops >= 300) { nextUnlocked.MULTI_BALL = true; newUnlock = newUnlock || "MULTI_BALL"; }
    if (!prev.MAGNET && game.milestoneProfitTotal >= 1000) { nextUnlocked.MAGNET = true; newUnlock = newUnlock || "MAGNET"; }
    if (!prev.GOLDEN_PEG && game.jackpotCount >= 3) { nextUnlocked.GOLDEN_PEG = true; newUnlock = newUnlock || "GOLDEN_PEG"; }

    if (newUnlock) {
      game.setUnlocked(nextUnlocked);
      prevUnlockedRef.current = nextUnlocked;
      const pu = POWER_UPS.find(p => p.key === newUnlock);
      toast({ title: `🎉 UNLOCKED: ${pu?.name}!`, description: `${pu?.icon} ${pu?.name} is now available in power-ups!` });
      setShowConfetti(true);
      playSfxUnlock();
      setTimeout(() => setShowConfetti(false), 3000);
    }
  }, [game.milestoneDrops, game.milestoneProfitTotal, game.jackpotCount]);

  const triggerCelebration = useCallback((mult: number, payout: number, maxMult: number) => {
    const ratio = mult / maxMult;
    let title = ""; let tier: CelebrationState["tier"] = null;
    if (ratio >= 0.8) { title = "JACKPOT! 🎊"; tier = "jackpot"; playSfxJackpot(); setShowConfetti(true); setScreenShake(true); setTimeout(() => setScreenShake(false), 600); setTimeout(() => setShowConfetti(false), 3000); }
    else if (ratio >= 0.3) { title = "BIG WIN! ✨"; tier = "bigwin"; playSfxBigWin(); setShowConfetti(true); setTimeout(() => setShowConfetti(false), 2000); }
    else if (ratio >= 0.1) { title = `${mult}×`; tier = "win"; }
    else return;

    setCelebration({ show: true, title, amount: `+$${payout.toFixed(2)}`, tier });
    if (celebTimeoutRef.current) clearTimeout(celebTimeoutRef.current);
    const dur = tier === "jackpot" ? 2500 : tier === "bigwin" ? 1800 : 700;
    celebTimeoutRef.current = setTimeout(() => setCelebration(c => ({ ...c, show: false })), dur);
  }, [sfxOn]);

  const handleBallLanded = useCallback((mult: number, betAmount: number, binIndex: number) => {
    const { payout, maxMult } = game.recordLanding(mult, betAmount);
    triggerCelebration(mult, payout, maxMult);
    // Bin flash via DOM
    const binEl = document.getElementById(`bin-${binIndex}`);
    if (binEl) { binEl.classList.add("scale-95","brightness-125"); setTimeout(() => binEl.classList.remove("scale-95","brightness-125"), 300); }
  }, [game, triggerCelebration]);

  const handleDrop = useCallback(() => {
    if (game.betAmount > game.balance) { toast({ title: "Insufficient balance", variant: "destructive" }); return; }
    game.deductBet(game.betAmount);
    setPendingDrop({ betAmount: game.betAmount, id: ++dropIdRef.current });
  }, [game]);

  const startAuto = useCallback(() => {
    setIsAutoRunning(true);
    setAutoRemaining(autoCount);
    let remaining = autoCount;
    autoIntervalRef.current = setInterval(() => {
      if (remaining <= 0 || game.betAmount > game.balance) {
        stopAuto(); return;
      }
      game.deductBet(game.betAmount);
      setPendingDrop({ betAmount: game.betAmount, id: ++dropIdRef.current });
      remaining--;
      setAutoRemaining(remaining);
    }, 420);
  }, [autoCount, game]);

  const stopAuto = useCallback(() => {
    setIsAutoRunning(false);
    setAutoRemaining(0);
    if (autoIntervalRef.current) { clearInterval(autoIntervalRef.current); autoIntervalRef.current = null; }
  }, []);

  const handleJoinLeaderboard = () => {
    const name = nameInput.trim();
    if (name.length < 2 || name.length > 20) { toast({ title: "Name must be 2–20 characters", variant: "destructive" }); return; }
    setPlayerName(name);
    setOptedIn(true);
  };

  const handleSubmitScore = () => {
    if (!playerName) return;
    submitMutation.mutate({ name: playerName, score: Math.round(game.peakBalance), totalDrops: game.stats.totalDrops });
  };

  const mults = MULTIPLIERS[game.rows]?.[game.risk] ?? [];
  const maxMult = mults.length ? Math.max(...mults) : 1;

  function getMilestoneProgress(key: PowerUpKey): { current: number; max: number } {
    if (key === "WALL_GUIDE") return { current: Math.min(game.milestoneDrops, 100), max: 100 };
    if (key === "MULTI_BALL") return { current: Math.min(game.milestoneDrops, 300), max: 300 };
    if (key === "MAGNET") return { current: Math.min(Math.max(0, game.milestoneProfitTotal), 1000), max: 1000 };
    return { current: Math.min(game.jackpotCount, 3), max: 3 };
  }

  return (
    <div className={`min-h-screen flex flex-col ${screenShake ? "animate-shake" : ""}`}
         style={{ background: "linear-gradient(135deg, #1E3A8A 0%, #2563EB 40%, #1E3A8A 100%)" }}>

      {/* Confetti */}
      <Confetti active={showConfetti} />

      {/* Celebration overlay */}
      {celebration.show && (
        <div className="fixed inset-0 flex items-center justify-center pointer-events-none z-50">
          <div className={`text-center transition-all duration-300 ${celebration.show ? "scale-100 opacity-100" : "scale-50 opacity-0"}`}>
            <div className={`font-bold drop-shadow-lg ${
              celebration.tier === "jackpot" ? "text-yellow-400 text-6xl" :
              celebration.tier === "bigwin" ? "text-green-400 text-5xl" :
              "text-white text-4xl"
            }`} style={{ fontFamily: "Fredoka One, cursive", textShadow: "0 0 30px rgba(255,215,0,0.6), 0 2px 4px rgba(0,0,0,0.5)" }}>
              {celebration.title}
            </div>
            <div className="text-white text-2xl font-bold mt-1" style={{ textShadow: "0 2px 4px rgba(0,0,0,0.5)" }}>
              {celebration.amount}
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <header className="flex items-center justify-between px-4 py-2.5 border-b" style={{ background:"rgba(0,0,0,0.35)", borderColor:"rgba(255,215,0,0.35)", backdropFilter:"blur(10px)" }}>
        <div className="flex items-center gap-3">
          <svg viewBox="0 0 40 40" fill="none" className="w-9 h-9 flex-shrink-0" aria-label="Plinko Deluxe">
            <circle cx="20" cy="20" r="18" fill="#FFD700" stroke="#E6A800" strokeWidth="2"/>
            <circle cx="12" cy="14" r="3" fill="#E31837"/>
            <circle cx="20" cy="10" r="3" fill="#E31837"/>
            <circle cx="28" cy="14" r="3" fill="#E31837"/>
            <circle cx="16" cy="22" r="3" fill="#1E3A8A"/>
            <circle cx="24" cy="22" r="3" fill="#1E3A8A"/>
            <path d="M20 10 C18 18 16 24 14 32" stroke="#EC4899" strokeWidth="2.5" strokeLinecap="round"/>
          </svg>
          <div>
            <div className="font-bold text-yellow-400 text-lg leading-tight" style={{ fontFamily:"Fredoka One, cursive", textShadow:"0 0 15px rgba(255,215,0,0.4)" }}>Plinko Deluxe</div>
            <div className="text-white/60 text-[10px] font-semibold tracking-widest uppercase">Price Is Right Edition</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => { setSfxOn(v => !v); if (!sfxOn) initAudio(); }}
            className={`w-8 h-8 rounded-full flex items-center justify-center text-sm transition-all border ${sfxOn ? "bg-yellow-400/20 border-yellow-400/50 text-yellow-400" : "bg-white/10 border-white/20 text-white"}`}
            title="Toggle SFX" aria-label="Toggle sound effects">
            {sfxOn ? "🔊" : "🔇"}
          </button>
          <div className="text-yellow-400 font-bold text-sm" style={{ fontFamily:"Fredoka One, cursive" }}>
            ${game.balance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
        </div>
      </header>

      {/* Main layout */}
      <main className="flex-1 flex gap-3 p-3 max-w-screen-xl mx-auto w-full items-start">

        {/* Left sidebar */}
        <aside className="w-52 flex-shrink-0 flex flex-col gap-2.5 min-w-0">

          {/* Balance */}
          <div className="rounded-xl overflow-hidden shadow-lg" style={{ background:"rgba(255,255,255,0.93)" }}>
            <div className="px-3 py-2 text-white text-sm font-bold flex items-center gap-1.5" style={{ background:"linear-gradient(135deg,#B8860B,#E6A800)" }}>
              💰 Balance
            </div>
            <div className="p-3 text-center">
              <div className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Current</div>
              <div className="font-bold text-2xl text-yellow-700 leading-tight tabular-nums" style={{ fontFamily:"Fredoka One, cursive" }} data-testid="balance-display">
                ${game.balance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mt-1.5">Peak</div>
              <div className="font-bold text-base text-amber-600 tabular-nums" style={{ fontFamily:"Fredoka One, cursive" }} data-testid="peak-display">
                ${game.peakBalance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            </div>
          </div>

          {/* Bet Controls */}
          <div className="rounded-xl overflow-hidden shadow-lg" style={{ background:"rgba(255,255,255,0.93)" }}>
            <div className="px-3 py-2 text-white text-sm font-bold flex items-center gap-1.5" style={{ background:"linear-gradient(135deg,#1E3A8A,#2563EB)" }}>
              🎲 Bet Controls
            </div>
            <div className="p-3 space-y-2.5">
              {/* Mode tabs */}
              <div className="flex rounded-lg overflow-hidden border border-gray-200">
                {(["manual","auto"] as const).map(m => (
                  <button key={m} onClick={() => setMode(m)}
                    className={`flex-1 py-1.5 text-xs font-bold transition-all capitalize ${mode===m ? "bg-blue-700 text-white" : "bg-white text-gray-500 hover:bg-gray-50"}`}
                    data-testid={`tab-${m}`} role="tab" aria-selected={mode===m}>
                    {m}
                  </button>
                ))}
              </div>

              {/* Bet input */}
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Bet Amount</label>
                <Input type="number" value={game.betAmount} min={1}
                  onChange={e => game.setBetAmount(Math.max(1, Number(e.target.value)))}
                  className="mt-1 h-8 text-sm font-bold text-right" data-testid="bet-input" />
              </div>
              <div className="grid grid-cols-4 gap-1">
                {[["½", 0.5], ["2×", 2], ["Max", null], ["↺", null]].map(([label, factor]) => (
                  <button key={String(label)}
                    onClick={() => {
                      if (factor === null && label === "Max") game.setBetAmount(Math.floor(game.balance));
                      else if (factor === null) game.setBetAmount(10);
                      else game.setBetAmount(Math.max(1, Math.floor(game.betAmount * (factor as number))));
                    }}
                    className="py-1 text-[11px] font-bold border border-gray-200 rounded bg-white hover:border-blue-400 hover:text-blue-600 transition-all">
                    {label}
                  </button>
                ))}
              </div>

              {/* Risk */}
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Risk</label>
                <select value={game.risk} onChange={e => game.setRisk(e.target.value as any)}
                  className="mt-1 w-full h-8 text-sm font-bold border border-gray-200 rounded-md px-2 bg-white" data-testid="risk-select">
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>

              {/* Auto settings */}
              {mode === "auto" && (
                <div className="space-y-1.5">
                  <div>
                    <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Auto Balls</label>
                    <Input type="number" value={autoCount} min={1} max={500}
                      onChange={e => setAutoCount(Math.max(1, Number(e.target.value)))}
                      className="mt-1 h-8 text-sm font-bold" />
                  </div>
                  {isAutoRunning && (
                    <div className="flex items-center justify-between text-xs text-gray-500 font-semibold">
                      <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-green-400 animate-pulse inline-block"/>Running</span>
                      <span>{autoRemaining} left</span>
                    </div>
                  )}
                </div>
              )}

              {/* Drop button */}
              {mode === "manual" ? (
                <button onClick={handleDrop} disabled={game.betAmount > game.balance}
                  className="w-full py-2.5 rounded-lg text-white font-bold text-base transition-all disabled:opacity-50 disabled:cursor-not-allowed hover:-translate-y-0.5 active:translate-y-0"
                  style={{ background:"linear-gradient(135deg,#E31837,#FF1744)", boxShadow:"0 4px 12px rgba(227,24,55,0.4)", fontFamily:"Fredoka One, cursive", letterSpacing:"0.04em" }}
                  data-testid="drop-btn">
                  🎯 DROP BALL
                </button>
              ) : isAutoRunning ? (
                <button onClick={stopAuto}
                  className="w-full py-2.5 rounded-lg text-white font-bold text-base transition-all"
                  style={{ background:"linear-gradient(135deg,#6B7280,#4B5563)", fontFamily:"Fredoka One, cursive" }}>
                  ⏹ STOP AUTO
                </button>
              ) : (
                <button onClick={startAuto} disabled={game.betAmount > game.balance}
                  className="w-full py-2.5 rounded-lg text-white font-bold text-base transition-all disabled:opacity-50"
                  style={{ background:"linear-gradient(135deg,#E31837,#FF1744)", boxShadow:"0 4px 12px rgba(227,24,55,0.4)", fontFamily:"Fredoka One, cursive" }}
                  data-testid="auto-start-btn">
                  ▶ START AUTO
                </button>
              )}
            </div>
          </div>

          {/* Live Stats */}
          <div className="rounded-xl overflow-hidden shadow-lg" style={{ background:"rgba(255,255,255,0.93)" }}>
            <div className="px-3 py-2 text-white text-sm font-bold flex items-center gap-1.5" style={{ background:"linear-gradient(135deg,#1E3A8A,#2563EB)" }}>
              📊 Live Stats
            </div>
            <div className="p-2.5 grid grid-cols-2 gap-2">
              {[
                { label:"Total Drops", val:game.stats.totalDrops.toLocaleString(), bg:"bg-blue-50 border-blue-100" },
                { label:"Big Wins", val:game.stats.bigWins.toLocaleString(), bg:"bg-yellow-50 border-yellow-100" },
                { label:"Best Multi", val:game.stats.bestMultiplier > 0 ? `${game.stats.bestMultiplier}×` : "0×", bg:"bg-green-50 border-green-100" },
                { label:"Net Profit", val:(game.stats.netProfit >= 0 ? "+" : "") + "$" + Math.abs(game.stats.netProfit).toFixed(0), bg: game.stats.netProfit >= 0 ? "bg-green-50 border-green-100" : "bg-red-50 border-red-100" },
              ].map(s => (
                <div key={s.label} className={`rounded-lg p-2 text-center border ${s.bg}`} data-testid={`stat-${s.label.toLowerCase().replace(/ /g,"-")}`}>
                  <div className="font-bold text-lg leading-tight text-gray-900 tabular-nums" style={{ fontFamily:"Fredoka One, cursive" }}>{s.val}</div>
                  <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wider mt-0.5">{s.label}</div>
                </div>
              ))}
            </div>
          </div>

        </aside>

        {/* Center — game */}
        <div className="flex-1 min-w-0 flex flex-col items-center gap-2.5">

          {/* Rows selector */}
          <div className="w-full max-w-xl rounded-xl overflow-hidden shadow-lg" style={{ background:"rgba(255,255,255,0.93)" }}>
            <div className="px-3 py-2 text-white text-sm font-bold flex items-center gap-1.5" style={{ background:"linear-gradient(135deg,#1E3A8A,#2563EB)" }}>
              🔢 Rows
            </div>
            <div className="p-2.5 flex gap-2 flex-wrap">
              {ROW_OPTIONS.map(r => (
                <button key={r} onClick={() => game.setRows(r)}
                  className={`flex-1 py-1.5 text-sm font-bold rounded-lg border-2 transition-all ${game.rows === r ? "bg-blue-700 border-blue-700 text-white" : "bg-white border-gray-200 text-gray-500 hover:border-blue-400 hover:text-blue-600"}`}
                  data-testid={`rows-btn-${r}`} aria-pressed={game.rows === r}>
                  {r}
                </button>
              ))}
            </div>
          </div>

          {/* Canvas */}
          <div className="w-full max-w-xl rounded-xl overflow-hidden shadow-xl border-2 border-yellow-400 relative"
            style={{ background:"linear-gradient(180deg,#FFF8E7,#FFF0C8)", boxShadow:"0 0 30px rgba(255,215,0,0.2)" }}>
            <PlinkoCanvas
              rows={game.rows}
              risk={game.risk}
              activePowerUps={game.active}
              unlockedPowerUps={game.unlocked}
              onBallLanded={handleBallLanded}
              pendingDrop={pendingDrop}
              onDropConsumed={() => setPendingDrop(null)}
            />
          </div>

          {/* Bins row */}
          <div className="w-full max-w-xl flex gap-0.5" role="list" aria-label="Payout multipliers">
            {mults.map((m, i) => (
              <div key={i} id={`bin-${i}`}
                className={`flex-1 py-1.5 text-center rounded text-[11px] font-bold transition-all duration-150 ${getBinColor(m, maxMult)}`}
                role="listitem" aria-label={`${m}× multiplier`}>
                {m}×
              </div>
            ))}
          </div>

          {/* Last wins */}
          <div className="w-full max-w-xl rounded-xl overflow-hidden shadow-lg" style={{ background:"rgba(255,255,255,0.93)" }}>
            <div className="px-3 py-2 text-white text-sm font-bold flex items-center gap-1.5" style={{ background:"linear-gradient(135deg,#1E3A8A,#2563EB)" }}>
              🎰 Last 10 Results
            </div>
            <div className="p-2.5 flex flex-wrap gap-1.5 min-h-[40px]" aria-live="polite">
              {game.lastWins.length === 0 && <span className="text-xs text-gray-400 font-semibold">No results yet — drop a ball!</span>}
              {game.lastWins.map((w, i) => (
                <span key={w.ts} className={`px-2 py-1 rounded-full text-xs font-bold ${getWinBadgeStyle(w.mult)}`} data-testid={`win-badge-${i}`}>
                  {w.mult}× ({w.profit >= 0 ? "+" : ""}${Math.abs(w.profit).toFixed(1)})
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Right sidebar */}
        <aside className="w-52 flex-shrink-0 flex flex-col gap-2.5 min-w-0">

          {/* Power-Ups */}
          <div className="rounded-xl overflow-hidden shadow-lg" style={{ background:"rgba(255,255,255,0.93)" }}>
            <div className="px-3 py-2 text-white text-sm font-bold flex items-center gap-1.5" style={{ background:"linear-gradient(135deg,#1E3A8A,#2563EB)" }}>
              ⚡ Power-Ups
            </div>
            <div className="p-2.5 space-y-2">
              {POWER_UPS.map(pu => {
                const { current, max } = getMilestoneProgress(pu.key);
                const isUnlocked = game.unlocked[pu.key];
                const isActive = game.active[pu.key];
                const pct = Math.round((current / max) * 100);
                return (
                  <div key={pu.key}
                    className={`flex items-center gap-2 p-2 rounded-lg border transition-all ${isActive ? "border-yellow-400 bg-yellow-50" : isUnlocked ? "border-green-400 bg-green-50" : "border-gray-200 bg-gray-50 opacity-75"}`}
                    data-testid={`powerup-${pu.key.toLowerCase()}`}>
                    <span className="text-xl flex-shrink-0" aria-hidden="true">{pu.icon}</span>
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-bold text-gray-800 flex items-center gap-1">
                        {!isUnlocked && <span className="text-gray-400">🔒</span>}
                        {pu.name}
                      </div>
                      <div className="mt-1 h-1 bg-gray-200 rounded-full overflow-hidden">
                        <div className="h-full bg-gradient-to-r from-blue-500 to-green-400 rounded-full transition-all duration-500" style={{ width: `${pct}%` }} />
                      </div>
                      <div className="text-[9px] text-gray-400 font-semibold mt-0.5">
                        {isUnlocked ? "Unlocked!" : `${current.toFixed(0)}/${max} ${pu.reqLabel.split(" ")[1] || ""}`}
                      </div>
                    </div>
                    <Switch checked={isActive} disabled={!isUnlocked}
                      onCheckedChange={() => game.togglePowerUp(pu.key)}
                      data-testid={`switch-${pu.key.toLowerCase()}`} aria-label={`Toggle ${pu.name}`} />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Leaderboard */}
          <div className="rounded-xl overflow-hidden shadow-lg" style={{ background:"rgba(255,255,255,0.93)" }}>
            <div className="px-3 py-2 text-white text-sm font-bold flex items-center gap-1.5" style={{ background:"linear-gradient(135deg,#1E3A8A,#2563EB)" }}>
              🏆 Leaderboard
            </div>
            <div className="p-2.5">
              <div className="space-y-1 max-h-48 overflow-y-auto">
                {leaderboard.length === 0 && <p className="text-xs text-gray-400 text-center py-2">No entries yet</p>}
                {leaderboard.slice(0, 10).map((entry: any) => (
                  <div key={entry.id ?? entry.rank} className="flex items-center gap-2 py-1 border-b border-gray-100 last:border-0" data-testid={`lb-row-${entry.rank}`}>
                    <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold flex-shrink-0 ${entry.rank === 1 ? "bg-yellow-400 text-gray-900" : entry.rank === 2 ? "bg-gray-400 text-white" : entry.rank === 3 ? "bg-amber-600 text-white" : "bg-gray-200 text-gray-600"}`}>
                      {entry.rank}
                    </span>
                    <span className="flex-1 text-xs font-bold text-gray-800 truncate">{entry.name}</span>
                    <span className="text-xs font-bold text-amber-600 tabular-nums" style={{ fontFamily:"Fredoka One, cursive" }}>${entry.score.toLocaleString()}</span>
                  </div>
                ))}
              </div>

              {/* Opt-in / submit */}
              {!optedIn ? (
                <div className="mt-2 p-2 rounded-lg border border-dashed border-blue-300 bg-blue-50">
                  <p className="text-[10px] text-gray-500 font-semibold mb-1.5">Join with your peak balance!</p>
                  <div className="flex gap-1.5">
                    <Input value={nameInput} onChange={e => setNameInput(e.target.value)}
                      placeholder="Your name" maxLength={20} className="h-7 text-xs flex-1"
                      data-testid="lb-name-input" aria-label="Enter name for leaderboard"
                      onKeyDown={e => e.key === "Enter" && handleJoinLeaderboard()} />
                    <Button size="sm" className="h-7 text-xs px-2" onClick={handleJoinLeaderboard} data-testid="lb-join-btn">Join</Button>
                  </div>
                </div>
              ) : (
                <div className="mt-2 p-2 rounded-lg border border-green-300 bg-green-50">
                  <div className="text-[10px] font-bold text-gray-700">Playing as: <span className="text-green-700">{playerName}</span></div>
                  <div className="text-[10px] text-gray-500 mt-0.5">Peak: <strong>${Math.round(game.peakBalance).toLocaleString()}</strong></div>
                  <Button size="sm" className="w-full h-7 text-xs mt-1.5 bg-green-600 hover:bg-green-700" onClick={handleSubmitScore}
                    disabled={submitMutation.isPending} data-testid="lb-submit-btn">
                    {submitMutation.isPending ? "Submitting..." : "📤 Update Score"}
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* Settings */}
          <div className="rounded-xl overflow-hidden shadow-lg" style={{ background:"rgba(255,255,255,0.93)" }}>
            <div className="px-3 py-2 text-white text-sm font-bold flex items-center gap-1.5" style={{ background:"linear-gradient(135deg,#1E3A8A,#2563EB)" }}>
              ⚙️ Settings
            </div>
            <div className="p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-gray-700">Sound Effects</label>
                <Switch checked={sfxOn} onCheckedChange={v => { setSfxOn(v); if (v) initAudio(); }} data-testid="sfx-switch" aria-label="Toggle SFX" />
              </div>
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-gray-700 flex-1">Reset Balance</label>
                <button onClick={game.resetBalance}
                  className="text-[11px] px-2.5 py-1 bg-red-600 text-white rounded font-bold hover:bg-red-700 transition-colors"
                  data-testid="reset-btn" aria-label="Reset balance">
                  Reset
                </button>
              </div>
            </div>
          </div>

        </aside>
      </main>

      {/* Footer */}
      <footer className="text-center py-3 text-white/40 text-xs">
        <PerplexityAttribution />
        <span className="ml-2">Free Plinko Web Game · No real money · Just fun!</span>
      </footer>

      {/* Confetti CSS */}
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Fredoka+One&display=swap');
        @keyframes confettiFall {
          0%  { transform: translateY(0) rotate(0deg); opacity: 1; }
          100%{ transform: translateY(110vh) rotate(720deg); opacity: 0; }
        }
        @keyframes shake {
          0%,100%{transform:translate(0)}
          10%{transform:translate(-4px,-2px)}
          20%{transform:translate(4px,2px)}
          30%{transform:translate(-4px,2px)}
          40%{transform:translate(4px,-2px)}
          50%{transform:translate(-2px,4px)}
          60%{transform:translate(2px,-4px)}
          70%{transform:translate(-4px,2px)}
          80%{transform:translate(4px,2px)}
          90%{transform:translate(-2px,-2px)}
        }
        .animate-shake { animation: shake 0.5s ease; }
      `}</style>
    </div>
  );
}
