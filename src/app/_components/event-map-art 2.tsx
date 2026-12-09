/**
 * An event drawn as a little map without a map (the owner 2026-12-03: "a creative map outline"):
 * every property on its board as a dot and every venue as a ring, placed by their coordinates on
 * the brand gradient, over a faint grid. Far-flung outliers are left out so the city keeps its
 * shape. With too few points, a quiet target pattern instead (the card names the place).
 */
type Point = readonly [number, number];

/** Drawn at the card's own shape (3:1, or 4.4:1 for a wide card), so nothing is cropped off. */
const H = 200;
const PAD = 20;

/** The middle 96% along one axis: a handful of far-off places would otherwise shrink the city to a dot. */
function range(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]!;
  return sorted.length >= 12 ? [at(0.02), at(0.98)] : [sorted[0]!, sorted.at(-1)!];
}

export function EventMapArt({ points, venues, wide = false }: { points: Point[]; venues: Point[]; wide?: boolean }) {
  const all = [...points, ...venues];
  const height = H;
  const W = wide ? 880 : 600;
  const grid = (
    <>
      {Array.from({ length: 13 }, (_, i) => (
        <line key={`v${i}`} x1={(i + 1) * (W / 14)} y1={0} x2={(i + 1) * (W / 14)} y2={height} stroke="white" strokeOpacity={0.07} />
      ))}
      {Array.from({ length: 5 }, (_, i) => (
        <line key={`h${i}`} x1={0} y1={(i + 1) * (height / 6)} x2={W} y2={(i + 1) * (height / 6)} stroke="white" strokeOpacity={0.07} />
      ))}
    </>
  );

  if (all.length < 3) {
    return (
      <svg viewBox={`0 0 ${W} ${height}`} className="block h-full w-full" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        {grid}
        {[90, 62, 36].map((r, i) => (
          <circle key={r} cx={W * 0.72} cy={height * 0.55} r={r} fill="none" stroke="white" strokeOpacity={0.12 + i * 0.06} />
        ))}
        <circle cx={W * 0.72} cy={height * 0.55} r={5} fill="white" fillOpacity={0.85} />
      </svg>
    );
  }

  const meanLat = all.reduce((sum, [lat]) => sum + lat, 0) / all.length;
  const squash = Math.cos((meanLat * Math.PI) / 180);
  const [minLat, maxLat] = range(all.map(([lat]) => lat));
  const [minLng, maxLng] = range(all.map(([, lng]) => lng));
  const spanX = Math.max((maxLng! - minLng!) * squash, 0.01);
  const spanY = Math.max(maxLat! - minLat!, 0.01);
  const scale = Math.min((W - PAD * 2) / spanX, (height - PAD * 2) / spanY);
  const offX = (W - spanX * scale) / 2;
  const offY = (height - spanY * scale) / 2;
  const inside = ([lat, lng]: Point) => lat >= minLat! && lat <= maxLat! && lng >= minLng! && lng <= maxLng!;
  const at = ([lat, lng]: Point) => [offX + (lng - minLng!) * squash * scale, offY + (maxLat! - lat) * scale] as const;

  return (
    <svg viewBox={`0 0 ${W} ${height}`} className="block h-full w-full" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {grid}
      {points.filter(inside).map((point, i) => {
        const [x, y] = at(point);
        return <circle key={`p${i}`} cx={x} cy={y} r={2.4} fill="white" fillOpacity={0.55} />;
      })}
      {venues.filter(inside).map((point, i) => {
        const [x, y] = at(point);
        return (
          <g key={`v${i}`}>
            <circle cx={x} cy={y} r={7} fill="white" fillOpacity={0.12} />
            <circle cx={x} cy={y} r={3.4} fill="none" stroke="white" strokeWidth={1.4} />
          </g>
        );
      })}
    </svg>
  );
}
