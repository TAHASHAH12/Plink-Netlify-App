import { useState, useCallback } from "react";

export type RiskLevel = "low" | "medium" | "high";

export const MULTIPLIERS: Record<number, Record<RiskLevel, number[]>> = {
  8:  { low:[5.6,2.1,1.1,1,0.5,1,1.1,2.1,5.6], medium:[13,3,1.3,0.7,0.4,0.7,1.3,3,13], high:[29,4,1.5,0.3,0.2,0.3,1.5,4,29] },
  10: { low:[8.9,3,1.4,1.1,1,0.5,1,1.1,1.4,3,8.9], medium:[22,5,2,1.4,0.6,0.4,0.6,1.4,2,5,22], high:[76,10,3,0.9,0.3,0.2,0.3,0.9,3,10,76] },
  12: { low:[10,3,1.6,1.4,1.1,1,0.5,1,1.1,1.4,1.6,3,10], medium:[33,11,4,2,1.1,0.6,0.3,0.6,1.1,2,4,11,33], high:[170,24,8.1,2,0.7,0.2,0.2,0.2,0.7,2,8.1,24,170] },
  14: { low:[7.1,4,1.9,1.4,1.3,1.1,1,0.5,1,1.1,1.3,1.4,1.9,4,7.1], medium:[58,15,7,4,1.9,1,0.5,0.3,0.5,1,1.9,4,7,15,58], high:[620,83,27,8,2,0.5,0.2,0.2,0.2,0.5,2,8,27,83,620] },
  16: { low:[16,9,2,1.4,1.4,1.2,1.1,1,0.5,1,1.1,1.2,1.4,1.4,2,9,16], medium:[110,41,10,5,3,1.5,1,0.5,0.3,0.5,1,1.5,3,5,10,41,110], high:[1000,130,26,9,4,2,0.2,0.2,0.2,0.2,0.2,2,4,9,26,130,1000] },
};

export interface PowerUpState {
  WALL_GUIDE: boolean;
  MULTI_BALL: boolean;
  MAGNET: boolean;
  GOLDEN_PEG: boolean;
}

export interface PowerUpUnlocked {
  WALL_GUIDE: boolean;
  MULTI_BALL: boolean;
  MAGNET: boolean;
  GOLDEN_PEG: boolean;
}

export interface WinRecord {
  mult: number;
  profit: number;
  payout: number;
  ts: number;
}

export interface GameStats {
  totalDrops: number;
  bigWins: number;
  bestMultiplier: number;
  netProfit: number;
}

const STARTING_BALANCE = 1000;

export function useGameState() {
  const [balance, setBalance] = useState(STARTING_BALANCE);
  const [peakBalance, setPeakBalance] = useState(STARTING_BALANCE);
  const [stats, setStats] = useState<GameStats>({ totalDrops: 0, bigWins: 0, bestMultiplier: 0, netProfit: 0 });
  const [lastWins, setLastWins] = useState<WinRecord[]>([]);
  const [rows, setRows] = useState(12);
  const [risk, setRisk] = useState<RiskLevel>("medium");
  const [betAmount, setBetAmount] = useState(10);

  // Milestones
  const [milestoneDrops, setMilestoneDrops] = useState(0);
  const [milestoneProfitTotal, setMilestoneProfitTotal] = useState(0);
  const [jackpotCount, setJackpotCount] = useState(0);

  // Power-ups
  const [unlocked, setUnlocked] = useState<PowerUpUnlocked>({ WALL_GUIDE:false, MULTI_BALL:false, MAGNET:false, GOLDEN_PEG:false });
  const [active, setActive] = useState<PowerUpState>({ WALL_GUIDE:false, MULTI_BALL:false, MAGNET:false, GOLDEN_PEG:false });

  const recordLanding = useCallback((mult: number, betAmt: number) => {
    const payout = betAmt * mult;
    const profit = payout - betAmt;
    const mults = MULTIPLIERS[rows]?.[risk] ?? [];
    const maxMult = Math.max(...mults);

    setBalance(prev => {
      const next = prev + payout;
      setPeakBalance(p => Math.max(p, next));
      return next;
    });

    setStats(prev => ({
      totalDrops: prev.totalDrops + 1,
      bigWins: prev.bigWins + (mult >= 10 ? 1 : 0),
      bestMultiplier: Math.max(prev.bestMultiplier, mult),
      netProfit: prev.netProfit + profit,
    }));

    setLastWins(prev => [{ mult, profit, payout, ts: Date.now() }, ...prev].slice(0, 10));
    setMilestoneDrops(d => d + 1);
    setMilestoneProfitTotal(p => p + profit);

    if (mult >= maxMult * 0.8) {
      setJackpotCount(c => c + 1);
    }

    return { profit, payout, maxMult };
  }, [rows, risk]);

  const deductBet = useCallback((amt: number) => {
    setBalance(prev => prev - amt);
  }, []);

  const togglePowerUp = useCallback((key: keyof PowerUpState) => {
    if (!unlocked[key]) return;
    setActive(prev => ({ ...prev, [key]: !prev[key] }));
  }, [unlocked]);

  const resetBalance = useCallback(() => {
    setBalance(STARTING_BALANCE);
    setPeakBalance(STARTING_BALANCE);
    setStats({ totalDrops: 0, bigWins: 0, bestMultiplier: 0, netProfit: 0 });
    setLastWins([]);
    setMilestoneDrops(0);
    setMilestoneProfitTotal(0);
    setJackpotCount(0);
    setUnlocked({ WALL_GUIDE:false, MULTI_BALL:false, MAGNET:false, GOLDEN_PEG:false });
    setActive({ WALL_GUIDE:false, MULTI_BALL:false, MAGNET:false, GOLDEN_PEG:false });
  }, []);

  return {
    balance, peakBalance, stats, lastWins, rows, setRows,
    risk, setRisk, betAmount, setBetAmount,
    milestoneDrops, milestoneProfitTotal, jackpotCount,
    unlocked, setUnlocked, active, togglePowerUp,
    recordLanding, deductBet, resetBalance,
  };
}
