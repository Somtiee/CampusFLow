import { cn } from "@/lib/utils/cn";

const PALETTE = ["#0d1d3a", "#1f3762", "#405f93", "#0c7766", "#158f7b", "#33aa95"];

function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Deterministic 5×5 mirrored identicon for a wallet address, so people can
 * recognise their account at a glance. Purely visual: never an identifier.
 */
function identicon(address: string): { fg: string; cells: { x: number; y: number }[] } {
  let seed = fnv1a(address);
  const next = () => {
    seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) >>> 0;
    seed = (seed ^ (seed >>> 12)) >>> 0;
    return seed;
  };
  const fg = PALETTE[next() % PALETTE.length];
  const cells: { x: number; y: number }[] = [];
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 3; x++) {
      if (next() % 2 === 0) {
        cells.push({ x, y });
        if (x < 2) cells.push({ x: 4 - x, y });
      }
    }
  }
  return { fg, cells };
}

export function WalletAvatar({ address, className }: { address: string; className?: string }) {
  const { fg, cells } = identicon(address);
  return (
    <svg viewBox="0 0 5 5" className={cn("size-8 rounded-md bg-gray-100", className)} aria-hidden="true" shapeRendering="crispEdges">
      {cells.map(({ x, y }) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={fg} />
      ))}
    </svg>
  );
}
