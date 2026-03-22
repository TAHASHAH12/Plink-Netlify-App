import { useEffect, useRef, useCallback } from "react";
import Matter from "matter-js";
import { MULTIPLIERS, type RiskLevel, type PowerUpState, type PowerUpUnlocked } from "@/hooks/useGameState";

const CANVAS_W = 560;
const CANVAS_H = 520;
const PIN_RADIUS = 5;
const BALL_RADIUS = 8;
const MAX_BALLS = 30;

interface Props {
  rows: number;
  risk: RiskLevel;
  activePowerUps: PowerUpState;
  unlockedPowerUps: PowerUpUnlocked;
  onBallLanded: (mult: number, betAmount: number, binIndex: number) => void;
  pendingDrop: { betAmount: number; id: number } | null;
  onDropConsumed: () => void;
}

export default function PlinkoCanvas({ rows, risk, activePowerUps, unlockedPowerUps, onBallLanded, pendingDrop, onDropConsumed }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Matter.Engine | null>(null);
  const worldRef = useRef<Matter.World | null>(null);
  const pinsRef = useRef<{ body: Matter.Body; row: number; isGolden: boolean }[]>([]);
  const ballsRef = useRef<(Matter.Body & { _bet: number; _goldenBonus?: boolean; _trail?: { x: number; y: number }[] })[]>([]);
  const activeBallCountRef = useRef(0);
  const rafRef = useRef<number>(0);
  const prevRowsRef = useRef(rows);
  const prevRiskRef = useRef(risk);

  function getBinColor(mult: number, maxMult: number): string {
    const r = Math.min(mult / maxMult, 1);
    if (r >= 0.8) return "#E31837";
    if (r >= 0.5) return "#FF6B35";
    if (r >= 0.25) return "#FFD700";
    if (r >= 0.1) return "#22C55E";
    return "#6B7280";
  }

  const buildBoard = useCallback(() => {
    const engine = engineRef.current;
    const world = worldRef.current;
    if (!engine || !world) return;

    Matter.World.clear(world, false);
    Matter.Engine.clear(engine);
    pinsRef.current = [];
    ballsRef.current = [];
    activeBallCountRef.current = 0;

    const boardPadX = 36;
    const boardPadY = 44;
    const boardH = CANVAS_H - boardPadY - 76;
    const boardW = CANVAS_W - boardPadX * 2;
    const rowSpacing = boardH / rows;
    const startY = boardPadY + rowSpacing / 2;

    for (let r = 0; r < rows; r++) {
      const pinsInRow = r + 3;
      const rowW = boardW * (pinsInRow - 1) / (rows + 1);
      const startX = CANVAS_W / 2 - rowW / 2;
      const spacing = pinsInRow > 1 ? rowW / (pinsInRow - 1) : 0;
      const y = startY + r * rowSpacing;
      for (let p = 0; p < pinsInRow; p++) {
        const x = startX + p * spacing;
        const pin = Matter.Bodies.circle(x, y, PIN_RADIUS, {
          isStatic: true, restitution: 0.5, friction: 0.1,
          label: `pin-${r}-${p}`,
        });
        pinsRef.current.push({ body: pin, row: r, isGolden: false });
        Matter.World.add(world, pin);
      }
    }

    // Walls + floor
    const lw = Matter.Bodies.rectangle(boardPadX - 10, CANVAS_H / 2, 20, CANVAS_H, { isStatic: true, label: "wall" });
    const rw = Matter.Bodies.rectangle(CANVAS_W - boardPadX + 10, CANVAS_H / 2, 20, CANVAS_H, { isStatic: true, label: "wall" });
    const fl = Matter.Bodies.rectangle(CANVAS_W / 2, CANVAS_H + 10, CANVAS_W, 20, { isStatic: true, label: "floor" });
    Matter.World.add(world, [lw, rw, fl]);

    // Apply golden pegs if active
    if (activePowerUps.GOLDEN_PEG && unlockedPowerUps.GOLDEN_PEG) {
      const count = 3 + Math.floor(Math.random() * 3);
      const shuffled = [...pinsRef.current].sort(() => Math.random() - 0.5);
      shuffled.slice(0, count).forEach(p => { p.isGolden = true; });
    }
  }, [rows, activePowerUps, unlockedPowerUps]);

  const spawnBall = useCallback((betAmount: number, xOffset = 0) => {
    const world = worldRef.current;
    if (!world || activeBallCountRef.current >= MAX_BALLS) return;
    const x = CANVAS_W / 2 + xOffset + (Math.random() - 0.5) * 6;
    const ball = Matter.Bodies.circle(x, 28, BALL_RADIUS, {
      restitution: 0.5, friction: 0.05, frictionAir: 0.008, density: 0.002, label: "ball",
    }) as any;
    ball._bet = betAmount;
    ball._trail = [];
    ball._goldenBonus = false;
    Matter.World.add(world, ball);
    ballsRef.current.push(ball);
    activeBallCountRef.current++;
  }, []);

  // Init engine
  useEffect(() => {
    const engine = Matter.Engine.create({ gravity: { x: 0, y: 1.8 } });
    engineRef.current = engine;
    worldRef.current = engine.world;

    Matter.Events.on(engine, "collisionStart", (event) => {
      event.pairs.forEach(pair => {
        const { bodyA, bodyB } = pair;
        const ballBody = bodyA.label === "ball" ? bodyA : bodyB.label === "ball" ? bodyB : null;
        const pinBody = bodyA.label?.startsWith("pin") ? bodyA : bodyB.label?.startsWith("pin") ? bodyB : null;
        if (ballBody && pinBody) {
          const ball = ballsRef.current.find(b => b === ballBody) as any;
          if (ball) {
            const pin = pinsRef.current.find(p => p.body === pinBody);
            if (pin?.isGolden && !ball._goldenBonus) ball._goldenBonus = true;
          }
        }
      });
    });

    return () => {
      cancelAnimationFrame(rafRef.current);
      Matter.Engine.clear(engine);
    };
  }, []);

  // Rebuild board when rows/risk/powerups change
  useEffect(() => {
    if (prevRowsRef.current !== rows || prevRiskRef.current !== risk) {
      prevRowsRef.current = rows;
      prevRiskRef.current = risk;
    }
    buildBoard();
  }, [rows, risk, buildBoard]);

  // Handle pending drop
  useEffect(() => {
    if (!pendingDrop) return;
    const { betAmount } = pendingDrop;
    if (activePowerUps.MULTI_BALL && unlockedPowerUps.MULTI_BALL) {
      spawnBall(betAmount / 3, -14);
      spawnBall(betAmount / 3, 0);
      spawnBall(betAmount / 3, 14);
    } else {
      spawnBall(betAmount, 0);
    }
    onDropConsumed();
  }, [pendingDrop, activePowerUps, unlockedPowerUps, spawnBall, onDropConsumed]);

  // Game loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    canvas.width = CANVAS_W;
    canvas.height = CANVAS_H;

    function loop() {
      const engine = engineRef.current;
      const world = worldRef.current;
      if (!engine || !world || !ctx || !canvas) { rafRef.current = requestAnimationFrame(loop); return; }

      Matter.Engine.update(engine, 1000 / 60);

      // Magnet
      if (activePowerUps.MAGNET && unlockedPowerUps.MAGNET) {
        const mults = MULTIPLIERS[rows]?.[risk] ?? [];
        const maxMult = Math.max(...mults);
        const highIdx = mults.indexOf(maxMult);
        const boardPadX = 36;
        const boardW = CANVAS_W - boardPadX * 2;
        const binW = boardW / mults.length;
        const targetX = boardPadX + highIdx * binW + binW / 2;
        ballsRef.current.forEach(ball => {
          if (ball.position.y > CANVAS_H - 200) {
            const dx = targetX - ball.position.x;
            Matter.Body.applyForce(ball, ball.position, { x: dx * 0.00002, y: 0 });
          }
        });
      }

      // Check landings
      const landed = ballsRef.current.filter(b => b.position.y > CANVAS_H - 80);
      landed.forEach(ball => {
        const mults = MULTIPLIERS[rows]?.[risk] ?? [];
        const bins = mults.length;
        const boardPadX = 36;
        const boardW = CANVAS_W - boardPadX * 2;
        const binW = boardW / bins;
        let idx = Math.max(0, Math.min(bins - 1, Math.floor((ball.position.x - boardPadX) / binW)));
        let mult = mults[idx];
        if ((ball as any)._goldenBonus) mult *= 2;
        onBallLanded(mult, (ball as any)._bet, idx);
        Matter.World.remove(world, ball);
        ballsRef.current = ballsRef.current.filter(b => b !== ball);
        activeBallCountRef.current = Math.max(0, activeBallCountRef.current - 1);
      });

      // Draw
      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
      const bg = ctx.createLinearGradient(0, 0, 0, CANVAS_H);
      bg.addColorStop(0, "#FFF8E7");
      bg.addColorStop(1, "#FFF0C8");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      // Wall guides
      if (activePowerUps.WALL_GUIDE && unlockedPowerUps.WALL_GUIDE) {
        ctx.strokeStyle = "rgba(30,58,138,0.22)";
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 4]);
        ctx.beginPath(); ctx.moveTo(72, 44); ctx.lineTo(42, 220); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(CANVAS_W - 72, 44); ctx.lineTo(CANVAS_W - 42, 220); ctx.stroke();
        ctx.setLineDash([]);
      }

      // Pins
      pinsRef.current.forEach(pin => {
        const pos = pin.body.position;
        if (pin.isGolden) {
          const glow = ctx.createRadialGradient(pos.x, pos.y, 0, pos.x, pos.y, PIN_RADIUS * 3);
          glow.addColorStop(0, "rgba(255,215,0,0.5)");
          glow.addColorStop(1, "rgba(255,215,0,0)");
          ctx.beginPath(); ctx.arc(pos.x, pos.y, PIN_RADIUS * 3, 0, Math.PI * 2);
          ctx.fillStyle = glow; ctx.fill();
        }
        ctx.beginPath(); ctx.arc(pos.x + 1, pos.y + 1, PIN_RADIUS, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(0,0,0,0.12)"; ctx.fill();
        const pg = ctx.createRadialGradient(pos.x - 1.5, pos.y - 1.5, 0, pos.x, pos.y, PIN_RADIUS);
        if (pin.isGolden) { pg.addColorStop(0, "#FFE566"); pg.addColorStop(0.6, "#FFD700"); pg.addColorStop(1, "#B8860B"); }
        else { pg.addColorStop(0, "#FFFFFF"); pg.addColorStop(0.5, "#E0E0E0"); pg.addColorStop(1, "#AAAAAA"); }
        ctx.beginPath(); ctx.arc(pos.x, pos.y, PIN_RADIUS, 0, Math.PI * 2);
        ctx.fillStyle = pg; ctx.fill();
        ctx.strokeStyle = pin.isGolden ? "#B8860B" : "rgba(0,0,0,0.18)"; ctx.lineWidth = 0.5; ctx.stroke();
      });

      // Balls
      ballsRef.current.forEach(ball => {
        const pos = ball.position;
        if (!ball._trail) ball._trail = [];
        ball._trail.push({ x: pos.x, y: pos.y });
        if (ball._trail.length > 8) ball._trail.shift();

        for (let i = 1; i < ball._trail.length; i++) {
          const alpha = (i / ball._trail.length) * 0.3;
          const sz = BALL_RADIUS * (i / ball._trail.length) * 0.65;
          ctx.beginPath(); ctx.arc(ball._trail[i].x, ball._trail[i].y, sz, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(236,72,153,${alpha})`; ctx.fill();
        }

        const glw = ctx.createRadialGradient(pos.x, pos.y, 0, pos.x, pos.y, BALL_RADIUS * 2.5);
        glw.addColorStop(0, "rgba(236,72,153,0.35)"); glw.addColorStop(1, "rgba(236,72,153,0)");
        ctx.beginPath(); ctx.arc(pos.x, pos.y, BALL_RADIUS * 2.5, 0, Math.PI * 2);
        ctx.fillStyle = glw; ctx.fill();

        ctx.beginPath(); ctx.arc(pos.x + 2, pos.y + 2, BALL_RADIUS, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(0,0,0,0.18)"; ctx.fill();

        const ballG = ctx.createRadialGradient(pos.x - 2, pos.y - 2, 0, pos.x, pos.y, BALL_RADIUS);
        if ((ball as any)._goldenBonus) { ballG.addColorStop(0, "#FFE566"); ballG.addColorStop(1, "#FFD700"); }
        else { ballG.addColorStop(0, "#FF80B5"); ballG.addColorStop(0.6, "#EC4899"); ballG.addColorStop(1, "#BE185D"); }
        ctx.beginPath(); ctx.arc(pos.x, pos.y, BALL_RADIUS, 0, Math.PI * 2);
        ctx.fillStyle = ballG; ctx.fill();
        ctx.beginPath(); ctx.arc(pos.x - 2.5, pos.y - 2.5, BALL_RADIUS * 0.28, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255,255,255,0.55)"; ctx.fill();
      });

      // Bin zone
      const mults = MULTIPLIERS[rows]?.[risk] ?? [];
      const binW = (CANVAS_W - 72) / mults.length;
      const maxMult = Math.max(...mults);
      const binTop = CANVAS_H - 74;
      mults.forEach((m, i) => {
        const x = 36 + i * binW;
        ctx.fillStyle = getBinColor(m, maxMult) + "22";
        ctx.fillRect(x + 1, binTop, binW - 2, 64);
        ctx.strokeStyle = "rgba(0,0,0,0.07)"; ctx.lineWidth = 1;
        ctx.strokeRect(x + 1, binTop, binW - 2, 64);
      });

      rafRef.current = requestAnimationFrame(loop);
    }
    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [rows, risk, activePowerUps, unlockedPowerUps, onBallLanded]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: "100%", height: "auto", display: "block" }}
      aria-label="Plinko game board"
    />
  );
}
